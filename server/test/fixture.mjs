import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { EventEmitter, on } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

export function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'one-code git-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, 'work tree');
  mkdirSync(root);
  function git(...args) {
    return execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], {
      cwd: root, encoding: 'utf8',
      env: { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' },
    }).trim();
  }
  function commit(path, data, desc) {
    writeFileSync(join(root, path), data);
    git('add', '--', path);
    git('commit', '-qm', desc);
    return git('rev-parse', 'HEAD');
  }
  git('init', '-q', '-b', 'main');
  const base = commit('feature.txt', 'base\n', 'base');
  git('switch', '-qc', 'feature');
  const s1 = commit('feature.txt', 'base\nred\n', 'S1');
  git('switch', '-q', 'main');
  const t1 = commit('target.txt', 'v1\n', 'T1');
  return { root, dir, git, commit, base, s1, t1 };
}

export const spec = {
  source: { repoId: 'R7', ref: 'refs/heads/feature' },
  target: { repoId: 'R7', ref: 'refs/heads/main' },
  mode: 'three-dot', optionsVersion: '1',
};
export const hash = bytes => createHash('sha256').update(bytes).digest('hex');
export const reject = code => { throw Object.assign(Error(code), { code }); };
const clone = structuredClone;

// Contract double for a scoped resource. No production storage
// implementation or test-only grant is exported from this package.
export class Resources {
  state = new Map();
  receipts = new Map();
  published = new Map();
  blocks = new Map();
  actions = [];
  changes = new EventEmitter();
  n = 0;
  allowed = true;
  batch(gap = false) {
    return {
      kind: 'snapshot', gap, cursor: { position: this.n, observer: 'test', storeId: 'test', stream: 'spec' },
      records: [...this.state.values()].filter(x => x.spec).map(x => ({
        key: 'private/' + x.spec.uid, version: x.specVersion, value: clone(x.spec),
      })),
    };
  }
  declare(uid, spec, enabled = true) {
    const old = this.state.get(uid);
    const generation = (old?.specVersion ?? 0) + 1;
    this.state.set(uid, {
      spec: { uid, generation, spec: clone(spec), enabled }, specVersion: generation,
      status: old?.status ?? null, statusVersion: old?.statusVersion ?? 0,
    });
    this.n++;
  }
  check() {
    if (!this.allowed) reject('FORBIDDEN');
  }
  port(holder) {
    const db = this;
    return {
      role: 'controller',
      async lookup(uid) {
        db.check();
        return clone(db.state.get(uid) ?? { spec: null, specVersion: 0, status: null, statusVersion: 0 });
      },
      async list(field) {
        db.check();
        if (field !== 'spec') reject('FORBIDDEN');
        return db.batch();
      },
      async *watch(field, { after, signal }) {
        db.check();
        if (field !== 'spec' || !after) reject('INVALID_CURSOR');
        db.after = after;
        const events = on(db.changes, 'ping', { signal });
        if (after.position !== db.n) yield db.batch(true);
        for await (const [gap] of events) {
          db.check();
          yield db.batch(gap);
        }
      },
      async readyChecks(uid, selection) {
        db.check();
        const row = db.state.get(uid);
        const status = row?.status;
        if (!row?.spec?.enabled || status?.phase !== 'Ready' ||
            row.spec.generation !== selection.generation || status.observedGeneration !== selection.generation ||
            status.inputVersion !== selection.inputVersion || status.resultId !== selection.resultId)
          reject('VERSION_CONFLICT');
        return [{ key: 'private/' + uid, version: row.statusVersion }];
      },
      async getResult(uid, id) {
        db.check();
        return clone(db.published.get(uid + '/' + id) ?? null);
      },
      async putBlock(uid, bytes) {
        db.check();
        if (bytes.length > 8 << 20) reject('INVALID_BLOCK');
        const digest = hash(bytes);
        db.blocks.set(uid + '/' + digest, Buffer.from(bytes));
        return { digest, size: bytes.length };
      },
      async readBlock(uid, id, name, index) {
        db.check();
        const p = db.published.get(uid + '/' + id)?.manifest.parts.find(p => p.name === name);
        return db.blocks.get(uid + '/' + p?.blocks[index]?.digest) ?? reject('MISSING_CONTENT');
      },
      async claim(req) { return db.write(holder, 'claim', req); },
      async renew(req) { return db.write(holder, 'renew', req); },
      async finish(req) { return db.write(holder, 'finish', req); },
    };
  }
  write(holder, op, req) {
    this.check();
    const prior = this.receipts.get(req.requestId);
    if (prior) {
      if (op !== prior.op || !isDeepStrictEqual(req, prior.req)) reject('IDEMPOTENCY_CONFLICT');
      return prior.receipt;
    }
    const { uid } = req;
    const row = this.state.get(uid);
    const old = row.status;
    if (row.specVersion !== req.specVersion || !row.spec.enabled) reject('VERSION_CONFLICT');
    if (op !== 'claim' && (old.holder !== holder || req.fence !== old.fence ||
        req.inputVersion !== old.inputVersion)) reject('LEASE_LOST');
    if (req.statusVersion !== row.statusVersion) reject('VERSION_CONFLICT');
    if (op === 'claim') {
      if (old?.phase === 'Running' && old.expiresAt > Date.now() &&
          old.observedGeneration === row.spec.generation) reject('LEASE_HELD');
      const inputDigest = hash(JSON.stringify(req.input));
      const changed = inputDigest !== old?.inputDigest || old?.observedGeneration !== row.spec.generation;
      if (!changed && old.phase === 'Ready') reject('ALREADY_READY');
      row.input = clone(req.input);
      row.status = {
        uid, observedGeneration: row.spec.generation, inputDigest, fence: (old?.fence ?? 0) + 1,
        inputVersion: (old?.inputVersion ?? 0) + Number(changed), phase: 'Running',
        holder, expiresAt: Date.now() + req.ttlMs,
      };
    } else {
      if (old.expiresAt <= Date.now()) reject('LEASE_EXPIRED');
      if (op === 'renew') old.expiresAt = Date.now() + req.ttlMs;
      else {
        const { holder, expiresAt, ...common } = old;
        if (req.phase === 'Ready') {
          if (!isDeepStrictEqual(row.input, req.verifiedInput)) reject('INPUT_CHANGED');
          const { manifest } = req;
          for (const p of manifest.parts) {
            const bytes = Buffer.concat(p.blocks.map(b => this.blocks.get(uid + '/' + b.digest) ?? reject('MISSING_CONTENT')));
            if (bytes.length !== p.size || hash(bytes) !== p.digest) reject('CORRUPT_CONTENT');
          }
          row.status = { ...common, phase: 'Ready', resultId: manifest.id };
          this.published.set(uid + '/' + manifest.id, clone({ input: row.input,
            spec: row.spec, status: row.status, manifest }));
        } else row.status = { ...common, phase: req.phase, reason: req.reason };
      }
    }
    const result = { status: clone(row.status), statusVersion: ++row.statusVersion };
    const receipt = { result, requestId: req.requestId };
    this.actions.push({ op, holder, ...result });
    this.receipts.set(req.requestId, { op, req: clone(req), receipt });
    return receipt;
  }
}

export function host(t) {
  const repo = fixture(t);
  const repositories = new Resources(), diffs = new Resources();
  const options = (holder = 'one') => ({
    repositories: repositories.port(holder), diffs: diffs.port(holder),
    resolveDirectory: async (uid, grant) => uid === 'R7' && grant === 'local' ? repo.root : null,
  });
  const declare = () => repositories.declare('R7', { directoryRef: 'local' });
  diffs.declare('D1', spec);
  const status = () => diffs.state.get('D1').status;
  return { ...repo, declare, options, repositories, diffs, status };
}
