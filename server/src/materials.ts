import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { blockLimit, fail, isOid, materialLimit, object, sha256 } from './model.js';
import type { Change, ComparisonInput, ComparisonMetadata, Entry, FileEntry, Revision, Side } from './model.js';
import type { Controller, Manifest, Part, Published, Reader } from './resource-port.js';
import type { LocalGit } from './git.js';

function check(bytes: Uint8Array, expected: { size: number; digest: string }) {
  if (bytes.byteLength !== expected.size || sha256(bytes) !== expected.digest) fail('CORRUPT_CONTENT');
}

// Parts are independent streams of exact bytes. Keep at most one unfinished
// block while reading Git, including when many small files share a block.
export async function upload(port: Controller, uid: string, name: string,
  chunks: AsyncIterable<Uint8Array> | Uint8Array[], signal: AbortSignal): Promise<Part> {
  const hash = createHash('sha256');
  const blocks: Part['blocks'] = [];
  let size = 0;
  let pending: Uint8Array[] = [];
  let pendingBytes = 0;
  async function flush() {
    signal.throwIfAborted();
    const bytes = Buffer.concat(pending, pendingBytes);
    const ref = await port.putBlock(uid, bytes);
    check(bytes, ref);
    blocks.push(ref);
    pending = [];
    pendingBytes = 0;
  }
  for await (const chunk of chunks) {
    signal.throwIfAborted();
    size += chunk.length;
    if (size > materialLimit) fail('MATERIAL_TOO_LARGE');
    hash.update(chunk);
    for (let offset = 0; offset < chunk.length;) {
      const piece = chunk.subarray(offset, offset + blockLimit - pendingBytes);
      pending.push(piece);
      offset += piece.length;
      pendingBytes += piece.length;
      if (pendingBytes === blockLimit) await flush();
    }
  }
  if (pendingBytes || !blocks.length) await flush();
  return { name, size, blocks, digest: hash.digest('hex') };
}

export function metadata(published: Published): ComparisonMetadata {
  const data = published.manifest.metadata;
  if (!object(data) || data.format !== 'git-v1' || !object(data.input) ||
      !isDeepStrictEqual(data.input, published.input)) fail('CORRUPT_CONTENT');
  for (const revision of [data.input.source, data.input.target, data.input.base]) {
    if (!object(revision) || typeof revision.repoId !== 'string' ||
        !Number.isSafeInteger(revision.repositoryGeneration) ||
        !isOid(revision.oid) || !isOid(revision.tree)) fail('CORRUPT_CONTENT');
  }
  return data as ComparisonMetadata;
}
export function part(manifest: Manifest, name: string): Part {
  const p = manifest.parts.find(x => x.name === name);
  if (!p || !p.blocks.length) fail('MISSING_CONTENT');
  if (p.blocks.length > 128 || !Number.isSafeInteger(p.size) || p.size > materialLimit ||
    p.blocks.some(b => !Number.isSafeInteger(b.size) || b.size < 0 || b.size > blockLimit) ||
    p.blocks.reduce((sum, b) => sum + b.size, 0) !== p.size) fail('CORRUPT_CONTENT');
  return p;
}
export async function read(port: Reader, uid: string, manifest: Manifest, p: Part,
  authorize: () => Promise<void>, file?: FileEntry): Promise<Buffer> {
  const start = file?.offset ?? 0;
  const end = start + (file?.size ?? p.size);
  if (start < 0 || end > p.size || end < start) fail('CORRUPT_CONTENT');
  const pieces: Buffer[] = [];
  let offset = 0;
  for (const [i, item] of p.blocks.entries()) {
    const next = offset + item.size;
    if (!file || (next > start && offset < end)) {
      await authorize();
      const block = await port.readBlock(uid, manifest.id, p.name, i);
      check(block, item);
      pieces.push(Buffer.from(block.subarray(Math.max(start - offset, 0), Math.min(end, next) - offset)));
    }
    offset = next;
  }
  const bytes = pieces.length === 1 ? pieces[0]! : Buffer.concat(pieces);
  check(bytes, file ?? p);
  await authorize();
  return bytes;
}

