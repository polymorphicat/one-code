// Test the packaged client against either a local release ZIP or GitHub Releases.
// Run in an isolated profile with no editor and no existing default installation.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const { join, resolve } = require('node:path');
const { createRequire } = require('node:module');
const { test } = require('node:test');

test('portable client installs a pinned release, shares the service and reuses it offline',
  {timeout: 240000}, async t => {
    const home = fs.mkdtempSync(join(process.platform === 'win32' ? require('node:os').tmpdir() : '/tmp', 'one-release-'));
    process.env.LOCALAPPDATA = process.env.HOME = home;
    process.env.ONE_LSP_INDEX_CACHE = join(home, 'index');
    process.env.ONE_LSP_CACHE = join(home, 'cache');
    const use = createRequire(resolve(process.argv[2], 'extension', 'extension.js'));
    const { installServer } = use('./download');
    const { findServer, workspaceTransport } = use('./shared');
    const { binary, serviceDirectory, notices } = use('./runtime');
    const { management, inspectServer } = use('./management');
    const { setTimeout: delay } = require('node:timers/promises');
    const { version } = use('./server-release.json');
    const target = join(serviceDirectory(), binary);
    const run = (...args) => execFileSync(target, args, {encoding:'utf8',timeout:25000}).trim();
    const streams = [];
    t.after(() => {
      for (const s of streams) s.reader.destroy();
      if (fs.existsSync(target)) run('service', 'stop');
      fs.rmSync(home, {recursive:true, force:true, maxRetries:8});
    });
    const workspace = { isTrusted:true, getConfiguration: () => ({ inspect:() => undefined }) };
    const local = process.argv[3];
    assert.equal(use('./server-release.json').bundle, undefined, 'use a portable build to test network installation');
    assert.equal(await installServer(workspace, AbortSignal.timeout(180000), {
      fetchStream: local ? () => fs.createReadStream(local) : undefined,
    }), target);
    assert.equal(run('--version'),version);
    assert.match(fs.readFileSync(join(serviceDirectory(), notices),'utf8'), /Go standard library/);
    assert.equal(JSON.parse(run('service','status')).running,false);
    assert.equal(await findServer({workspace, extensions:{getExtension:assert.fail}}),target);
    assert.equal(await installServer(workspace, undefined, {fetchStream:assert.fail}),target);
    const connect = () => workspaceTransport(target, new AbortController().signal, use('./i18n').translator('en'))();
    streams.push(...await Promise.all([connect(),connect()]));
    assert.equal((await inspectServer(target)).workspaceSessions,2);

    // Exercise the shipped command with real control and file operations. The
    // OS registration is simulated to keep this test out of the user's account.
    const actions = {};
    const files = [];
    const api = {
      workspace,
      commands: { registerCommand: (id, handler) => { actions[id] = handler; } },
      window: {
        showWarningMessage: async (_, opts, action) => { assert(opts.modal); return action; },
        showInformationMessage() {}, showErrorMessage: assert.fail,
      },
    };
    const service = {name:'test', unregister: async () => files.push(target)};
    const session = {detach: async () => {}, wake: async () => {}};
    management(api, use('./i18n').translator('en'), assert.fail, session, {service});
    const uninstall = actions['one-lsp.uninstallServer'];
    await uninstall();
    assert.equal(files.length,0);
    assert.equal((await inspectServer(target)).workspaceSessions,2);
    for (const stream of streams) stream.reader.destroy();
    for (let i = 0; i < 60 && (await inspectServer(target)).workspaceSessions; i++) await delay(50);
    const cache = join(serviceDirectory(),'preserved');
    fs.writeFileSync(cache,'cache');
    await uninstall();
    assert.deepEqual(files,[target]);
    assert(!fs.existsSync(target));
    assert(!fs.existsSync(join(serviceDirectory(),notices)));
    assert.equal(fs.readFileSync(cache,'utf8'),'cache');
  });
