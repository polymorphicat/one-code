import { isDeepStrictEqual } from 'node:util';
import { LocalGit } from './git.js';
import { readyResult } from './materials.js';
import { parseMerge } from './merge.js';
import { diffSpec, enabled, errorCode, fail, sha256 } from './model.js';
import { createMergePreviewReader } from './preview-reader.js';
import type { Access } from './materials.js';
import type { MergeGuard } from './preview-reader.js';
import type { Check, Reader } from './resource-port.js';

export type LocalMergeRequest = {
  requestId: string;
  previewUid: string;
  previewId: string;
};

type Branch = { repoId: string; ref: string; oid: string };
type Candidate = LocalMergeRequest & {
  diffUid: string;
  comparisonId: string;
  source: Branch;
  target: Branch;
  tree: string;
};

export type MergeAuthorization = Candidate & {
  phase: 'stage' | 'commit';
  conflictPreviewId: string | null;
  checks: Check[];
};

export type LocalMergeOptions = MergeGuard & {
  diffs: Reader;
  mergePreviews: Reader;
  access: Access;
  // The trusted host must check the current MR binding, decision, checks,
  // pending conflict and write grant. Read permission is never sufficient.
  authorizeWrite: (operation: MergeAuthorization) => Promise<boolean>;
};

export type LocalMergeReceipt = Candidate & {
  // target.oid is the expected old value. commit is the value installed by
  // this operation, not a claim about the current tip of a moving branch.
  commit: string;
};

function command(value: LocalMergeRequest): LocalMergeRequest {
  if (!value || typeof value !== 'object' ||
      Object.keys(value).some(k => !['requestId', 'previewUid', 'previewId'].includes(k)))
    fail('INVALID_ARGUMENT');
  const { requestId, previewUid, previewId } = value;
  if (![requestId, previewUid, previewId].every(v => typeof v === 'string' && v.trim() && v.length <= 256))
    fail('INVALID_ARGUMENT');
  return { requestId, previewUid, previewId };
}

// Only successful operations create one private ref, pointing to the merge
// commit itself. No copy of the patch or receipt database is needed.
function proof(candidate: Candidate) {
  const key = sha256(Buffer.from(JSON.stringify(candidate.requestId)));
  const digest = sha256(Buffer.from(JSON.stringify(candidate)));
  return {
    ref: 'refs/one-code/merges/' + key,
    message: 'Merge ' + candidate.source.ref + ' into ' + candidate.target.ref +
      '\n\nOne-Code-Merge-v1: ' + digest + '\n',
  };
}

