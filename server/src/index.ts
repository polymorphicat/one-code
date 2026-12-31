import { LocalGit } from './git.js';
import { enabled, fail, isOid } from './model.js';
import type { DirectoryGrant, GitRef, Revision } from './model.js';
import type { Reader } from './resource-port.js';

export { createControllers, type ControllerOptions } from './controller.js';
export { createReader, type Access } from './materials.js';
export { createMergePreviewReader, type MergePreview, type MergeGuard } from './preview-reader.js';
export { createLocalMergeExecutor, type LocalMergeRequest, type LocalMergeOptions,
  type MergeAuthorization, type LocalMergeReceipt } from './merge-executor.js';
export type { MergePreviewSpec, MergeInput, MergeOutcome, MergeConflict, ConflictEntry } from './merge.js';
export { CodeError } from './model.js';
export type { DirectoryGrant, RepositorySpec, GitRef, DiffSpec, Revision, ComparisonInput, Side, Entry, Change } from './model.js';
export type * from './resource-port.js';

// A trusted host grants access to an entire local repository. Resolve the
// repository again on every request. Never use a directory supplied by a UI.
export function createRepositoryReader(port: Reader, resolveDirectory: DirectoryGrant) {
  async function open(uid: string, signal: AbortSignal) {
    return LocalGit.open(await enabled(port, uid), resolveDirectory, signal);
  }
  async function deliver<T>(git: LocalGit, value: T, signal: AbortSignal) {
    // Recheck scope and the current user's grant after Git returns. A grant
    // may be revoked while the child is producing a large tree or file.
    signal.throwIfAborted();
    const current = await enabled(port, git.spec.uid);
    await git.recheck(current, resolveDirectory);
    signal.throwIfAborted();
    return value;
  }
  async function pinned(revision: Revision, signal: AbortSignal) {
    const git = await open(revision.repoId, signal);
    if (!isOid(revision.oid) || revision.repositoryGeneration !== git.spec.generation)
      fail('REVISION_UNAVAILABLE');
    const verified = await git.revision({ repoId: revision.repoId, oid: revision.oid });
    if (revision.tree !== verified.tree) fail('REVISION_UNAVAILABLE');
    return git;
  }
  return {
    async listRefs(uid: string, signal = new AbortController().signal) {
      const git = await open(uid, signal);
      return deliver(git, await git.refs(), signal);
    },
    async resolveRevision(selection: GitRef, signal = new AbortController().signal) {
      const git = await open(selection.repoId, signal);
      return deliver(git, await git.revision(selection), signal);
    },
    async listTree(revision: Revision, signal = new AbortController().signal) {
      const git = await pinned(revision, signal);
      return deliver(git, await git.tree(revision.tree), signal);
    },
    async getBlob(revision: Revision, path: string, signal = new AbortController().signal) {
      const git = await pinned(revision, signal);
      const file = (await git.tree(revision.tree)).find(item => item.path === path);
      if (!file) fail('NOT_FOUND');
      if (!['100644', '100755'].includes(file.mode)) fail('UNSUPPORTED_ENTRY');
      for await (const bytes of git.blobs([file])) return deliver(git, bytes, signal);
      return fail('MISSING_CONTENT');
    },
  };
}