function decodeList(bytes: Buffer): unknown[] {
  try {
    const items: unknown = JSON.parse(bytes.toString('utf8'));
    if (Array.isArray(items)) return items;
  } catch { /* See error below. */ }
  return fail('CORRUPT_CONTENT');
}

export function treeSize(entries: Entry[]) {
  let offset = 0;
  let bytes = 2 + Math.max(0, entries.length - 1); // JSON brackets and commas
  for (const entry of entries) {
    const file = { ...entry, offset, digest: '0'.repeat(64) };
    bytes += entry.size + Buffer.byteLength(JSON.stringify(file));
    offset += entry.size;
  }
  return bytes;
}

export async function uploadTree(port: Controller, uid: string, git: LocalGit, name: string,
  entries: Entry[], signal: AbortSignal) {
  const files: FileEntry[] = [];
  async function* contents() {
    let offset = 0;
    for await (const bytes of git.blobs(entries)) {
      const entry = entries[files.length]!;
      files.push({ ...entry, offset, digest: sha256(bytes) });
      offset += bytes.length;
      yield bytes;
    }
  }
  const bytes = await upload(port, uid, name, contents(), signal);
  const index = Buffer.from(JSON.stringify(files));
  return [bytes, await upload(port, uid, name + '.index', [index], signal)];
}

// Large file inventories and change lists are materials too. Keeping them
// out of the commit (1 MiB limit) also keeps polling and authorization cheap.
export async function comparison(port: Controller, uid: string, git: LocalGit,
  input: ComparisonInput, previous: Published | null, signal: AbortSignal): Promise<Manifest> {
  const parts: Part[] = [];
  let remaining = materialLimit;
  function reserve(n: number) {
    remaining -= n;
    if (remaining < 0) fail('MATERIAL_TOO_LARGE');
  }
  function reuse(name: string) {
    // Storage re-verifies all retained blocks, their scope, order and
    // whole-part digests in the same transaction as the new Ready.
    const saved = part(previous!.manifest, name);
    reserve(saved.size);
    parts.push(saved);
  }
  const old = previous && metadata(previous).input;
  const sameTree = (side: Side) => old && old[side].repoId === input[side].repoId &&
    old[side].repositoryGeneration === input[side].repositoryGeneration &&
    old[side].tree === input[side].tree;
  // Reject an oversized comparison before writing *any* of its blocks.
  // Each digest is exactly 64 ASCII characters, so compute the encoded
  // directory sizes from ls-tree without first reading all the blobs.
  const pending = new Map<Side, Entry[]>();
  for (const side of ['source', 'target', 'base'] as const) {
    signal.throwIfAborted();
    if (side === 'base' && input.base.tree === input.target.tree) continue;
    if (sameTree(side) && (side !== 'base' || old!.base.tree !== old!.target.tree)) {
      reuse(side);
      reuse(side + '.index');
      continue;
    }
    const entries = await git.tree(input[side].tree);
    reserve(treeSize(entries));
    pending.set(side, entries);
  }

  if (old && old.mode === input.mode && old.optionsVersion === input.optionsVersion &&
      sameTree('source') && sameTree('base')) {
    reuse('diff');
    reuse('changes');
  } else {
    const result = await git.diff(input.base, input.source);
    const changes = Buffer.from(JSON.stringify(result.changes));
    reserve(result.patch.length + changes.length);
    parts.push(await upload(port, uid, 'diff', [result.patch], signal));
    parts.push(await upload(port, uid, 'changes', [changes], signal));
  }

  for (const [side, entries] of pending) {
    parts.push(...await uploadTree(port, uid, git, side, entries, signal));
  }
  if (parts.reduce((n, p) => n + p.blocks.length, 0) > 128) fail('MATERIAL_TOO_LARGE');
  const data: ComparisonMetadata = { format: 'git-v1', input };
  return { id: randomUUID(), metadata: data, parts };
}

