import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { AcpClient, AcpError } from '../acp/client.cjs';

const cwd = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '');
const agent = fileURLToPath(new URL('./fixtures/acp-agent.cjs', import.meta.url));
const literal = 'one argument "$(not-a-command)" ; *';
const denied = { result: { outcome: { outcome: 'cancelled' } } };
const selected = optionId => ({ result: { outcome: { outcome: 'selected', optionId } } });
const config = {
  command: process.execPath, cwd, clientInfo: { name: 'protocol-test', version: '1' },
  requestTimeoutMs: 5000, promptTimeoutMs: 5000,
};
function fixture(t, extra = {}, scenario = 'normal') {
  const updates = [], exits = [];
  const client = new AcpClient({
    ...config, args: [agent, scenario, literal],
    onUpdate: event => updates.push(event), onExit: error => exits.push(error), ...extra,
  });
  t.after(() => client.close());
  return { client, updates, exits };
}
async function started(t, extra, scenario) {
  const result = fixture(t, extra, scenario);
  const init = await result.client.initialize();
  await result.client.newSession();
  return { ...result, pid: init._meta.pid };
}
function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

test('ACP v1 uses a literal argv, absolute paths, authenticated setup and isolated session replay', async t => {
  for (const invalid of [{ command: 'node' }, { cwd: '.' }, { args: ['ok', null] }, { cancelTimeoutMs: 0 }]) {
    assert.throws(() => new AcpClient({ ...config, ...invalid }), { code: 'ACP_ARGUMENT' });
  }
  const { client, updates, exits } = fixture(t, {}, 'auth');
  await assert.rejects(client.newSession(), { code: 'ACP_STATE' });
  const init = await client.initialize();
  assert.equal(init._meta.literal, literal);
  assert.deepEqual(await client.initialize(), init);
  assert.equal(init.authMethods[0].id, 'local');
  await assert.rejects(client.prompt('before'), { code: 'ACP_STATE' });
  await assert.rejects(client.newSession(), error => {
    assert(error instanceof AcpError);
    assert.equal(error.code, -32000);
    assert.equal(error.message, 'Authentication required');
    assert(!JSON.stringify(error).includes('private details'));
    return true;
  });
  assert.equal(client.closed, false);
  await client.authenticate('local');
  const { sessionId } = await client.newSession();
  assert.equal(client.sessionId, sessionId);
  const turn = client.prompt('stream');
  assert(client.busy);
  await assert.rejects(client.prompt('other'), { code: 'ACP_BUSY' });
  await assert.rejects(client.newSession(), { code: 'ACP_BUSY' });
  assert.equal((await turn).stopReason, 'end_turn');
  assert.equal(client.busy, false);
  await client.loadSession('other-session');
  assert.equal(client.sessionId, 'other-session');
  assert.equal((await client.prompt('next')).stopReason, 'end_turn');
  assert.deepEqual(updates.map(p => [p.sessionId, p.update.content.text]), [
    [sessionId, 'initial'], [sessionId, '跨文件 🌱'], [sessionId, 'end'],
    ['other-session', 'initial'], ['other-session', 'next'],
  ]);
  await Promise.all([client.close(), client.close()]);
  assert.equal(client.closed, true);
  assert.equal(client.sessionId, undefined);
  assert.deepEqual(exits, []);
  await assert.rejects(client.prompt('after'), { code: 'ACP_CLOSED' });
});

test('ACP permissions require a matching active session and one offered option', async t => {
  let calls = 0;
  const { client } = await started(t, {
    onPermission: async (params, signal) => {
      assert(!signal.aborted);
      assert.equal(params.sessionId, client.sessionId);
      calls++;
      if (calls === 1) return 'yes';
      if (calls === 2) return 'no';
      if (calls === 3) return 'not-offered';
      if (calls === 4) throw Error('dialog failed');
    },
  });
  for (const response of [selected('yes'), selected('no'), denied, denied, denied]) {
    const { _meta } = await client.prompt('permission');
    assert.deepEqual(_meta, { wrong: denied, bad: denied, result: response });
  }
  assert.equal(calls, 5);
  const fallback = await started(t);
  assert.deepEqual((await fallback.client.prompt('permission'))._meta.result, denied);
});

