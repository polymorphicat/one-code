import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createControllers, createMergePreviewReader, createReader } from '../dist/index.js';
import { LocalGit } from '../dist/git.js';
import { host, reject, Resources, spec } from './fixture.mjs';

function setup(t) {
  const e = host(t);
  e.declare();
  const previews = new Resources();
  previews.declare('P', { diffUid: 'D1' });
  const opts = { ...e.options(), mergePreviews: previews.port('one') };
  const reader = createMergePreviewReader(opts.mergePreviews, opts.diffs, async () => true);
  const state = () => previews.state.get('P').status;
  const reconcile = async () => {
    await createControllers(opts).reconcile();
    assert.equal(state().phase, 'Ready', JSON.stringify(state()));
    return reader.getPreview('P', state().resultId);
  };
  return { ...e, previews, opts, state, reconcile, reader };
}

test('preview is opt-in, waits for three-dot and isolates failed merges from author review', async t => {
  const e = setup(t);
  const c = createControllers(e.opts);
  e.previews.declare('P', { diffUid: 'missing' });
  await c.reconcile();
  assert.equal(e.state().phase, 'Waiting');
  e.previews.declare('P', { diffUid: 'D1' });
  e.diffs.declare('D1', { ...spec, mode: 'two-dot' });
  await c.reconcile();
  assert.equal(e.state().reason, 'THREE_DOT_REQUIRED');
  e.diffs.declare('D1', spec);
  const merge = t.mock.method(LocalGit.prototype, 'withMerge', () => reject('GIT_UNAVAILABLE'));
  await c.reconcile();
  assert.equal(e.state().phase, 'Failed');
  assert.equal(e.state().reason, 'GIT_UNAVAILABLE');
  assert.equal(e.previews.published.size, 0);
  const review = e.status();
  assert.equal(review.phase, 'Ready');
  const r = createReader(e.opts.diffs, async () => true);
  assert.match(String(await r.getDiff('D1', review.resultId)), /\+red/);
  merge.mock.restore();
  const result = await e.reconcile();
  assert.equal(result.input.review.resultId, review.resultId);
  assert.equal(result.outcome.kind, 'Clean');
  assert.deepEqual(await e.reconcile(), result);
  assert.equal(e.previews.published.size, 1);
});

test('a dirty checkout, staged changes and local object store are untouched', async t => {
  const e = setup(t);
  writeFileSync(join(e.root, 'feature.txt'), 'staged');
  e.git('add', 'feature.txt');
  writeFileSync(join(e.root, 'feature.txt'), 'not staged');
  const snapshot = () => ({
    refs: e.git('show-ref', '--head'), objects: e.git('count-objects', '-v'),
    index: readFileSync(join(e.root, '.git/index')), work: readFileSync(join(e.root, 'feature.txt')),
  });
  const before = snapshot();
  const p = await e.reconcile();
  assert.deepEqual(snapshot(), before);
  assert.equal(p.sourceContainsTarget, false);
  const files = await e.reader.openMergedSnapshot('P', p.previewId);
  assert.equal(String(await files.read('feature.txt')), 'base\nred\n');
  assert.equal(String(await files.read('target.txt')), 'v1\n');
  const guard = { ...e.opts, conflictPreviewId: null };
  assert.equal((await e.reader.verifyForMerge('P', p.previewId, guard)).tree, files.tree);
  const denied = { code: 'FORBIDDEN' };
  e.diffs.allowed = false;
  await assert.rejects(files.list(), denied);
  await assert.rejects(files.read('feature.txt'), denied);
  await assert.rejects(e.reader.getPreview('P', p.previewId), denied);
  e.diffs.allowed = true;
  e.previews.allowed = false;
  await assert.rejects(files.read('feature.txt'), denied);
});

