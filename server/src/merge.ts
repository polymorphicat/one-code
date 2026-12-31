import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { LocalGit, resolveComparison } from './git.js';
import { metadata, readyResult, treeSize, upload, uploadTree } from './materials.js';
import { fail, isOid, materialLimit, object } from './model.js';
import type { ComparisonInput, DirectoryGrant, Entry, Side } from './model.js';
import type { Controller, Manifest, Part, Reader, Selection, Spec } from './resource-port.js';

export type MergePreviewSpec = { diffUid: string };
export type MergeInput = {
  diffUid: string;
  review: Selection;
  comparison: ComparisonInput;
  strategy: 'ort-v1';
};
export type ConflictEntry = { side: Side; path: string; oid: string; mode: string };
export type MergeConflict = { type: string; paths: string[]; entries: ConflictEntry[] };
export type MergeOutcome = { kind: 'Clean'; tree: string } |
  { kind: 'Conflict'; conflicts: MergeConflict[] };

function previewSpec(spec: Spec): MergePreviewSpec {
  if (!object(spec.spec) || typeof spec.spec.diffUid !== 'string' || !spec.spec.diffUid)
    fail('INVALID_SPEC');
  return { diffUid: spec.spec.diffUid };
}

// The status belongs to the preview, not to the review. Never recompute B/F
// from mutable refs and attach it to an unrelated historical comparison.
export async function previewPlan(port: Controller, diffs: Reader, repositories: Reader,
  resolveDirectory: DirectoryGrant, spec: Spec, signal: AbortSignal) {
  const { diffUid } = previewSpec(spec);
  const { spec: reviewSpec, status } = await diffs.lookup(diffUid);
  if (!reviewSpec?.enabled || reviewSpec.uid !== diffUid || status?.phase !== 'Ready' ||
      status.observedGeneration !== reviewSpec.generation) fail('REVIEW_UNAVAILABLE');
  const saved = await readyResult(diffs, diffUid, status.resultId);
  if (!isDeepStrictEqual(saved.spec, reviewSpec) || !isDeepStrictEqual(saved.status, status))
    fail('INPUT_CHANGED');
  const { input: comparison } = metadata(saved);
  if (comparison.mode !== 'three-dot') fail('THREE_DOT_REQUIRED');
  const { input: live, git } = await resolveComparison(repositories, resolveDirectory, reviewSpec, signal);
  if (!isDeepStrictEqual(live, comparison)) fail('INPUT_CHANGED');
  const review = { generation: reviewSpec.generation, inputVersion: status.inputVersion, resultId: status.resultId };
  const input: MergeInput = { diffUid, review, comparison, strategy: 'ort-v1' };
  return {
    input,
    prepare: (active: AbortSignal) => publish(port, spec.uid, git.withSignal(active), input, active),
  };
}

// Git's -z format is tree NUL, unmerged stages, empty field, then tuples
// of (path count, paths, stable type, localized prose). Never parse the prose.
export function parseMerge(output: Buffer, conflicted: boolean) {
  let fields: string[];
  try {
    fields = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(output).split('\0');
  } catch { return fail('UNSUPPORTED_PATH_ENCODING'); }
  const tree = fields[0];
  if (!isOid(tree) || fields.pop() !== '') fail('INVALID_MERGE');
  const stages = new Set<string>();
  let i = 1;
  while (fields[i]) {
    const stage = /^([0-7]+) ([a-f0-9]+) [123]\t(.+)$/s.exec(fields[i++]!);
    if (!stage || !isOid(stage[2])) fail('INVALID_MERGE');
    stages.add(stage[3]!);
  }
  if (fields[i++] !== '') fail('INVALID_MERGE');
  const issues: MergeConflict[] = [];
  while (i < fields.length) {
    const count = Number(fields[i++]);
    if (!Number.isSafeInteger(count) || count < 1 || i + count + 2 > fields.length) fail('INVALID_MERGE');
    const paths = fields.slice(i, i + count);
    i += count;
    const type = fields[i++]!;
    i++; // Human-readable diagnostics can include repository data.
    if (!type.startsWith('CONFLICT')) continue;
    const name = /^CONFLICT \((.+)\)$/.exec(type)?.[1] ?? type;
    issues.push({ type: name === 'contents' ? 'content' : name, paths, entries: [] });
    for (const path of paths) stages.delete(path);
  }
  for (const path of stages) issues.push({ type: 'unmerged', paths: [path], entries: [] });
  if (conflicted !== (issues.length > 0)) fail('INVALID_MERGE');
  return { tree, issues };
}

// Stage names may be synthetic after a rename. Only advertise actual paths
// and object IDs in the three authorized, persisted review snapshots.
async function describeConflicts(repo: LocalGit, input: ComparisonInput, issues: MergeConflict[]) {
  const paths = new Set(issues.flatMap(issue => issue.paths));
  const references = new Map<string, ConflictEntry[]>();
  for (const side of ['base', 'target', 'source'] as const) {
    for (const { path, oid, mode } of await repo.tree(input[side].tree)) {
      if (!paths.has(path)) continue;
      const entries = references.get(path) ?? [];
      entries.push({ side, path, oid, mode });
      references.set(path, entries);
    }
  }
  for (const issue of issues) {
    issue.entries = issue.paths.flatMap(path => references.get(path) ?? []);
    if (issue.type === 'content' && !issue.entries.some(e => e.side === 'base'))
      issue.type = 'add/add';
  }
}

async function publish(port: Controller, uid: string, git: LocalGit,
  input: MergeInput, signal: AbortSignal): Promise<Manifest> {
  const { comparison } = input;
  return git.withMerge(comparison, async (repo, output, conflicted) => {
    const { tree, issues } = parseMerge(output, conflicted);
    const target = await repo.diff(comparison.base, comparison.target);
    const contents = new Map([['target.diff', target.patch]]);
    let outcome: MergeOutcome;
    let size = target.patch.length;
    let entries: Entry[] | undefined;
    if (conflicted) {
      await describeConflicts(repo, comparison, issues);
      outcome = { kind: 'Conflict', conflicts: issues };
    } else {
      outcome = { kind: 'Clean', tree };
      entries = await repo.tree(tree);
      size += treeSize(entries);
      if (size > materialLimit) fail('MATERIAL_TOO_LARGE');
      const patch = (await repo.diff(comparison.target, { tree })).patch;
      contents.set('merge.diff', patch);
      size += patch.length;
    }
    // Conflict lists can exceed the metadata transaction limit.
    const result = Buffer.from(JSON.stringify(outcome));
    if (size + result.length > materialLimit) fail('MATERIAL_TOO_LARGE');
    contents.set('outcome', result);
    const parts: Part[] = [];
    for (const [name, bytes] of contents) parts.push(await upload(port, uid, name, [bytes], signal));
    if (entries) parts.push(...await uploadTree(port, uid, repo, 'merged', entries, signal));
    return { id: randomUUID(), metadata: { format: 'merge-v1', input }, parts };
  });
}
