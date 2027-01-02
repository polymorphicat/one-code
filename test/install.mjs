import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const script = (path, body) => writeFileSync(path, '#!/bin/bash\nset -eu\n' + body + '\n', { mode: 0o755 })
const defaults = ['go', 'java', 'kotlin']
const all = readdirSync('extensions', { withFileTypes: true })
  .filter(entry => entry.isDirectory()).map(entry => entry.name).sort()
const vsix = language => 'one-code-' + language + '.vsix'

test('source packaging validates selections before the gitlink or build', () => {
  const list = (...args) => execFileSync('./install.sh', ['--list-languages', ...args],
    { encoding: 'utf8' }).trim().split(' ')
  const navigation = JSON.parse(readFileSync('vscode-client/package.json')).contributes.configuration.properties['one-lsp.navigationLanguages']
  assert.deepEqual(list(), navigation.default)
  assert.deepEqual(list('--all'), navigation.items.enum)
  assert.deepEqual(list('r', 'ruby', 'swift', 'r'), ['r', 'ruby', 'swift'])
  assert.deepEqual(list('--all').sort(), all)
  assert.deepEqual(list('c', 'cpp', 'csharp', 'cpp'), ['c', 'cpp', 'csharp'])
  for (const args of [['--all', 'go'], ['java', '--server-only'], ['c cpp'], ['../c'], ['*'], ['']]) {
    const run = spawnSync('./install.sh', args, { encoding: 'utf8', env: { ...process.env, LC_ALL: '', LC_MESSAGES: 'zh_CN' } })
    assert.equal(run.status, 1, args.join(' '))
    assert.match(run.stderr, /不支持的语言/)
  }
  for (const [cmd, ...args] of [
    ['./scripts/package-vsix.sh', '--out-dir', '.'],
    ['./scripts/package-languages.sh', '.'],
  ]) {
    const run = spawnSync(cmd, [...args, 'go', 'invalid'], { encoding: 'utf8' })
    assert.equal(run.status, 1)
    assert.match(run.stderr, /invalid/)
  }
})

test('localized installer help leaves machine-readable language IDs unchanged', () => {
  const translations = { en: 'One universal VSIX', zh_CN: '默认安装', es_MX: 'Un VSIX universal', 'pt-BR': 'Um VSIX universal', ja: '27 言語', de_AT: 'Ein universelles', xx: 'One universal VSIX' }
  for (const [tag, expected] of Object.entries(translations)) {
    const options = { encoding: 'utf8', env: { ...process.env, LC_ALL: '', LC_MESSAGES: tag } }
    assert.ok(execFileSync('./install.sh', ['--help'], options).includes(expected), tag)
    assert.equal(execFileSync('./install.sh', ['--list-languages'], options).trim(), execFileSync('./install.sh', ['--list-languages', '--all'], { encoding: 'utf8' }).trim())
  }
})

