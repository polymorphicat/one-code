// Exercise the shipped modules directly. No editor, user profile or global service.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const { createRequire } = require('node:module');
const { join, resolve } = require('node:path');
const { test } = require('node:test');
const { pathToFileURL } = require('node:url');

test('one VSIX supports local discovery, offline install, updates and shared Kotlin navigation',
  { timeout: 145000 }, async t => {
    const windows = process.platform === 'win32';
    const home = fs.mkdtempSync(join(windows ? require('node:os').tmpdir() : '/tmp', 'one-vsix-'));
    process.env.LOCALAPPDATA = home;
    process.env.HOME = home;
    process.env.ONE_LSP_INDEX_CACHE = join(home, 'index');
    process.env.ONE_LSP_CACHE = join(home, 'cache');
    const binary = windows ? 'one-lsp.exe' : 'one-lsp';
    const exe = join(home, windows ? 'one-lsp' : '.local/share/one-lsp', binary);
    const run = (...args) => execFileSync(exe, args, { encoding: 'utf8', timeout: 20000 }).trim();
    const status = () => JSON.parse(run('service', 'status'));
    const connections = [];
    t.after(() => {
      for (const { rpc, reader } of connections) { rpc.dispose(); reader.destroy(); }
      try { run('service', 'stop'); } catch {}
      fs.rmSync(home, { recursive: true, force: true, maxRetries: 8 });
    });
    function unpack(vsix, name) {
      if (fs.statSync(vsix).isDirectory()) return join(resolve(vsix), 'extension');
      const dir = join(home, name);
      execFileSync('unzip', ['-q', resolve(vsix), '-d', dir]);
      return join(dir, 'extension');
    }
    const client = unpack(process.argv[2], 'client package');
    const use = createRequire(join(client, 'extension.js'));
    const { findServer, workspaceTransport } = use('./shared');
    const { enabledLanguages } = use('./activation');
    const { installer, installServer } = use('./download');
    const { management } = use('./management');
    const translate = use('./i18n').translator('en');
    const release = use('./server-release.json');
    const commands = {};
    let custom, consent = false;
    const api = {
      env: { language: 'en' }, extensions:{getExtension:assert.fail},
      ProgressLocation:{Notification:1},
      commands: { registerCommand(id, handler) { commands[id]=handler; } },
      window: {
        showErrorMessage: assert.fail,
        showInformationMessage: (_,option) => { assert(!option,'unexpected download prompt'); },
        showWarningMessage: async (_, opts, choice) => {
          assert.equal(opts.modal, true);
          if (consent) return choice;
        },
        withProgress: (_,work) => work({},{onCancellationRequested:()=>({dispose(){}})}),
      },
      workspace: {
        isTrusted: true,
        getConfiguration: () => ({ inspect: key => ({
          globalValue: {serverPath: custom, serverDownload:'never'}[key],
        }) }),
      },
    };
    const install = installer(api, translate, (workspace,signal,options) =>
      installServer(workspace,signal,{...options,fetchStream:assert.fail}));
    const events = [];
    const session = {wake:async()=>{},detach:async()=>{},setRemoved:removed=>events.push(removed)};
    const service = {name:'test',unregister:async()=>events.push('unregistered')};
    management(api,translate,install,session,{service});
    const update = commands['one-lsp.updateServer'];
    const remove = commands['one-lsp.uninstallServer'];
    const languages = enabledLanguages(api.extensions, api.workspace);
    assert.equal(languages.length, 13);
    assert.equal(await findServer(api), undefined);
    assert(!fs.existsSync(exe), 'command registration should not provision an executable');
    api.workspace.isTrusted = false;
    assert.equal(await install(false),undefined);
    assert(!fs.existsSync(exe));
    assert.deepEqual(enabledLanguages(api.extensions, api.workspace), []);
    api.workspace.isTrusted = true;
    custom = join(home, windows ? 'external server.exe' : 'external server');
    fs.copyFileSync(join(client, 'bin', binary), custom);
    fs.chmodSync(custom, 0o755);
    const external = await findServer(api);
    assert.equal(external, custom);
    assert.equal(await install(false), custom);
    const standalone = await workspaceTransport(external, new AbortController().signal, translate)();
    standalone.reader.destroy();
    execFileSync(external, ['service', 'stop'], { timeout: 20000 });
    assert(!fs.existsSync(exe));
    custom = undefined;
    const bad = {...release,bundle:{...release.bundle,sha256:{...release.bundle.sha256,[binary]:'0'.repeat(64)}}};
    await assert.rejects(installServer(api.workspace, undefined, {manifest:bad,fetchStream:assert.fail}),/SHA-256/);
    assert(!fs.existsSync(exe));
    assert.equal(await install(false),exe);
    assert.equal(run('--version'), release.version);
    assert.equal(status().running, false);
    const previous = fs.statSync(exe).ino;
    assert.equal(await findServer(api),exe);
    await commands['one-lsp.installServer']();
    await update();
    assert.equal(fs.statSync(exe).ino, previous);
    consent = true;
    custom = external;
    await update();
    assert.equal(fs.statSync(exe).ino, previous);
    custom = undefined;
    await update();
    assert.notEqual(fs.statSync(exe).ino, previous);
    assert(!status().running, 'updating an idle installation must not start it');
    const oldPID = JSON.parse(run('service','ensure')).pid;
    await update();
    assert(status().running);
    assert.notEqual(status().pid,oldPID);

    // Connect one client via each executable. Both should see the same process.
    const { createMessageConnection, StreamMessageReader, StreamMessageWriter } = use('vscode-jsonrpc/node');
    const root = join(home, 'sample');
    fs.mkdirSync(root);
    const source = join(root, 'A.kt'), target = join(root, 'B.kt');
    const text = 'package demo\nfun caller() = answer()\n';
    fs.writeFileSync(source, text);
    fs.writeFileSync(target, 'package demo\nfun answer() = 42\n');
    const uri = pathToFileURL(source).href;
    async function open(executable) {
      const { reader, writer } = await workspaceTransport(executable, new AbortController().signal, translate)();
      const rpc = createMessageConnection(new StreamMessageReader(reader), new StreamMessageWriter(writer));
      connections.push({ rpc, reader });
      rpc.listen();
      const init = await rpc.sendRequest('initialize', {
        processId: process.pid, rootUri: pathToFileURL(root).href, capabilities: {},
        initializationOptions: { indexMode: 'onDemand', languages },
      });
      await rpc.sendNotification('initialized', {});
      await rpc.sendNotification('textDocument/didOpen', { textDocument: { uri, text, version: 1, languageId: 'kotlin' } });
      const found = await rpc.sendRequest('textDocument/definition',
        { textDocument: { uri }, position: { line: 1, character: 16 } });
      assert.deepEqual(found.map(d => [d.uri, d.range.start.line]), [[pathToFileURL(target).href, 1]]);
      return init.serverInfo.pid;
    }
    const [a, b] = await Promise.all([open(external), open(exe)]);
    assert.equal(a, b);
    assert.equal(status().workspaceSessions, 2);
    assert.equal(status().pid, a);
    await remove();
    assert(fs.existsSync(exe) && !events.includes('unregistered'));
    for (const {rpc,reader} of connections.splice(0)) { rpc.dispose(); reader.destroy(); }
    for (let i=0; i<50 && status().workspaceSessions; i++) await new Promise(resolve => setTimeout(resolve,60));
    await remove();
    assert.deepEqual(events.slice(-2),['unregistered',true]);
    assert(!fs.existsSync(exe));
    assert(fs.existsSync(external));
    assert(fs.existsSync(join(client, 'bin', binary)));
    await commands['one-lsp.installServer']();
    assert(fs.existsSync(exe));
    assert.equal(status().running,false);
  });
