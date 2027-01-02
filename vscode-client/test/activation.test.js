const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { matchesGlob } = require('node:path');
const { activateWhenTrusted, enabledLanguages, selectors, watchPatterns } = require('../activation');
const manifest = require('../package.json');

const previews = {
  ruby: ['app.rb'], r: ['model.R', 'model.r'], swift: ['main.swift'], sql: ['schema.sql'],
  powershell: ['build.ps1', 'Tools.psm1'], perl: ['hello.pl', 'Server.pm'], elixir: ['lib.ex', 'mix.exs'],
  haskell: ['Main.hs'], julia: ['app.jl'], clojure: ['main.clj', 'shared.cljc'],
};

function document(languageId, path = '', scheme = 'file') {
  return { languageId, uri: { scheme, path } };
}
function match(items, doc) {
  return Number(items.some(s => s.scheme === doc.uri.scheme &&
    (s.language ? s.language === doc.languageId : matchesGlob(doc.uri.path, s.pattern))));
}
function fixture(trusted, installed, docs) {
  const events = new EventEmitter();
  const listen = name => fn => {
    events.on(name, fn);
    return { dispose: () => events.off(name, fn) };
  };
  const calls = [];
  const context = { subscriptions: [] };
  const vscode = {
    workspace: { isTrusted: trusted, textDocuments: docs,
      getConfiguration: () => ({ inspect: () => undefined }),
      onDidChangeConfiguration: listen('configuration'),
      onDidGrantWorkspaceTrust: listen('trust'), onDidOpenTextDocument: listen('open') },
    extensions: { onDidChange: listen('install'), getExtension: id =>
      installed.has(id.replace('polymorphicat.one-code-', '')) ?
        { isActive: false, packageJSON: { extensionDependencies: ['polymorphicat.one-code'] } } : undefined },
    commands: { registerCommand: (name, fn) => listen(name)(fn), executeCommand: async cmd => calls.push(cmd) },
    window: { showInformationMessage: async (_, action) => action },
    languages: { match },
  };
  const activate = () => activateWhenTrusted(vscode, context, async (_, languages) => { calls.push(languages); });
  return { events, calls, vscode, activate, context };
}