export async function readyResult(port: Reader, uid: string, id: string) {
  const published = await port.getResult(uid, id);
  if (!published || published.manifest.id !== id || published.spec.uid !== uid ||
      published.status.uid !== uid || published.status.phase !== 'Ready' ||
      published.status.observedGeneration !== published.spec.generation ||
      published.status.resultId !== id) fail('NOT_FOUND');
  return published;
}

export async function openFiles(port: Reader, uid: string, manifest: Manifest, p: Part,
  authorize: () => Promise<void>) {
  const recheck = async () => {
    // Cached filenames and zero-length files must obey material revocation
    // even when the operation does not read a content block.
    if (!await port.getResult(uid, manifest.id)) fail('NOT_FOUND');
    await authorize();
  };
  const index = await read(port, uid, manifest, part(manifest, p.name + '.index'), authorize);
  const files = new Map<string, FileEntry>();
  let position = 0;
  for (const item of decodeList(index)) {
    const f = item as FileEntry;
    if (!f || typeof f.path !== 'string' || !f.path || files.has(f.path) ||
        f.offset !== position || !Number.isSafeInteger(f.size) || f.size < 0 ||
        !isOid(f.oid) || typeof f.digest !== 'string' || typeof f.mode !== 'string')
      fail('CORRUPT_CONTENT');
    files.set(f.path, f);
    position += f.size;
  }
  if (position !== p.size) fail('CORRUPT_CONTENT');
  return {
    async list() {
      await recheck();
      return Array.from(files.values(), ({ offset, ...entry }) => entry);
    },
    async read(path: string) {
      await recheck();
      const entry = files.get(path);
      if (!entry) fail('NOT_FOUND');
      if (!['100644', '100755'].includes(entry.mode)) fail('UNSUPPORTED_ENTRY');
      return read(port, uid, manifest, p, authorize, entry);
    },
  };
}

export type Access = (uid: string, comparisonId: string, input: ComparisonInput) => Promise<boolean>;

// The caller's Reader and authorization function are scoped by the trusted
// host. No material request falls back to a checkout, live ref or newer result.
export function createReader(port: Reader, access: Access) {
  async function open(uid: string, id: string) {
    const published = await readyResult(port, uid, id);
    const { manifest, status } = published;
    const data = metadata(published);
    const authorize = async () => {
      if (await access(uid, id, structuredClone(data.input)) !== true) fail('FORBIDDEN');
    };
    await authorize();
    return { manifest, data, status, authorize };
  }

  async function openSnapshot(uid: string, id: string, side: Side) {
    if (side !== 'source' && side !== 'target' && side !== 'base') fail('INVALID_SIDE');
    const { data, manifest, authorize } = await open(uid, id);
    const revision: Revision = data.input[side];
    const p = part(manifest, side === 'base' && revision.tree === data.input.target.tree ? 'target' : side);
    const files = await openFiles(port, uid, manifest, p, authorize);
    return { comparisonId: id, side, revision: { ...revision }, ...files };
  }

  return {
    openSnapshot,
    async getComparison(uid: string, id: string) {
      const { data, status } = await open(uid, id);
      return { comparisonId: id, generation: status.observedGeneration,
        inputVersion: status.inputVersion, input: structuredClone(data.input) };
    },
    async listChangedFiles(uid: string, id: string) {
      const { manifest, authorize } = await open(uid, id);
      const items = decodeList(await read(port, uid, manifest, part(manifest, 'changes'), authorize));
      return items.map(item => {
        const change = item as Change;
        if (!change || typeof change.path !== 'string' || typeof change.status !== 'string' ||
            (change.oldPath !== undefined && typeof change.oldPath !== 'string')) fail('CORRUPT_CONTENT');
        return change;
      });
    },
    async getDiff(uid: string, id: string) {
      const { manifest, authorize } = await open(uid, id);
      return read(port, uid, manifest, part(manifest, 'diff'), authorize);
    },
    async readSide(uid: string, id: string, side: Side, path: string) {
      return (await openSnapshot(uid, id, side)).read(path);
    },
  };
}
