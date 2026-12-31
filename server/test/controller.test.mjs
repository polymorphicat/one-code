import assert from 'node:assert/strict';
import { renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createControllers, createReader, createRepositoryReader } from '../dist/index.js';
import { LocalGit } from '../dist/git.js';
import { hash, host, reject, spec } from './fixture.mjs';

const allowed = async () => true;
const ready = env => {
  assert.equal(env.status()?.phase, 'Ready', JSON.stringify(env.status()));
  return env.status().resultId;
};
async function until(predicate) {
  for (let i = 0; i < 200; i++) {
    if (predicate()) return;
    await delay(15);
  }
  assert.fail('controller did not converge');
}
test('the packaged controller works with an independently supplied port', async t => {
  const env = host(t);
  env.declare();
  const { createControllers: create } = await import('@polymorphicat/one-code-server');
  const service = create(env.options());
  await service.reconcile();
  const id = ready(env);
  await service.reconcile();
  assert.equal(ready(env), id);
});

test('missing repository, lost creations, restart from snapshots and historical reads without Git', async t => {
  const env = host(t);
  const first = createControllers(env.options());
  await first.reconcile();
  assert.equal(env.status().phase, 'Waiting');
  env.declare(); // No event delivered. Start a completely new controller.
  await createControllers(env.options('second')).reconcile();
  const id = ready(env);
  assert.deepEqual(env.diffs.actions.map(x => x.status.phase), ['Running', 'Waiting', 'Running', 'Ready']);
  const r = createReader(env.options().diffs, allowed);
  const { input } = await r.getComparison('D1', id);
  assert.equal(input.source.oid, env.s1);
  assert.equal(input.target.oid, env.t1);
  assert.equal(input.base.oid, env.base);
  renameSync(env.root, join(env.dir, 'offline'));
  assert.match(String(await r.getDiff('D1', id)), /\+red/);
  assert.equal(String(await r.readSide('D1', id, 'base', 'feature.txt')), 'base\n');
  assert.equal(String(await r.readSide('D1', id, 'source', 'feature.txt')), 'base\nred\n');
  assert.equal(String(await r.readSide('D1', id, 'target', 'target.txt')), 'v1\n');
  assert.deepEqual(await r.listChangedFiles('D1', id), [{ status: 'M', path: 'feature.txt' }]);
  await assert.rejects(r.getComparison('D2', id), { code: 'NOT_FOUND' });
});

test('separate ports, a lost claim response, repeated notifications and cold scans', async t => {
  const env = host(t);
  env.declare();
  const opts = env.options();
  assert.throws(() => createControllers({ ...opts, diffs: { role: 'owner' } }), { code: 'FORBIDDEN' });
  const requests = [];
  const { claim } = opts.diffs;
  opts.diffs.claim = async req => {
    requests.push(structuredClone(req));
    const receipt = await claim(req);
    if (requests.length === 1) reject('ACK_LOST');
    return receipt;
  };
  const count = t.mock.method(LocalGit.prototype, 'diff');
  const c = createControllers(opts);
  await c.reconcile();
  const id = ready(env);
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[0], requests[1]);
  await c.reconcile();
  await createControllers(env.options('cold')).reconcile();
  assert.equal(ready(env), id);
  assert.equal(env.diffs.actions.length, 2);
  assert.equal(env.repositories.actions.length, 2);
  assert.equal(count.mock.callCount(), 1);
});

test('expired worker cannot replace the result of a takeover', async t => {
  const env = host(t);
  env.declare();
  const opts = env.options('old');
  const blocked = Promise.withResolvers(), release = Promise.withResolvers();
  const put = opts.diffs.putBlock;
  opts.diffs.putBlock = async (...args) => {
    blocked.resolve();
    await release.promise;
    return put(...args);
  };
  const a = createControllers(opts).reconcile();
  await blocked.promise;
  const fence = env.status().fence;
  assert.equal(env.status().phase, 'Running');
  env.status().expiresAt = 0;
  try {
    await createControllers(env.options('new')).reconcile();
    assert(env.status().fence > fence);
    assert.equal(env.diffs.actions.at(-1).holder, 'new');
  } finally { release.resolve(); }
  const winner = ready(env);
  await a;
  assert.equal(ready(env), winner);
  assert.equal(env.diffs.published.size, 1);
});

