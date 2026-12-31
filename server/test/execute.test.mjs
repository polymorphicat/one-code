import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  createControllers, createLocalMergeExecutor, createMergePreviewReader, createRepositoryReader,
} from '../dist/index.js';
import { LocalGit } from '../dist/git.js';
import { host, Resources, spec } from './fixture.mjs';

async function setup(t, configure = () => {}) {
  const e = host(t);
  e.declare();
  configure(e);
  const previews = new Resources();
  previews.declare('P', { diffUid: 'D1' });
  const opts = {
    ...e.options(), mergePreviews: previews.port('worker'),
    access: async () => true, conflictPreviewId: null,
  };
  const reader = createMergePreviewReader(opts.mergePreviews, opts.diffs, opts.access);
  const controller = createControllers(opts);
  const refresh = async () => {
    await controller.reconcile();
    const { status } = previews.state.get('P');
    assert.equal(status.phase, 'Ready', JSON.stringify(status));
    return reader.getPreview('P', status.resultId);
  };
  const selected = await refresh();
  const request = { requestId: 'K1', previewUid: 'P', previewId: selected.previewId };
  const executor = (overrides = {}) =>
    createLocalMergeExecutor({ ...opts, authorizeWrite: async () => true, ...overrides });
  return { ...e, request, selected, executor, refresh, opts, previews };
}

const checkoutSource = e => e.git('switch', '-q', 'feature');
const refs = e => e.git('show-ref', '--head');

test('stage a new merge blob, commit the exact tree, preserve both parents, index and dirty source', async t => {
  const e = await setup(t, e => {
    e.commit('feature.txt', 'top\nbase\n', 'also change feature on target');
    checkoutSource(e);
  });
  const { git, request, selected } = e;
  assert.equal(selected.outcome.kind, 'Clean');
  const before = git('rev-parse', 'main');
  const index = readFileSync(join(e.root, '.git/index'));
  writeFileSync(join(e.root, 'feature.txt'), 'unsaved');
  const calls = [];
  const executor = e.executor({ authorizeWrite: async op => {
    calls.push(op);
    return op.diffUid === 'D1' && op.comparisonId === selected.input.review.resultId &&
      op.tree === selected.outcome.tree && op.source.oid === e.s1 &&
      op.target.oid === before && op.checks.length >= 2;
  } });
  assert.equal(await executor.getReceipt(request), null);
  const receipt = await executor.execute(request);
  assert.deepEqual(calls.map(c => c.phase), ['stage', 'commit']);
  assert.equal(git('rev-parse', 'main'), receipt.commit);
  assert.equal(git('rev-parse', 'feature'), e.s1);
  assert.equal(git('show', '-s', '--format=%T %P', 'main'), [selected.outcome.tree, before, e.s1].join(' '));
  assert.equal(git('show', 'main:feature.txt'), 'top\nbase\nred');
  assert.deepEqual(readFileSync(join(e.root, '.git/index')), index);
  assert.equal(readFileSync(join(e.root, 'feature.txt'), 'utf8'), 'unsaved');
  git('fsck', '--no-dangling');
  const after = refs(e);
  const next = await e.refresh();
  assert.notEqual(next.previewId, request.previewId);
  assert.deepEqual(await executor.execute(request), receipt);
  assert.deepEqual(await e.executor().getReceipt(request), receipt);
  assert.equal(calls.length, 2);
  await assert.rejects(executor.execute({ ...request, previewId: next.previewId }),
    { code: 'IDEMPOTENCY_CONFLICT' });
  const newRequest = { ...request, requestId: 'K2', previewId: next.previewId };
  await assert.rejects(executor.execute(newRequest), { code: 'FORBIDDEN' });
  await assert.rejects(e.executor().execute(newRequest), { code: 'ALREADY_MERGED' });
  assert.equal(refs(e), after);
  e.diffs.allowed = false;
  await assert.rejects(executor.getReceipt(request), { code: 'FORBIDDEN' });
  await assert.rejects(executor.execute(request), { code: 'FORBIDDEN' });
});

