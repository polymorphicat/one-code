const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { Readable } = require('node:stream');
const { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync, rmSync, statSync } = require('node:fs');
const { join, dirname } = require('node:path');
const { tmpdir } = require('node:os');
const { execFileSync } = require('node:child_process');
const { installer, installServer, response } = require('../download');
const { serviceDirectory, binary, notices, stageInstallation, publish } = require('../runtime');
const { workspaceEndpoint } = require('../shared');
const { translator } = require('../i18n');

const target = process.platform + '-' + process.arch;
const t = translator('en');

function fixture(ctx) {
  const home = mkdtempSync(join(tmpdir(), 'one-lsp download-'));
  const variable = process.platform === 'win32' ? 'LOCALAPPDATA' : 'HOME';
  const previous = process.env[variable];
  process.env[variable] = home;
  ctx.after(() => {
    if (previous === undefined) delete process.env[variable];
    else process.env[variable] = previous;
    rmSync(home, { recursive: true, force: true });
  });
  const config = {};
  const workspace = { isTrusted: true, getConfiguration: () => ({
    inspect: key => ({globalValue: config[key], workspaceValue: 'automatic'}),
  })};
  const events = [];
  const window = {
    async showInformationMessage(message, choice) { events.push('prompt'); return choice; },
    async withProgress(_, callback) {
      events.push('download');
      return callback({}, { onCancellationRequested: () => ({dispose() {}}) });
    },
    showErrorMessage: assert.fail,
  };
  const vscode = {workspace, window, ProgressLocation: {Notification: 1}};
  return {home, workspace, vscode, config, events, file: join(serviceDirectory(),binary)};
}

test('Windows endpoints use only the local workspace pipe returned by ensure', () => {
  const pipe = '\\\\.\\pipe\\one-lsp-' + 'A'.repeat(26) + '-workspace';
  const endpoint = workspacePipe => workspaceEndpoint(JSON.stringify({ workspacePipe }), 'win32');
  assert.equal(endpoint(pipe), pipe);
  for (const bad of [pipe.replace('workspace','snapshot'),pipe.replace('.', 'remote'), undefined, '/tmp/test.sock']) {
    assert.throws(() => endpoint(bad));
  }
});

test('trust, local installation and user-only policy take precedence over download', async ctx => {
  const {workspace, config, vscode, file, events} = fixture(ctx);
  const install = installer(vscode, t, assert.fail);
  workspace.isTrusted = false;
  assert.equal(await install(true), undefined);
  assert.deepEqual(events, []);
  workspace.isTrusted = true;
  config.serverPath = file + '-missing';
  assert.equal(await install(false), undefined);
  delete config.serverPath;
  config.serverDownload = 'never';
  assert.equal(await install(true), undefined);
  mkdirSync(dirname(file), {recursive: true});
  writeFileSync(file,'existing',{mode:0o755});
  assert.equal(await install(false), file);
  assert.equal(readFileSync(file,'utf8'),'existing');
  assert(!events.includes('download'));
});

test('ask by default, one concurrent install, explicit opt-in for automatic downloads', async ctx => {
  const {workspace, config, vscode, file, events} = fixture(ctx);
  const install = installer(vscode, t, async (w,signal) => {
    assert.equal(w, workspace);
    assert(!signal.aborted);
    return file;
  });
  assert.deepEqual(await Promise.all([install(false), install(false)]), [file,file]);
  assert.deepEqual(events, ['prompt','download']);
  events.length = 0;
  config.serverDownload = 'automatic';
  assert.equal(await install(false), file);
  assert.deepEqual(events, ['download']);
  delete config.serverDownload;
  vscode.window.showInformationMessage = () => undefined;
  assert.equal(await install(false), undefined);
  assert.deepEqual(events, ['download']);
});

test('declined URLs and checksum failures cannot publish or run an executable', async ctx => {
  const {workspace,file} = fixture(ctx);
  for (const url of ['http://github.com/a', 'https://example.org/a', 'https://github.com:8000/a']) {
    await assert.rejects(response(url), /Unexpected/);
  }
  const manifest = {version:'0.1.0', sha256:{[target]: '0'.repeat(64)}};
  await assert.rejects(installServer(workspace, undefined, {manifest, fetchStream: async url => {
    assert.equal(url,'https://github.com/polymorphicat/one-lsp/releases/download/v0.1.0/one-lsp-'+target+'.zip');
    return Readable.from([Buffer.from('corrupt')]);
  }}), /SHA-256/);
  assert(!existsSync(file));
  assert.deepEqual(readdirSync(dirname(file)), []);
});

