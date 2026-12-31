import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';
import { LocalGit, resolveComparison } from './git.js';
import { previewPlan } from './merge.js';
import { withLease } from './lease.js';
import { comparison, upload } from './materials.js';
import { errorCode, fail, object, sha256 } from './model.js';
import type { DirectoryGrant } from './model.js';
import type { Batch, Controller, Json, Manifest, Published, Spec } from './resource-port.js';

export type ControllerOptions = {
  repositories: Controller;
  diffs: Controller;
  mergePreviews?: Controller;
  resolveDirectory: DirectoryGrant;
  ttlMs?: number;
  pollMs?: number;
  onError?: (code: string) => void;
};
type Plan = {
  input: Json;
  prepare: (signal: AbortSignal, previous: Published | null) => Promise<Manifest>;
};
type Oversize = Map<string, { version: number; input: Json }>;
type Work = (spec: Spec, signal: AbortSignal) => Promise<Plan>;

function uids(snapshot: Batch) {
  const ids = new Set<string>();
  for (const record of snapshot.records) {
    if ('delete' in record) continue;
    if (!object(record.value) || typeof record.value.uid !== 'string') fail('INVALID_SNAPSHOT');
    ids.add(record.value.uid);
  }
  return ids;
}

async function reconcileOne(
  port: Controller, uid: string, work: Work, opts: ControllerOptions, signal: AbortSignal, oversize: Oversize,
) {
  const view = await port.lookup(uid);
  const spec = view.spec;
  if (!spec?.enabled || spec.uid !== uid) { oversize.delete(uid); return; }
  const { specVersion, statusVersion, status } = view;
  const guard = { uid, specVersion, statusVersion };
  if (status?.phase === 'Running' && status.observedGeneration === spec.generation &&
      status.expiresAt > Date.now()) return;
  let plan: Plan;
  try {
    plan = await work(spec, signal);
  } catch (error) {
    signal.throwIfAborted();
    const reason = errorCode(error);
    if (reason === 'FORBIDDEN') throw error;
    const phase = ['REPOSITORY_UNAVAILABLE', 'REVIEW_UNAVAILABLE'].includes(reason) ? 'Waiting' : 'Failed';
    if (status?.phase === phase && status.observedGeneration === spec.generation &&
        status.reason === reason) return;
    await withLease(port, guard, { reason }, opts.ttlMs ?? 30000, signal,
      async () => ({ phase, reason }));
    return;
  }

  // An identical oversized result cannot succeed on the next poll. Keep
  // only its small input identity and drop it on change, retirement or stop.
  const prior = oversize.get(uid);
  if (status?.phase === 'Failed' && status.reason === 'MATERIAL_TOO_LARGE' &&
      prior?.version === specVersion && isDeepStrictEqual(prior.input, plan.input)) return;
  oversize.delete(uid);
  let previous: Published | null = null;
  if (status?.phase === 'Ready' && status.observedGeneration === spec.generation) {
    previous = await port.getResult(uid, status.resultId);
    if (!previous || previous.status.uid !== uid || previous.manifest.id !== status.resultId)
      fail('MISSING_CONTENT');
    if (isDeepStrictEqual(previous.input, plan.input)) return;
  }
  const outcome = await withLease(port, guard, plan.input, opts.ttlMs ?? 30000, signal, async active => {
    const manifest = await plan.prepare(active, previous);
    active.throwIfAborted();
    const current = await port.lookup(uid);
    if (!current.spec?.enabled || current.specVersion !== specVersion ||
        current.spec.uid !== uid || current.spec.generation !== spec.generation)
      fail('VERSION_CONFLICT');
    // Git can advance independently of the declaration. Reopen the grants
    // and resolve both heads again even when watch has delivered no changes.
    const verified = await work(current.spec, active).catch(error => {
      if (['INPUT_CHANGED', 'REVIEW_UNAVAILABLE'].includes(errorCode(error))) return null;
      throw error;
    });
    if (!verified || !isDeepStrictEqual(verified.input, plan.input))
      return { phase: 'Failed', reason: 'INPUT_CHANGED' };
    return { phase: 'Ready', manifest, verifiedInput: verified.input };
  });
  if (outcome.phase === 'Failed') {
    if (outcome.reason === 'MATERIAL_TOO_LARGE')
      oversize.set(uid, { version: specVersion, input: plan.input });
    opts.onError?.(outcome.reason);
  }
}

