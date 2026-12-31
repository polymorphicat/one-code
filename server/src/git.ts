import { execFile, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { createHash } from 'node:crypto';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';
import { blockLimit, diffSpec, fail, isOid, materialLimit, repositorySpec } from './model.js';
import type { Change, ComparisonInput, DirectoryGrant, Entry, GitRef, Revision } from './model.js';
import type { Reader, Spec } from './resource-port.js';

const run = promisify(execFile);
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
function decode(data: Buffer) {
  try { return utf8.decode(data); } catch { return fail('UNSUPPORTED_PATH_ENCODING'); }
}

// Only plumbing commands on an already authorized repository. No checkout,
// lazy fetch, external diff drivers, text conversion, shell or project hooks.
export class LocalGit {
  private constructor(
    readonly spec: Spec, private readonly directory: string, private readonly signal: AbortSignal,
    private readonly alternate?: string, private readonly objectDirectory?: string,
  ) {}

  private static async grantedRoot(spec: Spec, grant: DirectoryGrant) {
    const path = await grant(spec.uid, repositorySpec(spec).directoryRef);
    if (!path || !isAbsolute(path)) fail('FORBIDDEN');
    return realpath(path).catch(() => fail('REPOSITORY_UNAVAILABLE'));
  }

  async recheck(spec: Spec, grant: DirectoryGrant) {
    if (spec.uid !== this.spec.uid || spec.generation !== this.spec.generation)
      fail('REVISION_UNAVAILABLE');
    if (await LocalGit.grantedRoot(spec, grant) !== this.directory) fail('FORBIDDEN');
  }

  static async open(spec: Spec, grant: DirectoryGrant, signal: AbortSignal) {
    const directory = await LocalGit.grantedRoot(spec, grant);
    const repo = new LocalGit(spec, directory, signal);
    const bare = (await repo.line('rev-parse', '--is-bare-repository')) === 'true';
    const root = await repo.line('rev-parse', bare ? '--absolute-git-dir' : '--show-toplevel');
    if (directory !== root) fail('REPOSITORY_UNAVAILABLE');
    return repo;
  }

  withSignal(signal: AbortSignal) {
    return new LocalGit(this.spec, this.directory, signal, this.alternate, this.objectDirectory);
  }

  private async git(args: string[], stdin?: string) {
    return (await this.invoke(args, stdin)).stdout;
  }

  private command(args: string[]) {
    return [
      '--no-replace-objects', '--no-optional-locks', '--literal-pathspecs',
      '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false',
      '-c', 'diff.submodule=short', '-c', 'diff.orderFile=/dev/null',
      ...args,
    ];
  }

  private environment() {
    return {
      PATH: process.env.PATH, LC_ALL: 'C', GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0',
      GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '', GIT_ATTR_NOSYSTEM: '1',
      ...(this.alternate ? { GIT_ALTERNATE_OBJECT_DIRECTORIES: this.alternate } : {}),
      ...(this.objectDirectory ? { GIT_OBJECT_DIRECTORY: this.objectDirectory } : {}),
    };
  }

  private async invoke(args: string[], stdin?: string, acceptOne = false) {
    this.signal.throwIfAborted();
    const child = run('git', this.command(args), {
      cwd: this.directory, timeout: 30_000, maxBuffer: materialLimit + blockLimit,
      encoding: 'buffer', signal: this.signal,
      env: this.environment(),
    });
    child.child.stdin?.on('error', () => {}).end(stdin);
    try {
      return { code: 0, stdout: (await child).stdout };
    } catch (error) {
      this.signal.throwIfAborted();
      const result = error as { code?: unknown; stdout?: unknown };
      if (acceptOne && result.code === 1 && Buffer.isBuffer(result.stdout))
        return { code: 1, stdout: result.stdout };
      if ((error as NodeJS.ErrnoException).code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER')
        fail('MATERIAL_TOO_LARGE');
      // Do not forward stderr, argv, local paths or config to consumers.
      return fail('GIT_UNAVAILABLE');
    }
  }
  private async line(...args: string[]) {
    return decode(await this.git(args)).replace(/\n$/, '');
  }

  async refs() {
    const lines = await this.line('for-each-ref', '--format=%(refname)%00%(objectname)', 'refs/heads', 'refs/tags');
    return !lines ? [] : lines.split('\n').map(line => {
      const [ref, oid] = line.split('\0');
      if (!ref || !isOid(oid)) fail('INVALID_REF');
      return { ref, oid };
    });
  }

  async revision(selection: GitRef): Promise<Revision> {
    if (selection.repoId !== this.spec.uid || 'version' in selection) fail('INVALID_SPEC');
    const { ref, oid } = selection;
    if (ref !== undefined) {
      if (typeof ref !== 'string' || !/^refs\/(heads|tags)\/.+/.test(ref)) fail('INVALID_REF');
      await this.git(['check-ref-format', ref]);
    }
    // An explicit OID always selects that commit, even if the named ref moved.
    if (oid !== undefined && !isOid(oid)) fail('INVALID_REVISION');
    if (!ref && !oid) fail('INVALID_SPEC');
    const commit = await this.line('rev-parse', '--verify', '--end-of-options', (oid ?? ref) + '^{commit}');
    if (!isOid(commit) || (oid && oid !== commit)) fail('REVISION_UNAVAILABLE');
    const tree = await this.line('rev-parse', '--verify', commit + '^{tree}');
    if (!isOid(tree)) fail('REVISION_UNAVAILABLE');
    return { repoId: this.spec.uid, repositoryGeneration: this.spec.generation, oid: commit, tree };
  }

  // Only allow the second authorized object store after resolving its own ref
  // there. This also works for a local fork without importing anything.
  async withTarget(target: LocalGit) {
    if (target.directory === this.directory) return this;
    return new LocalGit(this.spec, this.directory, this.signal, await target.objects());
  }

  private async objects() {
    const objects = await this.line('rev-parse', '--path-format=absolute', '--git-path', 'objects');
    if (!isAbsolute(objects) || objects.includes(delimiter)) fail('UNSUPPORTED_OBJECT_STORE');
    return objects;
  }

  async isAncestor(ancestor: string, tip: string) {
    if (!isOid(ancestor) || !isOid(tip)) fail('INVALID_REVISION');
    const result = await this.invoke(['merge-base', '--is-ancestor', ancestor, tip], undefined, true);
    return result.code === 0;
  }

  async directRef(ref: string) {
    await this.git(['check-ref-format', ref]);
    const lines = await this.line('for-each-ref', '--format=%(refname)%00%(objectname)%00%(symref)', ref);
    for (const line of lines.split('\n')) {
      const [name, oid, symref] = line.split('\0');
      if (name !== ref) continue;
      if (symref || !isOid(oid)) fail('UNSUPPORTED');
      return oid;
    }
    return null;
  }

  async checkWorktrees(target: string) {
    const list = await this.line('worktree', 'list', '--porcelain', '-z');
    if (list.split('\0').includes('branch ' + target)) fail('TARGET_CHECKED_OUT');
  }

  async commitMerge(tree: string, target: string, source: string, message: string) {
    if (!this.objectDirectory || ![tree, target, source].every(isOid)) fail('INVALID_MERGE');
    const oid = decode(await this.git(['-c', 'user.name=One Code', '-c', 'user.email=one-code@localhost',
      'commit-tree', tree, '-p', target, '-p', source], message)).trim();
    if (!isOid(oid)) fail('INVALID_MERGE');
    return oid;
  }

  async commitText(oid: string) {
    if (!isOid(oid)) fail('INVALID_REVISION');
    return decode(await this.git(['cat-file', 'commit', oid]));
  }

  // The explicit start/prepare/commit protocol aborts on EOF before commit.
  // Do not interrupt Git after sending commit, even if the client disconnects.
  async publishMerge(source: { ref: string; oid: string }, target: { ref: string; oid: string },
    receipt: string, commit: string) {
    this.signal.throwIfAborted();
    const child = spawn('git', this.command(['-c', 'user.name=One Code', '-c', 'user.email=one-code@localhost',
      '-c', 'core.filesRefLockTimeout=3000', 'update-ref', '--no-deref', '--stdin', '-z',
      '-m', 'One Code merge']), {
      cwd: this.directory, env: this.environment(), timeout: 30000, stdio: ['pipe', 'pipe', 'ignore'],
    });
    const closed = new Promise<boolean>(resolve => {
      child.once('error', () => resolve(false));
      child.once('close', code => resolve(code === 0));
    });
    child.stdin.on('error', () => {}); // An early exit is checked via stdout and close.
    const replies = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    const expect = async (reply: string) => {
      if ((await replies.next()).value !== reply) fail('REF_TRANSACTION_FAILED');
    };
    try {
      child.stdin.write(['start', 'verify ' + source.ref, source.oid,
        'update ' + target.ref, commit, target.oid, 'create ' + receipt, commit,
        'prepare', ''].join('\0'));
      await expect('start: ok');
      await expect('prepare: ok');
      // The two refs are locked. Also reject a symbolic alias with the same
      // peeled OID, and never leave a checked-out worktree behind its HEAD.
      if (await this.directRef(source.ref) !== source.oid ||
          await this.directRef(target.ref) !== target.oid) fail('INPUT_CHANGED');
      await this.checkWorktrees(target.ref);
      this.signal.throwIfAborted();
      child.stdin.end('commit\0');
      await expect('commit: ok');
      if (!await closed) fail('REF_TRANSACTION_FAILED');
    } finally {
      if (!child.stdin.writableEnded) child.stdin.end();
      await closed;
    }
  }

  // Keep local drivers, hooks and the user's index out of both calculations.
  // Only the explicitly authorized executor stages objects for publication.
  async withMerge<T>(input: ComparisonInput,
    use: (repo: LocalGit, output: Buffer, conflicted: boolean) => Promise<T>,
    mode: 'preview' | 'stage' = 'preview'): Promise<T> {
    const { base, target, source } = input;
    if (![base, target, source].every(r => isOid(r.oid))) fail('INVALID_REVISION');
    const format = source.oid.length === 40 ? 'sha1' : 'sha256';
    if (mode === 'stage' && (this.alternate || source.repoId !== this.spec.uid ||
        target.repoId !== this.spec.uid)) fail('UNSUPPORTED');
    const objects = await this.objects();
    const alternates = [objects, this.alternate].filter(Boolean).join(delimiter);
    const dir = await mkdtemp(join(tmpdir(), 'one-code-merge-'));
    try {
      const empty = new LocalGit(this.spec, dir, this.signal);
      await empty.git(['init', '-q', '--bare', '--template=', '--object-format=' + format]);
      const repo = mode === 'stage'
        ? new LocalGit(this.spec, dir, this.signal, undefined, objects)
        : new LocalGit(this.spec, dir, this.signal, alternates);
      // Only exit 1 denotes a conflict. The NUL-delimited records are parsed
      // separately from human diagnostics. Ours is E, theirs is F.
      const result = await repo.invoke(['merge-tree', '--write-tree', '--messages', '-z',
        '--merge-base=' + base.oid, target.oid, source.oid], undefined, true);
      return await use(repo, result.stdout, result.code === 1);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  async mergeBase(source: Revision, target: Revision) {
    const oid = await this.line('merge-base', '--all', source.oid, target.oid);
    if (!isOid(oid)) fail('AMBIGUOUS_BASE');
    return this.revision({ repoId: source.repoId, oid });
  }

  async tree(tree: string): Promise<Entry[]> {
    if (!isOid(tree)) fail('INVALID_REVISION');
    const rows = decode(await this.git(['ls-tree', '--full-tree', '-rlz', tree])).split('\0');
    rows.pop();
    return rows.map(row => {
      const match = /^([0-7]+) (?:blob|commit) ([a-f0-9]+) +(\d+|-)\t(.+)$/s.exec(row);
      if (!match || !isOid(match[2])) fail('INVALID_TREE');
      return {
        mode: match[1]!, oid: match[2], path: match[4]!,
        size: match[3] === '-' ? 0 : Number(match[3]),
      };
    });
  }

  async *blobs(entries: Entry[]): AsyncGenerator<Buffer> {
    for (let i = 0; i < entries.length;) {
      const start = i;
      let bytes = 0;
      while (i < entries.length && i - start < 2048 && bytes < blockLimit) {
        bytes += entries[i++]!.size;
      }
      const batch = entries.slice(start, i);
      const ids = batch.filter(e => e.mode !== '160000').map(e => e.oid);
      const data = ids.length ? await this.git(['cat-file', '--batch'], ids.join('\n') + '\n') : Buffer.alloc(0);
      let pos = 0;
      for (const e of batch) {
        if (e.mode === '160000') { yield Buffer.alloc(0); continue; }
        const end = data.indexOf(10, pos);
        if (end < 0 || data.toString('ascii', pos, end) !== e.oid + ' blob ' + e.size)
          fail('MISSING_CONTENT');
        pos = end + 1;
        const file = data.subarray(pos, pos + e.size);
        pos += e.size;
        if (data[pos++] !== 10) fail('MISSING_CONTENT');
        const oid = createHash(e.oid.length === 40 ? 'sha1' : 'sha256')
          .update('blob ' + file.length + '\0').update(file).digest('hex');
        if (oid !== e.oid) fail('CORRUPT_CONTENT');
        yield file;
      }
      if (pos !== data.length) fail('CORRUPT_CONTENT');
    }
  }

  async diff(base: Pick<Revision, 'tree'>, source: Pick<Revision, 'tree'>) {
    const output = await this.git(['diff', '--no-ext-diff', '--no-textconv', '--no-color',
      '--find-renames', '--abbrev=7', '--raw', '-z', '--patch', base.tree, source.tree, '--']);
    const changes: Change[] = [];
    if (!output.length) return { changes, patch: output };
    const cut = output.indexOf('\0\0');
    if (cut < 0) fail('INVALID_PATCH');
    const fields = decode(output.subarray(0, cut)).split('\0');
    for (let i = 0; i < fields.length;) {
      const status = fields[i++]!.split(' ').at(-1)!;
      const first = fields[i++];
      const rename = /^[RC]/.test(status);
      const path = rename ? fields[i++] : first;
      if (!first || !path || !status) fail('INVALID_PATCH');
      changes.push(rename ? { status, oldPath: first, path } : { status, path });
    }
    return { changes, patch: output.subarray(cut + 2) };
  }
}

export async function resolveComparison(repositories: Reader, resolveDirectory: DirectoryGrant,
  spec: Spec, signal: AbortSignal) {
  async function open(uid: string) {
    const { spec, status } = await repositories.lookup(uid);
    if (!spec?.enabled || spec.uid !== uid || status?.phase !== 'Ready' ||
        status.observedGeneration !== spec.generation) fail('REPOSITORY_UNAVAILABLE');
    return LocalGit.open(spec, resolveDirectory, signal);
  }

  const request = diffSpec(spec);
  const src = await open(request.source.repoId);
  const tgt = request.target.repoId === request.source.repoId ? src : await open(request.target.repoId);
  const source = await src.revision(request.source);
  const target = await tgt.revision(request.target);
  const git = await src.withTarget(tgt);
  const base = request.mode === 'two-dot' ? target : await git.mergeBase(source, target);
  const input: ComparisonInput = {
    source, target, base, mode: request.mode, optionsVersion: request.optionsVersion,
  };
  return { input, git };
}