test('verified archives are self-tested, published once, and reused offline', {skip: process.platform==='win32'}, async ctx => {
  const {home,workspace,file} = fixture(ctx);
  const make = (script,extra=false) => {
    writeFileSync(join(home,binary), '#!/bin/sh\nif [ "$1" = --version ]; then echo 0.1.0; exit 0; fi\n'+script+'\n');
    writeFileSync(join(home,notices),'Notices');
    const files = [binary, notices];
    if (extra) { writeFileSync(join(home,'extra'),'unexpected'); files.push('extra'); }
    const body = execFileSync('zip',['-q','-',...files],{cwd:home});
    const digest = createHash('sha256').update(body).digest('hex');
    return () => installServer(workspace, undefined, {manifest:{version:'0.1.0',sha256:{[target]:digest}}, fetchStream:async () => Readable.from([body])});
  };
  await assert.rejects(make('exit 0',true)(), /archive/);
  await assert.rejects(make('exit 1')());
  assert(!existsSync(file));
  const download = make('[ "$1" = --self-test ]');
  assert.deepEqual(await Promise.all([download(), download()]), [file, file]);
  assert.equal(readFileSync(join(dirname(file),notices),'utf8'),'Notices');
  const installed = statSync(file).ino;
  assert.equal(await installServer(workspace, undefined, {fetchStream:assert.fail}),file);
  assert.equal(statSync(file).ino, installed);
  assert.deepEqual(readdirSync(dirname(file)).sort(), [notices,binary].sort());
});

test('an explicit command supersedes a pending prompt and a late reply cannot start another install', async ctx => {
  const {vscode,file,events} = fixture(ctx);
  let reply;
  vscode.window.showInformationMessage = (_, choice) => choice && new Promise(resolve => { reply = resolve; });
  const install = installer(vscode, t, async () => file);
  const automatic = install(false);
  await install.settle();
  assert.equal(await automatic, undefined);
  assert.deepEqual(events,[]);
  assert.equal(await install(true),file);
  reply(t('download.accept'));
  await new Promise(setImmediate);
  assert.deepEqual(events,['download']);
});

test('a failed Unix server replacement restores the original executable and notices', {skip: process.platform === 'win32'}, async ctx => {
  const {workspace,file} = fixture(ctx);
  const directory = dirname(file);
  mkdirSync(directory, {recursive:true});
  const original = '#!/bin/sh\necho original\n';
  writeFileSync(file, original, {mode:0o755});
  writeFileSync(join(directory,notices),'Original notices');
  const before = statSync(file);
  const attempt = () => stageInstallation(dir => {
    writeFileSync(join(dir,binary), [
      '#!/bin/sh',
      'case "$*" in',
      '  --version) echo 1.2.3 ;;',
      '  --self-test) exit 0 ;;',
      '  "service status") echo \'{"running":false}\' ;;',
      '  "service upgrade") echo "upgrade failed" >&2; exit 1 ;;',
      '  *) exit 2 ;;',
      'esac',
    ].join('\n'));
    writeFileSync(join(dir,notices),'New notices');
    return publish(dir, '1.2.3', workspace, {replace:before, explicit:true});
  });

  await assert.rejects(attempt(), /upgrade failed/);
  assert.equal(statSync(file).ino, before.ino);
  assert.equal(readFileSync(file,'utf8'),original);
  assert.equal(readFileSync(join(directory,notices),'utf8'),'Original notices');

  // An update confirmed in one window must not overwrite another window's newer installation.
  writeFileSync(file, original + '# installed elsewhere\n');
  await assert.rejects(attempt(), /installation changed/);
  assert.equal(readFileSync(file,'utf8'),original + '# installed elsewhere\n');
  assert.deepEqual(readdirSync(directory).sort(), [notices,binary].sort());
});