for (const side of ['source', 'target']) {
  test('real Git transaction rejects a ' + side + ' move after the last preflight', async t => {
    const e = await setup(t, checkoutSource);
    let changed;
    const executor = e.executor({ authorizeWrite: async op => {
      if (op.phase === 'commit') {
        const old = op[side];
        const oid = e.git('commit-tree', old.oid + '^{tree}', '-p', old.oid, '-m', 'external');
        e.git('update-ref', old.ref, oid, old.oid);
        changed = refs(e);
      }
      return true;
    } });
    await assert.rejects(executor.execute(e.request), { code: 'INPUT_CHANGED' });
    assert.ok(changed);
    assert.equal(refs(e), changed);
    assert.equal(await executor.getReceipt(e.request), null);
  });
}

test('the executor requires a separate write grant at both phases and rechecks storage and access', async t => {
  const e = await setup(t, checkoutSource);
  const before = refs(e);
  const count = e.git('count-objects', '-v');
  await assert.rejects(createLocalMergeExecutor(e.opts).execute(e.request), { code: 'FORBIDDEN' });
  assert.equal(e.git('count-objects', '-v'), count);
  for (const kind of ['denied', 'read', 'aborted', 'stale']) {
    const stop = new AbortController();
    let read = true;
    const executor = e.executor({ access: async () => read, authorizeWrite: async op => {
      if (op.phase === 'commit') {
        if (kind === 'denied') return false;
        if (kind === 'read') read = false;
        if (kind === 'aborted') stop.abort();
        if (kind === 'stale') e.diffs.declare('D1', spec);
      }
      return true;
    } });
    await assert.rejects(executor.execute(e.request, stop.signal), kind === 'aborted' ?
      { name: 'AbortError' } : { code: kind === 'stale' ? 'VERSION_CONFLICT' : 'FORBIDDEN' });
    assert.equal(refs(e), before);
  }
});

test('checked out targets are blocked, including linked worktrees created after preflight', async t => {
  const e = await setup(t);
  await assert.rejects(e.executor().execute(e.request), { code: 'TARGET_CHECKED_OUT' });
  checkoutSource(e);
  const before = refs(e);
  const executor = e.executor({ authorizeWrite: async op => {
    if (op.phase === 'commit') e.git('worktree', 'add', '-q', join(e.dir, 'linked'), 'main');
    return true;
  } });
  await assert.rejects(executor.execute(e.request), { code: 'TARGET_CHECKED_OUT' });
  assert.equal(refs(e), before);
  // Aborting a prepared transaction must release all its locks.
  e.git('worktree', 'remove', join(e.dir, 'linked'));
  await e.executor().execute(e.request);
});

test('do not replace a symbolic branch even when it resolves to the expected commit', async t => {
  const e = await setup(t, checkoutSource);
  e.git('branch', 'other', e.t1);
  const executor = e.executor({ authorizeWrite: async op => {
    if (op.phase === 'commit') e.git('symbolic-ref', 'refs/heads/main', 'refs/heads/other');
    return true;
  } });
  await assert.rejects(executor.execute(e.request), { code: 'UNSUPPORTED' });
  assert.equal(e.git('symbolic-ref', 'refs/heads/main'), 'refs/heads/other');
  assert.equal(e.git('rev-parse', 'other'), e.t1);
  assert.equal(await executor.getReceipt(e.request), null);
});

