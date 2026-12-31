// A deterministic ACP v1 peer. Communicates only over the real child pipes.
const assert = require('node:assert/strict');
const { createInterface } = require('node:readline');
const { setImmediate: nextTick } = require('node:timers/promises');

const scenario = process.argv[2];
const pending = new Map();
const encode = message => JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n';
const send = message => process.stdout.write(encode(message));
const reply = (id, result) => send({ id, result });
const update = (sessionId, text) => send({
  method: 'session/update', params: { sessionId, update: {
    sessionUpdate: 'agent_message_chunk', content: { type: 'text', text },
  } },
});
const ask = (id, method, params) => new Promise(resolve => {
  pending.set(id, resolve);
  send({ id, method, params });
});
const allow = { optionId: 'yes', kind: 'allow_once', name: 'Allow once' };
const deny = { optionId: 'no', kind: 'reject_once', name: 'Reject once' };
const permission = (id, sessionId, options = [allow, deny]) => ask(id, 'session/request_permission',
  { sessionId, toolCall: { toolCallId: 'run-' + id, title: 'Build' }, options });

let selected;
let count = 0;
let authenticated = scenario !== 'auth';
let cancelled = false;
let latePermission;
let previousId = 0;

async function handle({ jsonrpc, method, params, id, ...response }) {
  assert.equal(jsonrpc, '2.0');
  if (!method) {
    assert(pending.has(id), 'unexpected, late or duplicate reply');
    pending.get(id)(response);
    pending.delete(id);
    return;
  }
  if (method === 'session/cancel') {
    assert.equal(id, undefined);
    assert.equal(params.sessionId, selected);
    assert.equal(cancelled, false);
    cancelled = true;
    if (scenario === 'cancel') {
      update(selected, 'after cancellation');
      latePermission = permission('late', selected);
    }
    return;
  }
  assert(id > previousId);
  previousId = id;
  switch (method) {
    case 'initialize':
      assert.equal(params.protocolVersion, 1);
      assert.equal(params.clientInfo.name, 'protocol-test');
      assert.equal(params.clientCapabilities.fs.readTextFile, false);
      assert.equal(params.clientCapabilities.fs.writeTextFile, false);
      assert.equal(params.clientCapabilities.terminal, false);
      return reply(id, {
        protocolVersion: scenario === 'v2' ? 2 : 1,
        agentCapabilities: { loadSession: scenario !== 'no-load' },
        authMethods: [{ id: 'local', name: 'Local' }],
        _meta: { pid: process.pid, literal: process.argv[3] },
      });
    case 'authenticate':
      assert.equal(params.methodId, 'local');
      authenticated = true;
      return reply(id, {});
    case 'session/new':
    case 'session/load':
      assert.deepEqual(params.mcpServers, []);
      assert.equal(params.cwd, process.cwd());
      if (!authenticated) {
        return send({ id, error: { code: -32000, message: 'Authentication required', data: 'private details' } });
      }
      selected = params.sessionId || 'session-' + (++count);
      update('unrelated', 'wrong session');
      update(selected, 'initial');
      reply(id, method === 'session/new' ? { sessionId: selected } : {});
      return;
    case 'session/prompt':
      assert.equal(params.sessionId, selected);
      assert.equal(params.prompt.length, 1);
      assert.equal(params.prompt[0].type, 'text');
      return turn(id, params.prompt[0].text);
    default:
      assert.fail('unexpected method');
  }
}

async function turn(id, text) {
  const finish = (stopReason, extra) => reply(id, { stopReason, _meta: extra });
  if (text === 'stream') {
    reply(id + 200, { stopReason: 'refusal' });
    update('unrelated', 'wrong session');
    const response = await ask(id, 'fs/read_text_file', { sessionId: selected, path: 'never' });
    assert.equal(response.error.code, -32601);
    // Deliberately split a Unicode character over two raw writes.
    const line = Buffer.from(encode({ method: 'session/update', params: { sessionId: selected, update: {
      sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '跨文件 🌱' },
    } } }));
    const offset = line.indexOf('🌱') + 2;
    process.stdout.write(line.subarray(0, offset));
    await nextTick();
    process.stdout.write(line.subarray(offset));
    update(selected, 'end');
    return finish('end_turn');
  }
  if (text === 'permission') {
    const wrong = await permission('mismatch', 'different');
    const bad = await permission('invalid', selected, [allow, allow]);
    const result = await permission(id, selected);
    return finish('end_turn', { wrong, bad, result });
  }
  if (text === 'cancel') {
    const first = permission('first', selected);
    const second = permission('second', selected);
    const responses = await Promise.all([first, second]);
    assert.equal(cancelled, true);
    responses.push(await latePermission);
    return finish('cancelled', { responses });
  }
  if (text === 'abandon') {
    const result = permission('pending', selected);
    send({ method: '$/cancel_request', params: { requestId: 'pending' } });
    return finish('end_turn', await result);
  }
  if (text === 'early-end') {
    permission('expired', selected);
    return finish('end_turn');
  }
  if (text === 'hang') {
    update(selected, 'running');
    return;
  }
  if (text === 'stubborn') {
    process.on('SIGTERM', () => {});
    setInterval(() => {}, 1000);
    update(selected, 'running');
    return;
  }
  if (text === 'crash') {
    process.stderr.write('private diagnostic');
    process.exit(9);
  }
  if (text === 'oversized') return process.stdout.write('x'.repeat(8192));
  if (text === 'bad-json') return process.stdout.write('private malformed data\n');
  if (text === 'bad-turn') return reply(id, {});
  update(selected, text);
  finish('end_turn');
}

if (scenario === 'wrapper') {
  const child = require('node:child_process').spawn(process.execPath, [__filename, 'normal', process.argv[3]]);
  process.stdin.pipe(child.stdin);
  child.stdout.pipe(process.stdout);
} else {
  createInterface({ input: process.stdin }).on('line', line => {
    handle(JSON.parse(line)).catch(() => process.exit(13));
  });
}