test('install follows the gitlink without overwriting local work', t => {
  const dir = mkdtempSync(join(tmpdir(), 'one code 安装 '))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const remote = join(dir, 'server')
  const app = join(dir, 'app')
  const server = join(app, 'vendor/one-lsp')
  const env = {
    ...process.env, HOME: dir, GIT_CONFIG_NOSYSTEM: '1', GIT_ALLOW_PROTOCOL: 'file',
    GIT_AUTHOR_NAME: 'Test', GIT_COMMITTER_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.org', GIT_COMMITTER_EMAIL: 'test@example.org',
  }
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim()
  const install = (...options) => spawnSync('./install.sh', options, { cwd: app, env, encoding: 'utf8' })
  for (const cwd of [app, remote]) {
    mkdirSync(join(cwd, 'scripts'), { recursive: true })
    git(cwd, 'init', '-q', '-b', 'dev')
  }
  // Exercise the real installer and git submodule commands. Stub only the builds and editor.
  script(join(app, 'scripts/package-extension.sh'), 'cd "$(dirname "$0")/.."\nmkdir -p extension\ngit -C vendor/one-lsp rev-parse HEAD > extension/one-lsp.commit\nzip -q "$1" extension/one-lsp.commit')
  script(join(remote, 'install.sh'), 'test "$1" = --server-only && echo server-updated')
  script(join(app, 'scripts/install-vsix.sh'), 'echo installed; for file in "$@"; do basename "$file"; done')
  writeFileSync(join(app, '.gitignore'), '/extension/\n')
  git(remote, 'add', '.')
  git(remote, 'commit', '-qm', 'first')
  const first = git(remote, 'rev-parse', 'HEAD')
  git(remote, 'commit', '-q', '--allow-empty', '-m', 'pinned')
  const pin = git(remote, 'rev-parse', 'HEAD')
  git(remote, 'commit', '-q', '--allow-empty', '-m', 'future')
  copyFileSync('install.sh', join(app, 'install.sh'))
  copyFileSync('scripts/package-vsix.sh', join(app, 'scripts/package-vsix.sh'))
  script(join(app, 'scripts/package-languages.sh'),
    'dir="$1"; shift; for id in "$@"; do touch "$dir/one-code-$id.vsix"; done')
  writeFileSync(join(app, '.gitmodules'), '[submodule "vendor/one-lsp"]\n path = vendor/one-lsp\n url = ' + remote + '\n')
  git(app, 'add', '.')
  git(app, 'update-index', '--add', '--cacheinfo', '160000,' + pin + ',vendor/one-lsp')
  git(app, 'commit', '-qm', 'pin')
  const succeeds = (...options) => {
    const run = install(...options)
    assert.equal(run.status, 0, run.stderr)
    assert.match(run.stdout, /installed/)
    assert.equal(git(server, 'rev-parse', 'HEAD'), pin)
    return run.stdout.trim().split('installed\n').at(-1).split('\n')
  }
  const core = 'one-code.vsix'
  assert.deepEqual(succeeds(), [core]) // uninitialized
  assert.deepEqual(succeeds('--client-only'), [core])
  assert.notEqual(install('--server-vsix').status, 0)
  assert.notEqual(install('--with-server').status, 0)
  assert.deepEqual(succeeds('go'), [core])
  assert.deepEqual(succeeds('scala', 'typescript', 'scala'), [core])
  assert.deepEqual(succeeds('--all'), [core])
  git(server, 'checkout', '-q', '--detach', first)
  succeeds() // old but clean
  git(server, 'checkout', '-q', '--detach', first)
  const update = install('--server-only')
  assert.equal(update.status, 0, update.stderr)
  assert.match(update.stdout, /server-updated/)
  assert.doesNotMatch(update.stdout, /installed/)
  assert.equal(git(server, 'rev-parse', 'HEAD'), pin)
  git(server, 'checkout', '-q', '--detach', first)
  git(server, 'config', 'status.showUntrackedFiles', 'no')
  const change = join(server, 'local.txt')
  writeFileSync(change, 'work')
  for (const staged of [false, true]) {
    if (staged) git(server, 'add', 'local.txt')
    assert.notEqual(install('--server-only').status, 0)
    const run = install()
    assert.notEqual(run.status, 0)
    assert.match(run.stderr, /local.txt/)
    assert.equal(git(server, 'rev-parse', 'HEAD'), first)
    assert.equal(readFileSync(change, 'utf8'), 'work')
  }
  git(server, 'commit', '-qm', 'my detached work')
  const local = git(server, 'rev-parse', 'HEAD')
  assert.notEqual(install().status, 0)
  assert.equal(git(server, 'rev-parse', 'HEAD'), local)
  git(server, 'branch', 'saved')
  succeeds()
  writeFileSync(join(server, '.gitignore'), 'edit')
  assert.notEqual(install().status, 0)
  assert.equal(readFileSync(join(server, '.gitignore'), 'utf8'), 'edit')
})

