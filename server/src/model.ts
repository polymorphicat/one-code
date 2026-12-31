import { createHash } from 'node:crypto';
import type { Json, Reader, Spec } from './resource-port.js';

export type RepositorySpec = { directoryRef: string };
export type GitRef = { repoId: string; ref?: string; oid?: string };
type Sides = { source: GitRef; target: GitRef } |
  { repository: string; source: string; target: string };
export type DiffSpec = Sides & {
  mode: 'three-dot' | 'two-dot';
  optionsVersion?: '1';
  retention?: string;
};
export type Revision = { repoId: string; repositoryGeneration: number; oid: string; tree: string };
export type ComparisonInput = {
  source: Revision;
  target: Revision;
  base: Revision;
  mode: DiffSpec['mode'];
  optionsVersion: '1';
};
export type Side = 'source' | 'target' | 'base';
export type Entry = { path: string; mode: string; oid: string; size: number };
export type FileEntry = Entry & { offset: number; digest: string };
export type Change = { status: string; path: string; oldPath?: string };
export type ComparisonMetadata = {
  format: 'git-v1';
  input: ComparisonInput;
};

// The host resolves an opaque grant for this UID, never a path from a request.
// A directoryRef must continue to identify the same repository for its lifetime.
export type DirectoryGrant = (uid: string, directoryRef: string) => Promise<string | null>;

export class CodeError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}
export function fail(code: string): never {
  throw new CodeError(code);
}
export function errorCode(error: unknown): string {
  if (error instanceof CodeError) return error.code;
  const e = error as { code?: unknown; message?: unknown } | undefined;
  const code = e?.code ?? e?.message;
  return typeof code === 'string' && /^[A-Z][A-Z_0-9]{1,63}$/.test(code) ? code : 'UNAVAILABLE';
}

export const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
export const blockLimit = 8 * 1024 * 1024;
export const materialLimit = 64 * 1024 * 1024;
export const isOid = (s: unknown): s is string =>
  typeof s === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(s);
export function object(value: Json | undefined): value is { [k: string]: Json } {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
export function repositorySpec(s: Spec): RepositorySpec {
  const v = s.spec;
  if (!object(v) || typeof v.directoryRef !== 'string' || !v.directoryRef) fail('INVALID_SPEC');
  return { directoryRef: v.directoryRef };
}
function side(v: Json | undefined): GitRef {
  // A legacy fixed selection must be mapped by the host, never downgraded
  // to a moving ref if it reaches this boundary unconverted.
  if (!object(v) || 'version' in v || typeof v.repoId !== 'string' || !v.repoId) fail('INVALID_SPEC');
  const { ref, oid, repoId } = v;
  if (oid !== undefined && !isOid(oid)) fail('INVALID_SPEC');
  if (ref !== undefined && (typeof ref !== 'string' || !/^refs\/(heads|tags)\/.+/.test(ref)))
    fail('INVALID_SPEC');
  if (ref === undefined && oid === undefined) fail('INVALID_SPEC');
  return { repoId, ref, oid };
}
export function diffSpec(s: Spec) {
  const v = s.spec;
  if (!object(v) || (v.mode !== 'three-dot' && v.mode !== 'two-dot') ||
      (v.optionsVersion !== undefined && v.optionsVersion !== '1'))
    fail('INVALID_SPEC');
  if (v.retention !== undefined && typeof v.retention !== 'string') fail('INVALID_SPEC');
  const select = (value: Json | undefined) => {
    if (v.repository === undefined) return side(value);
    if (typeof value !== 'string' || typeof v.repository !== 'string') fail('INVALID_SPEC');
    return side({ repoId: v.repository, ref: value });
  };
  return {
    source: select(v.source), target: select(v.target),
    mode: v.mode, optionsVersion: '1', retention: v.retention,
  } as const;
}

export async function enabled(port: Reader, uid: string): Promise<Spec> {
  const { spec } = await port.lookup(uid);
  if (!spec || !spec.enabled || spec.uid !== uid) fail('REPOSITORY_UNAVAILABLE');
  return spec;
}