export function createLocalMergeExecutor(options: LocalMergeOptions) {
  const { repositories, diffs, mergePreviews, access, resolveDirectory, authorizeWrite } = options;
  const reader = createMergePreviewReader(mergePreviews, diffs, access);

  // A retry can arrive after the controllers have already published a new
  // comparison. Authenticate the original immutable input before looking up
  // its receipt. Only a new write requires a *current* Ready selection.
  async function open(request: LocalMergeRequest, signal: AbortSignal) {
    const cmd = command(request);
    signal.throwIfAborted();
    const preview = await reader.getPreview(cmd.previewUid, cmd.previewId);
    if (preview.outcome.kind !== 'Clean') fail('MERGE_CONFLICT');
    const { diffUid, review, comparison } = preview.input;
    const { source, target } = diffSpec((await readyResult(diffs, diffUid, review.resultId)).spec);
    if (!source.ref?.startsWith('refs/heads/') || !target.ref?.startsWith('refs/heads/'))
      fail('BRANCH_REQUIRED');
    if (source.repoId !== target.repoId) fail('UNSUPPORTED');
    if (source.ref === target.ref) fail('INVALID_SPEC');
    const spec = await enabled(repositories, target.repoId);
    for (const side of [comparison.source, comparison.target]) {
      if (side.repoId !== spec.uid || side.repositoryGeneration !== spec.generation)
        fail('REVISION_UNAVAILABLE');
    }
    const git = await LocalGit.open(spec, resolveDirectory, signal);
    const candidate: Candidate = {
      ...cmd, diffUid, comparisonId: review.resultId,
      source: { repoId: spec.uid, ref: source.ref, oid: comparison.source.oid },
      target: { repoId: spec.uid, ref: target.ref, oid: comparison.target.oid },
      tree: preview.outcome.tree,
    };
    const { ref, message } = proof(candidate);
    async function recheck() {
      await reader.getPreview(cmd.previewUid, cmd.previewId);
      await git.recheck(await enabled(repositories, spec.uid), resolveDirectory);
      signal.throwIfAborted();
    }
    async function receipt(): Promise<LocalMergeReceipt | null> {
      const commit = await git.directRef(ref);
      if (!commit) return null;
      const raw = await git.commitText(commit);
      const prefix = 'tree ' + candidate.tree + '\nparent ' + candidate.target.oid +
        '\nparent ' + candidate.source.oid + '\nauthor ';
      if (!raw.startsWith(prefix) || raw.slice(raw.indexOf('\n\n') + 2) !== message)
        fail('IDEMPOTENCY_CONFLICT');
      // A partial ref-store failure or a later history rewrite must not be
      // reported as a confirmed merge solely on the strength of a marker.
      const tip = await git.directRef(candidate.target.ref);
      if (!tip || !await git.isAncestor(commit, tip)) fail('MERGE_UNCONFIRMED');
      await recheck();
      return { ...candidate, commit };
    }
    return { candidate, preview, git, ref, message, receipt, recheck };
  }

  async function execute(request: LocalMergeRequest, signal = new AbortController().signal) {
    const { candidate, preview, git, ref, message, receipt, recheck } = await open(request, signal);
    const { source, target, tree, previewUid, previewId } = candidate;
    const { conflictPreviewId } = options;
    const guard = { repositories, resolveDirectory, conflictPreviewId };
    async function check(phase: MergeAuthorization['phase']) {
      const verified = await reader.verifyForMerge(previewUid, previewId, guard, signal);
      if (verified.tree !== tree || !isDeepStrictEqual(verified.source, source) ||
          !isDeepStrictEqual(verified.target, target)) fail('INPUT_CHANGED');
      const operation = { ...candidate, phase, conflictPreviewId, checks: verified.checks };
      if (typeof authorizeWrite !== 'function' || await authorizeWrite(structuredClone(operation)) !== true)
        fail('FORBIDDEN');
      await recheck();
      await mergePreviews.readyChecks(previewUid, {
        generation: preview.generation, inputVersion: preview.inputVersion, resultId: previewId,
      });
      await diffs.readyChecks(candidate.diffUid, preview.input.review);
      signal.throwIfAborted();
    }
    const previous = await receipt();
    if (previous) return previous;
    try {
      await check('stage');
      await git.checkWorktrees(target.ref);
      if (await git.isAncestor(source.oid, target.oid)) fail('ALREADY_MERGED');
      const commit = await git.withMerge(preview.input.comparison, async (repo, output, conflicted) => {
        if (conflicted) fail('MERGE_CONFLICT');
        if (parseMerge(output, false).tree !== tree) fail('INPUT_CHANGED');
        return repo.commitMerge(tree, target.oid, source.oid, message);
      }, 'stage');
      await check('commit');
      await git.publishMerge(source, target, ref, commit);
      return { ...candidate, commit };
    } catch (error) {
      signal.throwIfAborted();
      const code = errorCode(error);
      if (!['INPUT_CHANGED', 'VERSION_CONFLICT', 'REF_TRANSACTION_FAILED'].includes(code)) throw error;
      // The same request can have won the race between lookup and publication.
      const replay = await receipt();
      if (replay) return replay;
      if (code !== 'REF_TRANSACTION_FAILED') throw error;
      if (await git.directRef(source.ref) !== source.oid ||
          await git.directRef(target.ref) !== target.oid) fail('INPUT_CHANGED');
      fail('MERGE_UNCONFIRMED');
    }
  }

  return {
    execute,
    async getReceipt(request: LocalMergeRequest, signal = new AbortController().signal) {
      return (await open(request, signal)).receipt();
    },
  };
}