test('core owns commands but does not register any language resources', () => {
  assert.equal(manifest.publisher + '.' + manifest.name, 'polymorphicat.one-code');
  for (const key of ['languages', 'snippets', 'grammars']) assert.equal(manifest.contributes[key], undefined);
  for (const command of manifest.contributes.commands) assert.match(command.enablement, /isWorkspaceTrusted/);
  assert.deepEqual(enabledLanguages({getExtension: () => ({packageJSON:{version:'0.1.0'}})}), []);
  assert.deepEqual(selectors(['go']), [{scheme:'file', language:'go'}]);
  for (const id of ['java', 'kotlin']) {
    const list = selectors([id]);
    assert.deepEqual(list.filter(s => s.scheme === 'one-lsp').map(s => s.language), ['java', 'kotlin']);
    assert.deepEqual(list.filter(s => s.scheme === 'file' && s.language).map(s => s.language), [id]);
  }
  for (const id of ['java','kotlin','scala']) assert(selectors([id]).some(s => s.pattern === '**/{pom.xml,*.gradle}'));
  assert(selectors(['kotlin']).some(s => s.pattern === '**/gradle/libs.versions.toml'));
  assert(selectors(['scala']).some(s => s.pattern === '**/*.{scala,sbt}'));
  assert(selectors(['cpp']).some(s => s.pattern === '**/{CMakeLists.txt,*.cmake}'));
});
test('trust gate runs once, even after opening several languages', async () => {
  const { activate, events, vscode, calls } = fixture(false, new Set(['java','go']), [document('java'), document('go')]);
  await activate();
  assert.deepEqual(events.eventNames(), ['trust']);
  events.emit('open', document('java'));
  assert.deepEqual(calls, []);
  vscode.workspace.isTrusted = true;
  events.emit('trust');
  events.emit('trust');
  events.emit('open', document('go'));
  assert.deepEqual(calls, [['go','java']]);
});
test('TypeScript and TSX require user opt-in and trust, with no additional language pack', async () => {
  const setting = manifest.contributes.configuration.properties['one-lsp.typescriptNavigation'];
  assert.equal(setting.default, false);
  assert.equal(setting.scope, 'machine');
  const { vscode, calls, events, activate } = fixture(true, new Set(), [document('typescriptreact')]);
  const option = { workspaceValue: true };
  vscode.workspace.getConfiguration = () => ({ inspect: key => key === 'typescriptNavigation' ? option : undefined });
  await activate();
  events.emit('open', document('typescript'));
  assert.deepEqual(calls, []);
  option.globalValue = true;
  events.emit('open', document('typescriptreact'));
  events.emit('open', document('typescript'));
  assert.deepEqual(calls, [['typescript']]);
  assert.deepEqual(selectors(calls[0]).filter(item => item.language), [
    { scheme: 'file', language: 'typescript' }, { scheme: 'file', language: 'typescriptreact' },
  ]);
  vscode.workspace.isTrusted = false;
  assert.deepEqual(enabledLanguages(vscode.extensions, vscode.workspace), []);
  for (const id of ['typescript', 'typescriptreact']) assert(manifest.activationEvents.includes('onLanguage:' + id));
});
test('without a matching extension, wait for a supported document or a new install', async () => {
  const installed = new Set();
  const { activate, events, calls } = fixture(true, installed, [document('java')]);
  await activate();
  installed.add('kotlin');
  events.emit('install');
  events.emit('open', document('java'));
  assert.deepEqual(calls, []);
  events.emit('open', document('kotlin'));
  events.emit('open', document('kotlin'));
  assert.deepEqual(calls, [['kotlin']]);
  installed.add('java');
  events.emit('install');
  await Promise.resolve();
  assert.deepEqual(calls, [['kotlin'], 'workbench.action.reloadWindow']);
});

test('only trusted JVM workspaces can use the user source download policy', () => {
  const { sourceDownloadGroups } = require('../activation');
  const settings = {
    autoDownloadSources: { defaultValue: true, workspaceValue: true },
    sourceDownloadGroups: { defaultValue: manifest.contributes.configuration.properties['one-lsp.sourceDownloadGroups'].default,
      workspaceValue: ['local.private'] },
  };
  const workspace = { isTrusted: false, getConfiguration: () => ({ inspect: key => settings[key] }) };
  const groups = () => sourceDownloadGroups(workspace, ['kotlin']);
  assert.deepEqual(groups(), []);
  workspace.isTrusted = true;
  assert.deepEqual(sourceDownloadGroups(workspace, ['go']), []);
  assert(groups().includes('org.jetbrains.kotlin') && groups().includes('org.springframework'));
  assert(!groups().includes('local.private'));
  settings.sourceDownloadGroups.globalValue = ['io.example'];
  assert.deepEqual(groups(), ['io.example']);
  settings.autoDownloadSources.globalValue = false;
  assert.deepEqual(groups(), []);
});

test('optional language navigation uses one trusted client, ignores workspace overrides and handles JSX and headers', async () => {
  const setting = manifest.contributes.configuration.properties['one-lsp.navigationLanguages'];
  assert.deepEqual(setting.default, []);
  assert.equal(setting.scope,'machine');
  const ids = ['javascript','python','c','cpp','rust','csharp','php','shellscript','scala','zig','lua','dart','groovy', ...Object.keys(previews)];
  assert.deepEqual(setting.items.enum,ids);
  for (const id of [...ids,'javascriptreact']) assert(manifest.activationEvents.includes('onLanguage:'+id));
  const {vscode,calls,events,activate}=fixture(true,new Set(),[document('javascriptreact')]);
  const option = {workspaceValue:ids};
  vscode.workspace.getConfiguration = () => ({inspect: key=>key==='navigationLanguages'?option:undefined});
  await activate();
  assert.deepEqual(calls,[]);
  option.globalValue=[...ids,'java','go','python','unrecognized'];
  events.emit('open', document('javascriptreact'));
  events.emit('open', document('python'));
  assert.deepEqual(calls,[ids]);
  assert(selectors(['cpp']).some(s=>s.pattern==='**/*.h'));
  vscode.workspace.isTrusted=false;
  assert.deepEqual(enabledLanguages(vscode.extensions,vscode.workspace),[]);
});