test('ACP session cancellation answers all pending and late permissions and allows a new turn', { timeout: 10000 }, async t => {
  const ready = deferred(), late = deferred();
  const signals = [];
  const { client, updates } = await started(t, { onPermission: (_, signal) => {
    signals.push(signal);
    if (signals.length === 2) ready.resolve();
    return late.promise;
  } }, 'cancel');
  const turn = client.prompt('cancel');
  await ready.promise;
  await Promise.all([client.cancel(), client.cancel()]);
  assert.deepEqual(await turn, { stopReason: 'cancelled', _meta: { responses: [denied, denied, denied] } });
  assert.equal(signals.length, 2);
  assert(signals.every(s => s.aborted));
  late.resolve('yes');
  assert.equal((await client.prompt('resume')).stopReason, 'end_turn');
  assert.deepEqual(updates.map(p => p.update.content.text), ['initial', 'resume']);
});

test('ACP cancels abandoned dialogs even if the UI resolves in a later turn', async t => {
  const late = deferred(), signals = [];
  const { client } = await started(t, { onPermission: (_, signal) => {
    signals.push(signal);
    return late.promise;
  } });
  assert.deepEqual((await client.prompt('abandon'))._meta, denied);
  assert.equal((await client.prompt('early-end')).stopReason, 'end_turn');
  assert.equal(signals.length, 2);
  assert(signals.every(signal => signal.aborted));
  late.resolve('yes');
  assert.equal((await client.prompt('again')).stopReason, 'end_turn');
});

test('ACP rejects missing agents, unsupported versions and unadvertised load requests', async t => {
  const missing = fixture(t, { command: join(cwd, 'nonexistent executable for ACP') });
  await assert.rejects(missing.client.initialize(), { code: 'ACP_TRANSPORT' });
  assert.equal(missing.exits.length, 1);
  const incompatible = fixture(t, {}, 'v2');
  await assert.rejects(incompatible.client.initialize(), { code: 'ACP_VERSION' });
  assert(incompatible.client.closed);
  const noLoad = await started(t, {}, 'no-load');
  await assert.rejects(noLoad.client.loadSession('x'), { code: 'ACP_UNSUPPORTED' });
  assert.equal((await noLoad.client.prompt('ok')).stopReason, 'end_turn');
});

test('ACP bounds bytes both ways, isolates malformed data and reports the child exit once', async t => {
  for (const [text, code] of [['oversized', 'ACP_SIZE'], ['bad-json', 'ACP_PROTOCOL'],
    ['bad-turn', 'ACP_PROTOCOL'], ['crash', 'ACP_EXIT']]) {
    const { client, exits } = await started(t, { maxMessageBytes: 1024 });
    await assert.rejects(client.prompt('🧭'.repeat(300)), { code: 'ACP_SIZE' });
    assert(!client.closed);
    await assert.rejects(client.prompt(text), { code });
    await client.close();
    assert.equal(exits.length, 1);
    assert.equal(exits[0].code, code);
    assert(!exits[0].message.includes('private'));
  }
});

test('ACP prompt and cancellation deadlines close a stuck connection', async t => {
  for (const cancel of [true, false]) {
    const { client, exits } = await started(t, cancel ? { cancelTimeoutMs: 80 } : { promptTimeoutMs: 80 });
    const turn = client.prompt('hang');
    if (cancel) await client.cancel();
    await assert.rejects(turn, { code: 'ACP_TIMEOUT' });
    assert(client.closed && !client.busy);
    assert.equal(exits.length, 1);
  }
});

test('ACP close aborts permission UI, rejects active requests and reaps an uncooperative process', { timeout: 12000 }, async t => {
  for (const text of ['stubborn', 'permission']) {
    const ready = deferred();
    let signal;
    const { client, pid, exits } = await started(t, {
      onUpdate: event => { if (event.update.content.text === 'running') ready.resolve(); },
      onPermission: (_, s) => { signal = s; ready.resolve(); return new Promise(() => {}); },
    });
    const pending = assert.rejects(client.prompt(text), { code: 'ACP_CLOSED' });
    await ready.promise;
    await client.close();
    await pending;
    if (text === 'permission') assert(signal.aborted);
    assert.deepEqual(exits, []);
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
  }
});

test('ACP close lets an adapter forward EOF to its worker', { timeout: 10000 }, async t => {
  const { client, pid, exits } = await started(t, {}, 'wrapper');
  assert.equal((await client.prompt('stream')).stopReason, 'end_turn');
  await client.close();
  assert.deepEqual(exits, []);
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
});

test('ACP isolates failing update and exit callbacks from process events', async t => {
  for (const asyncFailure of [false, true]) {
    const fail = () => {
      if (asyncFailure) return Promise.reject(Error('private detail'));
      throw Error('private detail');
    };
    const { client } = await started(t, {
      onUpdate: p => p.update.content.text === 'running' ? fail() : undefined,
      onExit: fail,
    });
    await assert.rejects(client.prompt('hang'), { code: 'ACP_CALLBACK' });
    assert(client.closed);
    await client.close();
  }
});
