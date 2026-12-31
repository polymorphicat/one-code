import { isDeepStrictEqual } from 'node:util';
import { resolveComparison } from './git.js';
import { metadata, openFiles, part, read, readyResult } from './materials.js';
import { diffSpec, fail, isOid, object } from './model.js';
import type { Access } from './materials.js';
import type { MergeInput, MergeOutcome } from './merge.js';
import type { DirectoryGrant } from './model.js';
import type { Reader } from './resource-port.js';

export type MergePreview = {
  previewId: string;
  generation: number;
  inputVersion: number;
  input: MergeInput;
  sourceContainsTarget: boolean;
  outcome: MergeOutcome;
};

export type MergeGuard = {
  repositories: Reader;
  resolveDirectory: DirectoryGrant;
  // From the trusted MR binding, never a flag supplied by a UI. Null means
  // that the current round has no unresolved rebase requirement.
  conflictPreviewId: string | null;
};

function decodeOutcome(bytes: Buffer): MergeOutcome {
  let v;
  try { v = JSON.parse(bytes.toString('utf8')); } catch { return fail('CORRUPT_CONTENT'); }
  if (v?.kind === 'Clean' && isOid(v.tree)) return { kind: 'Clean', tree: v.tree };
  if (v?.kind !== 'Conflict' || !Array.isArray(v.conflicts) || !v.conflicts.length) fail('CORRUPT_CONTENT');
  for (const issue of v.conflicts) {
    if (!issue || typeof issue.type !== 'string' || !Array.isArray(issue.paths) || !issue.paths.length ||
        !issue.paths.every((p: unknown) => typeof p === 'string' && p) || !Array.isArray(issue.entries))
      fail('CORRUPT_CONTENT');
    for (const entry of issue.entries) {
      if (!entry || !['base', 'source', 'target'].includes(entry.side) || !issue.paths.includes(entry.path) ||
          !isOid(entry.oid) || typeof entry.mode !== 'string') fail('CORRUPT_CONTENT');
    }
  }
  return { kind: 'Conflict', conflicts: v.conflicts };
}

export function createMergePreviewReader(previews: Reader, diffs: Reader, access: Access) {
  async function open(uid: string, id: string) {
    const { manifest, status, input: data, spec } = await readyResult(previews, uid, id);
    if (!object(manifest.metadata) || manifest.metadata.format !== 'merge-v1' ||
        !isDeepStrictEqual(manifest.metadata.input, data) || !object(data) || data.strategy !== 'ort-v1' ||
        !object(spec.spec) || typeof data.diffUid !== 'string' || spec.spec.diffUid !== data.diffUid ||
        !object(data.review) || typeof data.review.resultId !== 'string') fail('CORRUPT_CONTENT');
    const input = data as MergeInput;
    const { diffUid, review, comparison } = input;
    // Reuse the original protected Diff. Access to a preview alone does
    // not grant access to either repository or to the review materials.
    const authorize = async () => {
      const saved = await readyResult(diffs, diffUid, review.resultId);
      const original = metadata(saved).input;
      if (saved.spec.generation !== review.generation || saved.status.inputVersion !== review.inputVersion ||
          original.mode !== 'three-dot' || !isDeepStrictEqual(original, comparison)) fail('CORRUPT_CONTENT');
      if (await access(diffUid, review.resultId, structuredClone(original)) !== true) fail('FORBIDDEN');
      await readyResult(previews, uid, id);
      return saved.spec;
    };
    const reviewSpec = await authorize();
    const check = async () => { await authorize(); };
    const bytes = (name: string) => read(previews, uid, manifest, part(manifest, name), check);
    const outcome = decodeOutcome(await bytes('outcome'));
    const preview: MergePreview = {
      previewId: id, generation: status.observedGeneration, inputVersion: status.inputVersion,
      input: structuredClone(input), sourceContainsTarget: comparison.base.oid === comparison.target.oid,
      outcome,
    };
    return { preview, manifest, reviewSpec, check, bytes };
  }

  // Returning these checks is not a merge. The executor still needs the MR
  // binding/authorization and an atomic operation conditional on BOTH heads.
  async function verifyForMerge(uid: string, id: string, guard: MergeGuard,
    signal = new AbortController().signal) {
    signal.throwIfAborted();
    const { preview, reviewSpec, check } = await open(uid, id);
    const { generation, inputVersion, outcome, input: { diffUid, review, comparison } } = preview;
    const selection = { generation, inputVersion, resultId: id };
    const guards = async () => [
      ...await previews.readyChecks(uid, selection),
      ...await diffs.readyChecks(diffUid, review),
    ];
    await guards();
    if (outcome.kind !== 'Clean') fail('MERGE_CONFLICT');
    const { source, target } = diffSpec(reviewSpec);
    if (!source.ref?.startsWith('refs/heads/') || !target.ref?.startsWith('refs/heads/'))
      fail('BRANCH_REQUIRED');
    // Even a review with an explicit OID plus a ref must re-read the ref.
    const liveSpec = { ...reviewSpec, spec: {
      mode: 'three-dot', source: { repoId: source.repoId, ref: source.ref },
      target: { repoId: target.repoId, ref: target.ref },
    } };
    const { input: live, git } = await resolveComparison(guard.repositories, guard.resolveDirectory, liveSpec, signal);
    if (!isDeepStrictEqual(comparison, live)) fail('INPUT_CHANGED');
    if (guard.conflictPreviewId !== null) {
      if (!guard.conflictPreviewId) fail('REBASE_REQUIRED');
      const { preview: old } = await open(uid, guard.conflictPreviewId);
      const blocked = old.input.comparison;
      if (old.outcome.kind !== 'Conflict' || old.input.diffUid !== diffUid ||
          blocked.target.repoId !== live.target.repoId || blocked.source.repoId !== live.source.repoId ||
          blocked.target.repositoryGeneration !== live.target.repositoryGeneration ||
          blocked.source.repositoryGeneration !== live.source.repositoryGeneration ||
          !await git.isAncestor(blocked.target.oid, live.source.oid)) fail('REBASE_REQUIRED');
    }
    const checks = await guards();
    await check();
    signal.throwIfAborted();
    return {
      previewId: id, tree: outcome.tree, checks,
      source: { repoId: source.repoId, ref: source.ref, oid: live.source.oid },
      target: { repoId: target.repoId, ref: target.ref, oid: live.target.oid },
    };
  }

  return {
    async getPreview(uid: string, id: string) {
      return (await open(uid, id)).preview;
    },
    async getTargetDiff(uid: string, id: string) {
      return (await open(uid, id)).bytes('target.diff');
    },
    async getMergeDiff(uid: string, id: string) {
      const { preview, bytes } = await open(uid, id);
      if (preview.outcome.kind !== 'Clean') fail('MERGE_CONFLICT');
      return bytes('merge.diff');
    },
    async openMergedSnapshot(uid: string, id: string) {
      const { preview, manifest, check } = await open(uid, id);
      if (preview.outcome.kind !== 'Clean') fail('MERGE_CONFLICT');
      const files = await openFiles(previews, uid, manifest, part(manifest, 'merged'), check);
      return { previewId: id, tree: preview.outcome.tree, ...files };
    },
    verifyForMerge,
  };
}