const packs = {
  go: ['main.go'],
  java: ['App.java'],
  kotlin: ['Main.kt', 'script.kts', 'settings.gradle.kts'],
  typescript: ['a.ts', 'a.mts', 'a.cts', 'a.tsx'],
  javascript: ['b.js', 'b.mjs', 'b.cjs', 'b.jsx'],
  python: ['api.py', 'api.pyi'],
  c: ['server.c'],
  cpp: ['main.cpp', 'a.cxx', 'b.cc', 'src.C', 'b.hpp', 'a.hxx', 'a.hh', 'c.H'],
  rust: ['lib.rs'],
  csharp: ['app.cs'],
  php: ['index.php'],
  shellscript: ['run.sh', 'run.bash'],
  scala: ['Main.scala', 'build.sbt'],
  zig: ['main.zig','build.zig'],
  lua: ['init.lua'],
  dart: ['app.dart'],
  groovy: ['Example.groovy','script.gvy','script.gy','script.gsh','Jenkinsfile'],
};

test('preview languages require trusted user opt-in, even with a matching extension or workspace setting', async () => {
  for (const [id, names] of Object.entries(previews)) {
    const docs = names.map(name => document('plaintext', '/src/' + name));
    const { activate, calls, events, vscode } = fixture(false, new Set([id]), docs);
    const option = { workspaceValue: [id], workspaceFolderValue: [id], globalLanguageValue: [id] };
    vscode.workspace.getConfiguration = () => ({ inspect: key => key === 'navigationLanguages' ? option : undefined });
    await activate();
    option.globalValue = [id];
    assert.deepEqual(enabledLanguages(vscode.extensions, vscode.workspace), []);
    events.emit('open', docs[0]);
    assert.deepEqual(calls, []);
    option.globalValue = [];
    vscode.workspace.isTrusted = true;
    events.emit('trust');
    events.emit('open', document(id, docs[0].uri.path));
    assert.deepEqual(calls, [], id);
    option.globalValue = [id];
    events.emit('configuration', { affectsConfiguration: key => key === 'one-lsp.navigationLanguages' });
    for (const doc of docs) events.emit('open', doc);
    assert.deepEqual(calls, [[id]], id);
    option.globalValue = [];
    assert.deepEqual(enabledLanguages(vscode.extensions, vscode.workspace), []);
  }
});

test('preview selectors and watches cover the server suffixes once and stay isolated by language and scheme', () => {
  const all = { ...packs, ...previews };
  for (const [id, names] of Object.entries(previews)) {
    const selected = selectors([id]);
    assert(!selected.some(item => item.language === id));
    for (const name of names) {
      const path = '/project/src/' + name;
      assert.equal(match(selected, document(id, path)), 1);
      for (const scheme of ['git', 'one-lsp', 'untitled']) assert.equal(match(selected, document(id, path, scheme)), 0);
      for (const other of Object.keys(all)) {
        assert.equal(match(selectors([other]), document('plaintext', path)), Number(other === id), other + ' selecting ' + name);
        const hits = watchPatterns([other]).filter(pattern => matchesGlob(path, pattern));
        assert.equal(hits.length, Number(other === id), other + ' watching ' + name);
      }
      assert.equal(watchPatterns(Object.keys(all)).filter(pattern => matchesGlob(path, pattern)).length, 1, name);
    }
  }
  for (const name of ['Gemfile', 'doc.Rmd', 'script.psd1', 'test.t', 'main.lhs', 'browser.cljs', 'schema.sql.bak']) {
    const doc = document('plaintext', '/src/' + name);
    assert.equal(match(selectors(Object.keys(previews)), doc), 0, name);
    for (const id of Object.keys(previews)) assert.equal(match(selectors([id]), document(id, doc.uri.path)), 0, name);
    assert(!watchPatterns(Object.keys(previews)).some(pattern => matchesGlob(doc.uri.path, pattern)), name);
  }
});