test('renew while blocked and finish with the newest lease version', async t => {
  const env = host(t);
  env.declare();
  const opts = env.options();
  const put = opts.diffs.putBlock;
  opts.diffs.putBlock = async (...args) => {
    if (!env.diffs.blocks.size) await until(() => env.diffs.actions.some(a => a.op === 'renew'));
    return put(...args);
  };
  await createControllers({ ...opts, ttlMs: 900 }).reconcile();
  ready(env);
  assert(env.diffs.actions.some(a => a.op === 'renew'));
});

test('S1/T1 → S2/T1 → S2/T2, same patch with a new input, then a changed base', async t => {
  const env = host(t);
  env.declare();
  const c = createControllers(env.options()), r = createReader(env.options().diffs, allowed);
  const compute = t.mock.method(LocalGit.prototype, 'diff');
  await c.reconcile();
  const one = ready(env);
  env.git('switch', '-q', 'feature');
  const s2 = env.commit('feature.txt', 'base\nred\nblue\n', 'S2');
  env.git('switch', '-q', 'main');
  await c.reconcile();
  const two = ready(env);
  const t2 = env.commit('target.txt', 'v2\n', 'T2');
  env.git('pack-refs', '--all');
  await c.reconcile();
  const three = ready(env);
  assert.notEqual(two, three);
  assert.equal(compute.mock.callCount(), 2);
  const patch = await r.getDiff('D1', two);
  assert.equal(hash(patch), 'b2c94fbf5fc2b7ed779dff326d5472838b28554ce80b87d85114a8d491852513');
  assert.deepEqual(patch, await r.getDiff('D1', three));
  assert.notDeepEqual(patch, await r.getDiff('D1', one));
  assert.equal((await r.getComparison('D1', two)).input.target.oid, env.t1);
  const current = await r.getComparison('D1', three);
  assert.equal(current.input.target.oid, t2);
  assert.equal(current.input.source.oid, s2);
  assert.equal(current.inputVersion, 3);
  assert.equal(current.generation, 1);
  env.git('merge', '-q', '--no-edit', env.s1);
  await c.reconcile();
  const four = ready(env);
  assert.equal((await r.getComparison('D1', four)).input.base.oid, env.s1);
  assert.equal(compute.mock.callCount(), 3);
  assert.equal(env.diffs.published.size, 4);
});

test('watch from list cursor, gap replaces state, deletion/recreation, revoke and stop', async t => {
  const env = host(t);
  const abort = new AbortController();
  const opts = env.options();
  const job = createControllers({ ...opts, pollMs: 60_000 }).run(abort.signal);
  try {
    await until(() => env.diffs.after);
    assert.equal(env.diffs.after.position, 1);
    assert.equal(env.status().phase, 'Waiting');
    env.declare();
    env.repositories.changes.emit('ping', true);
    await until(() => env.status()?.phase === 'Ready');
    const id = ready(env);
    env.diffs.state.delete('D1');
    env.diffs.declare('D2', spec);
    env.diffs.changes.emit('ping', true);
    await until(() => env.diffs.state.get('D2').status?.phase === 'Ready');
    assert.notEqual(env.diffs.state.get('D2').status.resultId, id);
    env.diffs.allowed = false;
    env.diffs.changes.emit('ping', false);
    await assert.rejects(job, { code: 'FORBIDDEN' });
    assert.equal(env.repositories.changes.listenerCount('ping'), 0);
  } finally {
    abort.abort();
    await job.catch(() => {});
  }
});

test('reader rechecks both-side grants after readBlock, including cached snapshot handles', async t => {
  const env = host(t);
  env.declare();
  const opts = env.options();
  await createControllers(opts).reconcile();
  let grant = true;
  const r = createReader(opts.diffs, async (uid, id, input) => grant && input.target.repoId === 'R7');
  const snapshot = await r.openSnapshot('D1', ready(env), 'source');
  const original = opts.diffs.readBlock;
  opts.diffs.readBlock = async (...args) => {
    const bytes = await original(...args);
    grant = false;
    return bytes;
  };
  await assert.rejects(snapshot.read('feature.txt'), { code: 'FORBIDDEN' });
  await assert.rejects(snapshot.list(), { code: 'FORBIDDEN' });
  await assert.rejects(r.getDiff('D1', ready(env)), { code: 'FORBIDDEN' });
});