export function createControllers(opts: ControllerOptions) {
  const { repositories, diffs, mergePreviews, resolveDirectory } = opts;
  const pollMs = opts.pollMs ?? 15_000;
  if (repositories.role !== 'controller' || diffs.role !== 'controller' ||
      (mergePreviews && mergePreviews.role !== 'controller')) fail('FORBIDDEN');
  if (mergePreviews === repositories || mergePreviews === diffs) fail('INVALID_OPTIONS');
  if (!Number.isSafeInteger(pollMs) || pollMs < 10 || pollMs > 60_000 ||
      !Number.isSafeInteger(opts.ttlMs ?? 30000) || (opts.ttlMs ?? 30000) < 3 ||
      (opts.ttlMs ?? 30000) > 86_400_000) fail('INVALID_OPTIONS');

  const repository: Work = async (spec, signal) => {
    const git = await LocalGit.open(spec, resolveDirectory, signal);
    const refs = Buffer.from(JSON.stringify(await git.refs()));
    const input = { repoId: spec.uid, generation: spec.generation, refsDigest: sha256(refs) };
    return {
      input,
      async prepare(active) {
        const part = await upload(repositories, spec.uid, 'refs', [refs], active);
        return { id: randomUUID(), metadata: input, parts: [part] };
      },
    };
  };

  const diff: Work = async (spec, signal) => {
    const { git, input } = await resolveComparison(repositories, resolveDirectory, spec, signal);
    return {
      input,
      prepare: async (active, previous) =>
        comparison(diffs, spec.uid, git.withSignal(active), input, previous, active),
    };
  };

  // Process dependencies first, even on a cold start without any events.
  const resources: { port: Controller; work: Work; oversize: Oversize }[] = [
    { port: repositories, work: repository, oversize: new Map() },
    { port: diffs, work: diff, oversize: new Map() },
  ];
  if (mergePreviews) resources.push({
    port: mergePreviews, oversize: new Map(),
    work: (spec, signal) => previewPlan(mergePreviews, diffs, repositories, resolveDirectory, spec, signal),
  });
  async function processBatch(port: Controller, batch: Batch, work: Work, signal: AbortSignal,
    oversize: Oversize) {
    const active = uids(batch);
    for (const uid of oversize.keys()) if (!active.has(uid)) oversize.delete(uid);
    for (const uid of active) {
      signal.throwIfAborted();
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          await reconcileOne(port, uid, work, opts, signal, oversize);
          break;
        } catch (error) {
          signal.throwIfAborted();
          const code = errorCode(error);
          if (code === 'FORBIDDEN' || code === 'IDEMPOTENCY_CONFLICT') throw error;
          if ((code === 'VERSION_CONFLICT' || code === 'INPUT_CHANGED') && attempt === 0) continue;
          if (!['LEASE_HELD', 'LEASE_LOST', 'LEASE_EXPIRED', 'ALREADY_READY'].includes(code))
            opts.onError?.(code);
          break;
        }
      }
    }
  }

  // No surviving queue or cursor is required for correctness. Each pass uses
  // replacement snapshots, not deltas. Keep at most one wakeup during a pass.
  async function scan(signal: AbortSignal) {
    const snapshots = await Promise.all(resources.map(r => r.port.list('spec')));
    for (const [i, { port, work, oversize }] of resources.entries())
      await processBatch(port, snapshots[i]!, work, signal, oversize);
    return snapshots.map(batch => batch.cursor);
  }
  async function run(signal: AbortSignal) {
    const stop = new AbortController();
    const active = AbortSignal.any([signal, stop.signal]);
    let failure: unknown;
    let pending = false;
    let wake: (() => void) | undefined;
    const notify = () => { pending = true; wake?.(); };
    if (signal.aborted) return;
    const cursors = await scan(active).catch(error => {
      if (!active.aborted) throw error;
    });
    if (!cursors) return;
    const start = cursors;
    async function observe(port: Controller, index: number) {
      let after = start[index]!;
      try {
        while (!active.aborted) {
          try {
            for await (const batch of port.watch('spec', { after, signal: active, pollMs: Math.min(250, pollMs) })) {
              active.throwIfAborted();
              after = batch.cursor;
              // Never rely on a change record's key format for deletion or
              // make authorization decisions from a cached event.
              if (batch.gap || batch.kind === 'snapshot' || batch.records.length) notify();
            }
          } catch (error) {
            active.throwIfAborted();
            if (errorCode(error) === 'FORBIDDEN') throw error;
            opts.onError?.(errorCode(error));
          }
          await sleep(Math.min(1000, pollMs), undefined, { signal: active });
          after = (await port.list('spec')).cursor;
          notify();
        }
      } catch (error) {
        if (!active.aborted) { failure = error; stop.abort(error); }
      }
    }
    const watchers = resources.map(({ port }, i) => observe(port, i));
    active.addEventListener('abort', notify, { once: true });
    try {
      while (!active.aborted) {
        if (!pending) {
          const timer = setTimeout(notify, pollMs);
          await new Promise<void>(resolve => { wake = resolve; });
          clearTimeout(timer);
        }
        wake = undefined;
        pending = false;
        if (!active.aborted) await scan(active);
      }
    } catch (error) {
      if (!active.aborted) throw error;
    } finally {
      active.removeEventListener('abort', notify);
      stop.abort();
      await Promise.all(watchers);
      for (const { oversize } of resources) oversize.clear();
    }
    if (failure) throw failure;
  }

  return {
    reconcile: async (signal = new AbortController().signal) => { await scan(signal); },
    run,
  };
}