test('the universal client keeps its 17 defaults and accepts explicit preview selections in user settings', async t => {
  const { copyFileSync, mkdtempSync, rmSync, writeFileSync } = require('node:fs');
  const { join } = require('node:path');
  const { bundleLanguages } = await import('../../scripts/bundled-languages.mjs');
  const stage = mkdtempSync(join(require('node:os').tmpdir(), 'one-code-client-'));
  t.after(() => rmSync(stage, { recursive: true, force: true }));
  const pkg = structuredClone(manifest);
  const properties = pkg.contributes.configuration.properties;
  const ids = Object.keys(packs).sort();
  const custom = structuredClone(properties);
  bundleLanguages(custom, ids, ['go', 'java']);
  assert.deepEqual(custom['one-lsp.bundledLanguages'].default, ['go', 'java']);
  bundleLanguages(properties, ids, ids);
  const setting = properties['one-lsp.bundledLanguages'];
  assert.equal(setting.scope, 'machine');
  assert.deepEqual(setting.default, ids);
  assert.deepEqual(setting.items.enum, [...ids, ...Object.keys(previews)]);
  assert.equal(properties['one-lsp.navigationLanguages'], undefined);
  writeFileSync(join(stage, 'package.json'), JSON.stringify(pkg));
  for (const name of ['activation.js', 'i18n.js', 'package.nls.json']) {
    copyFileSync(join(__dirname, '..', name), join(stage, name));
  }
  const bundled = require(join(stage, 'activation.js'));
  const option = { workspaceValue: Object.keys(previews) };
  const workspace = { isTrusted: true, getConfiguration: () => ({ inspect: key => key === 'bundledLanguages' ? option : undefined }) };
  const enabled = () => bundled.enabledLanguages({ getExtension: assert.fail }, workspace);
  assert.deepEqual(enabled(), Object.keys(packs));
  for (const id of Object.keys(previews)) {
    option.globalValue = [id, 'go', id, 'unknown'];
    assert.deepEqual(enabled(), ['go', id]);
  }
  workspace.isTrusted = false;
  assert.deepEqual(enabled(), []);
  workspace.isTrusted = true;
  option.globalValue = [];
  assert.deepEqual(enabled(), []);
});

test('selecting a source build wakes every opted-in preview language without a download', async () => {
  for (const [id, names] of Object.entries(previews)) {
    const doc = document('plaintext', '/src/' + names.at(-1));
    const { vscode, context, events, calls } = fixture(true, new Set(), [doc]);
    vscode.workspace.getConfiguration = () => ({ inspect: key => key === 'navigationLanguages' ? {globalValue: [id]} : undefined });
    vscode.window.showErrorMessage = assert.fail;
    let file;
    await activateWhenTrusted(vscode, context, (_, languages, selector, executable) => {
      calls.push([languages, match(selector, doc), executable]);
    }, async () => file, assert.fail);
    assert.deepEqual(calls, []);
    file = 'local-one-lsp';
    events.emit('configuration', { affectsConfiguration: key => key === 'one-lsp.serverPath' });
    await new Promise(setImmediate);
    assert.deepEqual(calls, [[[id], 1, file]]);
  }
});