test('block failures and Git changes during preparation cannot publish a partial or stale comparison', async t => {
  const env = host(t);
  env.declare();
  const opts = env.options();
  const put = opts.diffs.putBlock;
  opts.diffs.putBlock = async () => reject('MISSING_CONTENT');
  const c = createControllers(opts);
  await c.reconcile();
  assert.equal(env.status().phase, 'Failed');
  assert.equal(env.diffs.published.size, 0);
  let changed = false;
  opts.diffs.putBlock = async (...args) => {
    if (!changed) { changed = true; env.commit('target.txt', 'v2\n', 'T2'); }
    return put(...args);
  };
  await c.reconcile();
  assert.equal(env.status().reason, 'INPUT_CHANGED');
  assert.equal(env.diffs.published.size, 0);
  await c.reconcile();
  const id = ready(env);
  assert.equal((await createReader(opts.diffs, allowed).getComparison('D1', id)).input.target.oid,
    env.git('rev-parse', 'HEAD'));
});

test('no MR required, pin Git object bytes, ignore working tree changes and never follow symlinks', async t => {
  const env = host(t);
  env.declare();
  symlinkSync('../outside', join(env.root, 'link'));
  env.git('add', 'link');
  env.git('commit', '-qm', 'symlink');
  const opts = env.options();
  const reader = createRepositoryReader(opts.repositories, opts.resolveDirectory);
  assert.equal((await reader.listRefs('R7')).length, 2);
  const rev = await reader.resolveRevision(spec.target);
  writeFileSync(join(env.root, 'target.txt'), 'working tree');
  assert.equal(String(await reader.getBlob(rev, 'target.txt')), 'v1\n');
  await assert.rejects(reader.getBlob(rev, 'link'), { code: 'UNSUPPORTED_ENTRY' });
  await assert.rejects(reader.getBlob(rev, '../outside'), { code: 'NOT_FOUND' });
  await assert.rejects(reader.resolveRevision({ repoId: 'R7', ref: 'main' }), { code: 'INVALID_REF' });
  await assert.rejects(reader.getBlob({ ...rev, tree: env.base }, 'target.txt'), { code: 'REVISION_UNAVAILABLE' });
  env.repositories.declare('R7', { directoryRef: '/not-an-authorization' });
  await assert.rejects(reader.listRefs('R7'), { code: 'FORBIDDEN' });
});

test('a revoked directory grant prevents returning an in-flight repository read', async t => {
  const env = host(t);
  env.declare();
  const opts = env.options();
  let calls = 0;
  const reader = createRepositoryReader(opts.repositories, async () => ++calls === 1 ? env.root : null);
  await assert.rejects(reader.listRefs('R7'), { code: 'FORBIDDEN' });
});

test('two authorized local repositories resolve fork objects without fetching or importing them', async t => {
  const env = host(t);
  env.declare();
  const fork = join(env.dir, 'fork.git');
  env.git('clone', '--bare', '--no-local', '-q', env.root, fork);
  const moved = env.commit('target.txt', 'advanced independently\n', 'unfetched upstream');
  env.repositories.declare('R8', { directoryRef: 'second' });
  env.diffs.declare('D1', { ...spec, source: { repoId: 'R8', ref: spec.source.ref } });
  const opts = env.options();
  const grant = opts.resolveDirectory;
  opts.resolveDirectory = async (uid, ref) => uid === 'R8' && ref === 'second' ? fork : grant(uid, ref);
  await createControllers(opts).reconcile();
  const reader = createReader(opts.diffs, allowed);
  const id = ready(env);
  const { input } = await reader.getComparison('D1', id);
  assert.equal(input.source.repoId, 'R8');
  assert.equal(input.target.oid, moved);
  assert.equal(input.base.oid, env.base);
  assert.equal(String(await reader.readSide('D1', id, 'target', 'target.txt')), 'advanced independently\n');
  const repos = createRepositoryReader(opts.repositories, opts.resolveDirectory);
  await assert.rejects(repos.resolveRevision({ repoId: 'R8', oid: moved }), { code: 'GIT_UNAVAILABLE' });
});

test('a rejected block at finish closes the lease with a failure and no published ID', async t => {
  const env = host(t);
  env.declare();
  const opts = env.options();
  const finish = opts.diffs.finish;
  opts.diffs.finish = async req => {
    if (req.phase === 'Ready') reject('CORRUPT_CONTENT');
    return finish(req);
  };
  await createControllers(opts).reconcile();
  assert.equal(env.status().phase, 'Failed');
  assert.equal(env.status().reason, 'CORRUPT_CONTENT');
  assert.equal(env.diffs.published.size, 0);
});