function standalone(t, kernel, cpu, target) {
  const dir = mkdtempSync(join(tmpdir(), 'one code 安装 '))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  copyFileSync('install.sh', join(dir, 'install.sh'))
  script(join(dir, 'uname'), 'if [ "$1" = -m ]; then echo ' + cpu + '; else echo ' + kernel + '; fi')
  script(join(dir, 'sw_vers'), kernel === 'Darwin' ? 'echo 13.0' : 'echo 10.0')
  script(join(dir, 'install-vsix.sh'), 'echo installed; for arg in "$@"; do echo "$arg"; done')
  const core = 'one-lsp-' + target + '.vsix'
  const archive = (languages, names = [core]) => {
    const sums = [...names, ...languages.map(vsix)].map(name => {
      writeFileSync(join(dir, name), name)
      return createHash('sha256').update(name).digest('hex') + '  ' + name
    })
    writeFileSync(join(dir, 'SHA256SUMS'), sums.join('\n') + '\n')
  }
  const env = { ...process.env, PATH: dir + ':' + process.env.PATH, BASH_COMPAT: '3.2' }
  const install = (...args) => spawnSync('./install.sh', args, { cwd: dir, env, encoding: 'utf8' })
  const installed = (...args) => {
    const run = install(...args)
    assert.equal(run.status, 0, run.stderr)
    return run.stdout.trim().split('installed\n').at(-1).split('\n')
  }
  const packs = languages => languages.map(lang => join(dir, vsix(lang)))
  return { dir, install, installed, archive, packs, corePath: join(dir, core) }
}

test('the standalone Mac installer accepts old archives and preflights missing packs', t => {
  const { dir, install, installed, archive, packs, corePath } = standalone(t, 'Darwin', 'arm64', 'darwin-arm64')
  archive(defaults)
  assert.deepEqual(installed(), [corePath, ...packs(defaults)])
  assert.deepEqual(installed('--server-only'), ['--server-only', corePath])
  const missing = install('go', 'scala')
  assert.equal(missing.status, 1)
  assert.match(missing.stderr, /one-code-scala\.vsix/)
  assert.doesNotMatch(missing.stdout, /installed/)
  script(join(dir, 'sw_vers'), 'echo 12.0')
  assert.match(install('go').stderr, /macOS 13/)
})

test('Linux archives install all languages, selected languages or just the service', t => {
  const { dir, install, installed, archive, packs, corePath } = standalone(t, 'Linux', 'x86_64', 'linux-x64')
  const legacy = 'go java kotlin typescript javascript python c cpp rust csharp php shellscript scala zig lua dart groovy'.split(' ')
  archive(legacy)
  const [first, ...languages] = installed('--all')
  assert.equal(first, corePath)
  assert.deepEqual(languages.sort(), packs(legacy).sort())
  assert.deepEqual(installed('rust', 'scala'), [corePath, ...packs(['rust', 'scala'])])
  assert.deepEqual(installed('--server-only'), ['--server-only', corePath])
  writeFileSync(join(dir, vsix('go')), 'changed')
  const corrupt = install('go')
  assert.notEqual(corrupt.status, 0)
  assert.doesNotMatch(corrupt.stdout, /installed/)
})

test('the same universal archive installs once on every host and cannot extract a server', t => {
  const client = 'one-code.vsix'
  for (const [os,cpu] of [['Linux','x86_64'],['Linux','aarch64'],['Darwin','arm64'],['Darwin','x86_64'],['Windows','x86_64'],['Windows','arm64']]) {
    const { dir, install, installed, archive } = standalone(t, os, cpu, 'unused')
    archive([], [client])
    for (const options of [[], ['--client-only'], ['--all']]) assert.deepEqual(installed(...options), [join(dir,client)])
    for (const flag of ['--server-only','--with-server','--server-vsix']) assert.notEqual(install(flag).status, 0)
    archive([], [client + '.old'])
    assert.match(install().stderr, /Missing checksum/)
  }
})

test('the old client-only archive still installs without a separate server extension', t => {
  const { dir, installed, archive } = standalone(t, 'Linux', 'x86_64', 'linux-x64')
  const client = 'one-lsp-client.vsix'
  archive([], [client])
  assert.deepEqual(installed(), [join(dir,client)])
})