test('preview files alone never provision the release, but a later released language can still start it', async () => {
  const doc = document('plaintext', '/app.rb');
  const { vscode, context, events, calls } = fixture(true, new Set(['go']), [doc]);
  vscode.workspace.getConfiguration = () => ({ inspect: key => key === 'navigationLanguages' ? {globalValue: ['ruby']} : undefined });
  vscode.window.showErrorMessage = assert.fail;
  vscode.window.showInformationMessage = message => calls.push(message);
  const install = async () => { calls.push('install'); return 'one-lsp'; };
  await activateWhenTrusted(vscode, context, (_, languages) => calls.push(languages), async () => undefined, install);
  events.emit('open', doc);
  await new Promise(setImmediate);
  assert.equal(calls.length, 1);
  assert.match(calls[0], /0\.28\.0.*source.*One Code: Select Installed Server/);
  const go = document('go', '/app.go');
  vscode.workspace.textDocuments.push(go);
  events.emit('open', go);
  await new Promise(setImmediate);
  assert.deepEqual(calls.slice(1), ['install', ['go', 'ruby']]);
});

test('each declarative language pack starts independently and watches only its sources', async () => {
  for (const [id, files] of Object.entries(packs)) {
    assert(manifest.activationEvents.includes('onLanguage:' + id));
    const { activate, calls, events } = fixture(true, new Set([id]), [document(id, '/src/' + files[0])]);
    await activate();
    events.emit('open', document(id));
    assert.deepEqual(calls, [[id]]);
    for (const [other, names] of Object.entries(packs)) {
      for (const name of names) {
        const hits = watchPatterns([id]).filter(pattern => matchesGlob('/src/' + name, pattern));
        const watched = id === other || (['java', 'scala', 'groovy'].includes(id) && name === 'settings.gradle.kts');
        assert.equal(hits.length, Number(watched), id + ' watching ' + name);
      }
    }
  }
});

test('a matching build file or alternate language ID alone can start one client without workspace scans', async () => {
  assert(manifest.activationEvents.every(event => event.startsWith('onLanguage:')));
  for (const [pack, language, path] of [
    ['javascript', 'javascriptreact', 'view.jsx'],
    ['typescript', 'typescriptreact', 'view.tsx'],
    ['javascript', 'json', 'jsconfig.json'],
    ['typescript', 'jsonc', 'tsconfig.json'],
    ['typescript', 'jsonc', 'settings/tsconfig.base.json'],
    ['javascript', 'json', 'tsconfig.web.dev.json'],
    ['c', 'json', 'compile_commands.json'],
    ['cpp', 'json', 'build/compile_commands.json'],
    ['dart', 'json', 'app/.dart_tool/package_config.json'],
    ['dart', 'yaml', 'app/pubspec.yaml'],
    ['rust', 'toml', 'Cargo.toml'],
    ['rust', 'plaintext', 'Cargo.lock'],
    ['scala', 'sbt', 'build.sbt'],
    ['scala', 'plaintext', 'build.sbt'],
    ['java', 'xml', 'pom.xml'],
    ['kotlin', 'groovy', 'settings.gradle'],
    ['scala', 'gradle', 'build.gradle'],
    ['groovy', 'gradle', 'settings.gradle'],
    ['groovy', 'groovy', 'src/Example.groovy'],
    ['groovy', 'plaintext', 'tools/review.gy'],
    ['groovy', 'plaintext', 'ci/Jenkinsfile'],
    ['kotlin', 'gradle-kotlin-dsl', 'build.gradle.kts'],
    ['kotlin', 'plaintext', 'deps.kts'],
    ['kotlin', 'toml', 'gradle/libs.versions.toml'],
    ['c', 'cmake', 'CMakeLists.txt'],
    ['cpp', 'plaintext', 'CMakeLists.txt'],
    ['cpp', 'cmake', 'build/paths.cmake'],
    ['cpp', 'c', 'stdio.h'],
    ['c', 'cpp', 'math.h'],
  ]) {
    assert(manifest.activationEvents.includes('onLanguage:' + language));
    const doc = document(language, '/src/' + path);
    const { activate, calls, events } = fixture(true, new Set([pack]), [doc]);
    await activate();
    events.emit('open', doc);
    assert.deepEqual(calls, [[pack]], pack + ' should start on ' + path);
    assert.equal(watchPatterns([pack]).filter(pattern => matchesGlob(doc.uri.path, pattern)).length, 1, path);
  }
});