test('NUL-delimited add/add and modify/delete preserve paths and only existing sides', async t => {
  const e = setup(t);
  const path = 'config\nwith\ttabs';
  e.commit(path, 'main\n', 'add on main');
  e.git('rm', '--', 'feature.txt');
  e.git('commit', '-qm', 'delete on main');
  e.git('switch', '-q', 'feature');
  e.commit(path, 'feature\n', 'add on feature');
  const { outcome, previewId } = await e.reconcile();
  assert.equal(outcome.kind, 'Conflict');
  const find = type => outcome.conflicts.find(issue => issue.type === type);
  assert.deepEqual(find('add/add').paths, [path]);
  assert.deepEqual(find('add/add').entries.map(e => e.side), ['target', 'source']);
  assert.deepEqual(find('modify/delete').paths, ['feature.txt']);
  assert.deepEqual(find('modify/delete').entries.map(e => e.side), ['base', 'source']);
  await assert.rejects(e.reader.openMergedSnapshot('P', previewId), { code: 'MERGE_CONFLICT' });
  await assert.rejects(e.reader.getMergeDiff('P', previewId), { code: 'MERGE_CONFLICT' });
});

test('explicitly selected OIDs do not authorize merging a moved ref or an unnamed branch', async t => {
  const e = setup(t);
  const pinned = { ...spec, source: { ...spec.source, oid: e.s1 } };
  e.diffs.declare('D1', pinned);
  const p = await e.reconcile();
  const guard = { ...e.opts, conflictPreviewId: null };
  e.git('switch', '-q', 'feature');
  e.commit('new', 'later', 'advance');
  assert.deepEqual(await e.reconcile(), p);
  await assert.rejects(e.reader.verifyForMerge('P', p.previewId, guard), { code: 'INPUT_CHANGED' });
  e.diffs.declare('D1', { ...spec, source: { repoId: 'R7', oid: e.s1 } });
  const detached = await e.reconcile();
  await assert.rejects(e.reader.verifyForMerge('P', detached.previewId, guard), { code: 'BRANCH_REQUIRED' });
});

test('cross-repository merge reads both stores and checks directory grants again', async t => {
  const e = setup(t);
  const fork = join(e.dir, 'fork.git');
  e.git('clone', '-q', '--bare', '--no-local', e.root, fork);
  e.git('update-ref', 'refs/heads/main', e.base);
  e.git('switch', '-q', 'feature');
  const source = e.commit('new', 'only on feature', 'push');
  e.repositories.declare('R8', { directoryRef: 'upstream' });
  e.diffs.declare('D1', { ...spec, target: { ...spec.target, repoId: 'R8' } });
  const resolve = e.opts.resolveDirectory;
  let granted = true;
  e.opts.resolveDirectory = async (uid, ref) => uid === 'R8' && granted ? fork : resolve(uid, ref);
  const p = await e.reconcile();
  assert.equal(p.input.comparison.source.oid, source);
  assert.equal(p.input.comparison.target.oid, e.t1);
  const files = await e.reader.openMergedSnapshot('P', p.previewId);
  assert.equal(String(await files.read('new')), 'only on feature');
  assert.equal(String(await files.read('target.txt')), 'v1\n');
  granted = false;
  await assert.rejects(e.reader.verifyForMerge('P', p.previewId,
    { ...e.opts, conflictPreviewId: null }), { code: 'FORBIDDEN' });
});

test('a preview declared after startup wakes its own watch without replacing Diff', { timeout: 10000 }, async t => {
  const e = setup(t);
  e.previews.state.clear();
  const stop = new AbortController();
  const job = createControllers({ ...e.opts, pollMs: 60000 }).run(stop.signal);
  const until = async check => {
    for (let i = 0; i < 200; i++) {
      if (check()) return;
      await delay(20);
    }
    assert.fail('watch did not converge');
  };
  try {
    await Promise.race([until(() => e.previews.changes.listenerCount('ping') > 0), job]);
    const original = e.status();
    assert.equal(original.phase, 'Ready');
    e.previews.declare('P', { diffUid: 'D1' });
    e.previews.changes.emit('ping', false);
    await Promise.race([until(() => e.state()?.phase === 'Ready'), job]);
    assert.equal(e.state().phase, 'Ready');
    assert.deepEqual(e.status(), original);
    assert.equal(e.diffs.actions.filter(a => a.op === 'finish').length, 1);
  } finally {
    stop.abort();
    await job;
  }
  assert.equal(e.previews.changes.listenerCount('ping'), 0);
});