test('lost acknowledgement after commit is recovered from the original receipt, never by re-merging', async t => {
  const e = await setup(t, checkoutSource);
  const publish = LocalGit.prototype.publishMerge;
  const fault = t.mock.method(LocalGit.prototype, 'publishMerge', async function (...args) {
    await publish.apply(this, args);
    throw Object.assign(Error('lost ACK'), { code: 'REF_TRANSACTION_FAILED' });
  });
  const receipt = await e.executor().execute(e.request);
  e.git('switch', '-q', 'main');
  e.commit('later', 'ok', 'later commit');
  const after = refs(e);
  assert.deepEqual(await e.executor().execute(e.request), receipt);
  assert.equal(refs(e), after);
  assert.equal(fault.mock.callCount(), 1);
  checkoutSource(e);
  e.git('branch', '-f', 'main', e.t1);
  await assert.rejects(e.executor().getReceipt(e.request), { code: 'MERGE_UNCONFIRMED' });
  assert.equal(e.git('rev-parse', 'main'), e.t1);
});

test('conflict and rebase requirement block writes independently of a permissive host', async t => {
  const e = await setup(t, e => {
    e.commit('feature.txt', 'base\nblue\n', 'conflict');
    checkoutSource(e);
  });
  assert.equal(e.selected.outcome.kind, 'Conflict');
  await assert.rejects(e.executor().execute(e.request), { code: 'MERGE_CONFLICT' });
  e.commit('feature.txt', 'base\n', 'drop conflicting text');
  const clean = await e.refresh();
  assert.equal(clean.outcome.kind, 'Clean');
  const before = refs(e);
  await assert.rejects(e.executor({ conflictPreviewId: e.request.previewId })
    .execute({ ...e.request, previewId: clean.previewId }), { code: 'REBASE_REQUIRED' });
  assert.equal(refs(e), before);
});

test('unmapped legacy version never silently follows a ref in comparison or repository reads', async t => {
  const e = host(t);
  e.declare();
  const options = e.options();
  const c = createControllers(options);
  const reader = createRepositoryReader(options.repositories, options.resolveDirectory);
  for (const side of ['source', 'target']) {
    const selection = { ...spec[side], version: e.base };
    e.diffs.declare('D1', { ...spec, [side]: selection });
    await c.reconcile();
    assert.equal(e.status().phase, 'Failed');
    assert.equal(e.status().reason, 'INVALID_SPEC');
    await assert.rejects(reader.resolveRevision(selection), { code: 'INVALID_SPEC' });
    assert.equal((await reader.resolveRevision({ ...spec[side], oid: e.base })).oid, e.base);
  }
});

test('reject extra client policy fields and unsupported branch selections without moving any ref', async t => {
  const e = await setup(t, checkoutSource);
  const before = refs(e);
  await assert.rejects(e.executor().execute({ ...e.request, conflictPreviewId: null }), { code: 'INVALID_ARGUMENT' });
  await assert.rejects(e.executor().execute({ ...e.request, requestId: '' }), { code: 'INVALID_ARGUMENT' });
  e.diffs.declare('D1', { ...spec, target: { repoId: 'R7', oid: e.t1 } });
  const pinned = await e.refresh();
  await assert.rejects(e.executor().execute({ ...e.request, previewId: pinned.previewId }),
    { code: 'BRANCH_REQUIRED' });
  e.diffs.declare('D1', { ...spec, target: spec.source });
  const self = await e.refresh();
  await assert.rejects(e.executor().execute({ ...e.request, previewId: self.previewId }),
    { code: 'INVALID_SPEC' });
  assert.equal(refs(e), before);
});

test('concurrent copies of one request return one commit and a single receipt', async t => {
  const e = await setup(t, checkoutSource);
  const both = Promise.withResolvers();
  let n = 0;
  const authorizeWrite = async ({ phase }) => {
    if (phase === 'commit') {
      if (++n === 2) both.resolve();
      await both.promise;
    }
    return true;
  };
  const [a, b] = await Promise.all([1, 2].map(() => e.executor({ authorizeWrite }).execute(e.request)));
  assert.equal(n, 2);
  assert.deepEqual(a, b);
  assert.equal(e.git('rev-parse', 'main'), a.commit);
  assert.equal(e.git('for-each-ref', '--format=%(objectname)', 'refs/one-code'), a.commit);
});