test('unrelated files, unsupported schemes and disabled DSLs do not launch the server', async () => {
  const { activate, calls, events } = fixture(true, new Set(['java', 'cpp', 'typescript', 'go']), [
    document('java', '/lib/Example.java', 'one-lsp'),
    document('typescript', '/src/app.ts', 'git'),
    document('go', '/src/file.go', 'untitled'),
    document('plaintext', '/README.txt'),
    document('xml', '/other.xml'),
    document('json', '/package.json'),
    document('toml', '/Cargo.toml'),
    document('gradle-kotlin-dsl', '/build.gradle.kts'),
    document('sbt', '/build.sbt'),
    document('go.mod', '/go.mod'),
  ]);
  await activate();
  events.emit('open', document('sbt', '/build.sbt'));
  assert.deepEqual(calls, []);
  events.emit('open', document('xml', '/pom.xml'));
  assert.deepEqual(calls, [['go', 'java', 'typescript', 'cpp']]);
});

test('packs and machine settings form a stable union with no duplicated watchers or reload', async () => {
  const ids = Object.keys(packs);
  const installed = new Set(ids);
  const { activate, calls, events, vscode } = fixture(true, installed, [document('go')]);
  vscode.workspace.getConfiguration = () => ({
    inspect: key => ({ globalValue: key === 'typescriptNavigation' ? true : [...ids, 'scala'] }),
  });
  await activate();
  installed.delete('scala');
  installed.delete('typescript');
  events.emit('install');
  await Promise.resolve();
  assert.deepEqual(calls, [ids]);
  const patterns = watchPatterns(ids);
  for (const path of ['header.h', 'build.gradle.kts', 'pom.xml', 'build.gradle', 'gradle/libs.versions.toml',
    'tsconfig.json', 'tsconfig.base.json', 'jsconfig.json', 'CMakeLists.txt', 'go.work', 'go.work.sum', 'go.mod', 'go.sum',
    'pubspec.yaml', '.dart_tool/package_config.json', 'Cargo.lock', 'Cargo.toml', 'libs/api.jar', 'buildSrc/X.groovy', 'Jenkinsfile', 'src/Other.gvy', '.one-lsp/rpc.json', 'config.yml']) {
    assert.equal(patterns.filter(pattern => matchesGlob('/repo/' + path, pattern)).length, 1, path);
  }
});

test('compilation databases and Dart package maps activate only their intended language watchers', () => {
  const watches = (id, file) => watchPatterns([id]).some(pattern => matchesGlob('/repo/' + file, pattern));
  assert(watches('c', 'compile_commands.json'));
  assert(watches('cpp', 'build/compile_commands.json'));
  assert(!watches('go', 'compile_commands.json'));
  assert(watches('dart', 'app/.dart_tool/package_config.json'));
  assert(watches('dart', 'app/pubspec.yaml'));
  assert(!watches('lua', 'app/.dart_tool/package_config.json'));
  assert(!watches('dart', 'app/package_config.json'));
});

test('a newly enabled machine setting wakes an already open file once', async () => {
  const { activate, calls, events, vscode } = fixture(true, new Set(), [document('typescriptreact')]);
  const option = { workspaceValue: true };
  vscode.workspace.getConfiguration = () => ({ inspect: key => key === 'typescriptNavigation' ? option : undefined });
  await activate();
  const change = { affectsConfiguration: key => key === 'one-lsp.typescriptNavigation' };
  events.emit('configuration', change);
  assert.deepEqual(calls, []);
  option.globalValue = true;
  events.emit('configuration', change);
  events.emit('configuration', change);
  assert.deepEqual(calls, [['typescript']]);
});

test('localized activation prompts keep command identities and reload behavior', async () => {
  const installed = new Set(['go']);
  const { vscode, events, activate, calls } = fixture(true, installed, []);
  vscode.env = { language: 'es-MX' };
  const messages = [];
  vscode.window.showInformationMessage = async (text, button) => {
    messages.push({ text, button });
    return button;
  };
  await activate();
  events.emit('one-lsp.showStatus');
  assert.match(messages[0].text, /^Habilite una extensión/);
  events.emit('open', document('go'));
  installed.add('java');
  events.emit('install');
  await Promise.resolve();
  assert.equal(messages[1].button, 'Recargar ventana');
  assert.deepEqual(calls, [['go'], 'workbench.action.reloadWindow']);
});

test('missing server is actionable once and a late installation starts a single client', async () => {
  const doc = document('java');
  const { vscode, context, events } = fixture(true, new Set(['java']), [doc]);
  const messages = [];
  vscode.window.showInformationMessage = text => messages.push(text);
  vscode.window.showErrorMessage = assert.fail;
  const starts = [];
  let server;
  const activate = () => activateWhenTrusted(vscode, context,
    (_, langs, selector, path) => starts.push([langs, path]), async () => server);
  await activate();
  events.emit('open', doc);
  await new Promise(setImmediate);
  assert.deepEqual(starts, []);
  assert.equal(messages.length, 1);
  assert.match(messages[0], /one-lsp.serverPath/);
  server = process.execPath;
  events.emit('one-lsp.showStatus');
  events.emit('install');
  events.emit('open', doc);
  await new Promise(setImmediate);
  assert.deepEqual(starts, [[['java'], server]]);
  assert.equal(events.listenerCount('one-lsp.showStatus'), 0);
});

test('on-demand install waits for a trusted matching file and deduplicates opening bursts', async () => {
  const doc = document('go', '/example.go');
  const { vscode, events, context, calls } = fixture(false, new Set(['go']), []);
  const installed = [];
  let allow;
  const install = explicit => new Promise(resolve => { installed.push(explicit); allow = resolve; });
  await activateWhenTrusted(vscode, context, (_, languages, _selector, file) => calls.push([languages,file]),
    async () => undefined, install);
  events.emit('open',doc);
  assert.deepEqual(installed,[]);
  vscode.workspace.isTrusted = true;
  events.emit('trust');
  events.emit('open',document('xml'));
  assert.deepEqual(installed,[]);
  vscode.workspace.textDocuments = [doc];
  events.emit('open',doc);
  events.emit('open',doc);
  await new Promise(setImmediate);
  assert.deepEqual(installed,[false]);
  allow(undefined);
  await new Promise(setImmediate);
  events.emit('open',doc);
  await new Promise(setImmediate);
  assert.deepEqual(installed,[false]);
  events.emit('one-lsp.showStatus');
  await new Promise(setImmediate);
  assert.deepEqual(installed,[false,false]);
  allow('/external/one-lsp');
  await new Promise(setImmediate);
  assert.deepEqual(calls,[[['go'],'/external/one-lsp']]);
});

test('manual uninstall survives reopening a project and still allows external discovery', async () => {
  const doc = document('go', '/app.go');
  const { vscode, context, events, calls } = fixture(true, new Set(['go']), [doc]);
  context.globalState = { get: key => key === 'serverUninstalled' };
  let file;
  const probe = async () => file;
  vscode.window.showErrorMessage = assert.fail;
  await activateWhenTrusted(vscode,context,(_, langs, selector, path) => calls.push(path),probe,assert.fail);
  events.emit('open',doc);
  await new Promise(setImmediate);
  assert.deepEqual(calls,[]);
  file = process.execPath;
  events.emit('open',doc);
  await new Promise(setImmediate);
  assert.deepEqual(calls,[file]);
});
