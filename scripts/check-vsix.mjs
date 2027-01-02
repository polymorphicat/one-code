import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync,statSync} from 'node:fs';
import {resolve} from 'node:path';
import {checkDownloadVersion} from './server-version.mjs';

const [file, expected, selection] = process.argv.slice(2);
assert(statSync(file).size < 2 * 1024 * 1024, 'The universal VSIX should contain only editor assets and JavaScript');
const read = path => execFileSync('unzip', ['-p', resolve(file), 'extension/' + path], {maxBuffer:4*1024*1024});
const source = path => readFileSync(new URL('../vscode-client/' + path, import.meta.url));
const names = execFileSync('unzip', ['-Z1', resolve(file)], {encoding:'utf8'}).trim().split('\n');
assert.equal(new Set(names).size,names.length);
assert(!names.some(p => p.endsWith('.vsix')));
const pkg = JSON.parse(read('package.json'));
const manifest = JSON.parse(source('package.json'));
assert.equal(pkg.publisher + '.' + pkg.name, 'polymorphicat.one-code');
assert.equal(pkg.displayName, 'One Code');
assert.equal(pkg.contributes.configuration.title, 'One Code');
assert(!pkg.extensionDependencies && !pkg.extensionPack);
assert.equal(pkg.version, manifest.version);
assert.equal(pkg.repository.url, 'https://github.com/polymorphicat/one-code.git');
assert.equal(pkg.repository.directory, 'vscode-client');
assert.deepEqual(pkg.contributes.commands,manifest.contributes.commands);
const revision = read('one-lsp.commit').toString().trim();
assert.match(revision, /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/);
if (expected) assert.equal(revision, expected);
assert(read('LICENSE.txt').equals(source('LICENSE')));
for (const path of ['runtime.js','i18n.js','extension.js','acp.js','acp-ui.js','activation.js','shared.js','status.js','download.js','registration.js','management.js']) {
  assert(read(path).equals(source(path)),path);
}
for (const path of ['acp/client.cjs','acp/stdio.cjs']) {
  assert(read(path).equals(readFileSync(new URL('../' + path, import.meta.url))),path);
}
assert.deepEqual(pkg.contributes.configuration.properties['one-lsp.acpAgents'],
  manifest.contributes.configuration.properties['one-lsp.acpAgents']);
assert.equal(pkg.contributes.menus['editor/context'].filter(x => x.command === 'one-lsp.acpAskSelection').length, 1);
for (const locale of ['', 'zh-cn', 'zh', 'es', 'pt-br', 'pt', 'ja', 'de']) {
  const catalog = tag => 'package.nls' + (tag ? '.' + tag : '') + '.json';
  const tag = {'zh':'zh-cn',pt:'pt-br'}[locale] || locale;
  const messages = JSON.parse(source(catalog(tag)));
  messages['activation.enable'] = messages['activation.bundled'];
  for (const {title} of pkg.contributes.commands) {
    if (title.startsWith('%')) assert.match(messages[title.slice(1, -1)], /^One Code:/, catalog(locale) + ' ' + title);
  }
  assert.deepEqual(JSON.parse(read(catalog(locale))), messages);
}

const pins = JSON.parse(read('server-release.json'));
assert.deepEqual(Object.keys(pins).sort(), ['sha256','version']);
assert.deepEqual(pins, JSON.parse(source('server-release.json')));
checkDownloadVersion(pins.version);
assert.deepEqual(Object.keys(pins.sha256).sort(), [
  'darwin-arm64', 'darwin-x64', 'linux-arm64', 'linux-x64', 'win32-arm64', 'win32-x64',
]);
for (const hash of Object.values(pins.sha256)) assert.match(hash,/^[0-9a-f]{64}$/);
const xml = execFileSync('unzip', ['-p',file,'extension.vsixmanifest'],{encoding:'utf8'});
assert(!xml.includes('TargetPlatform='));
assert(!names.some(p => p.startsWith('extension/bin/') || p.endsWith('/one-lsp')));
const helper = 'extension/node_modules/vscode-languageclient/lib/node/terminateProcess.sh';
assert(!names.some(p => p !== helper && /\.(?:exe|node|sh|dylib|so|vsix|zip|dll)$/.test(p)));
const notices = read('THIRD_PARTY_NOTICES.txt').toString();
for (const [path, dep] of Object.entries(JSON.parse(source('package-lock.json')).packages)) {
  if (!path || dep.dev) continue;
  const name = path.split('node_modules/').at(-1);
  assert(notices.includes('https://www.npmjs.com/package/' + name + '/v/' + dep.version + '\n'), name);
}
assert(!names.some(p => /\/node_modules\/(?:@shikijs|@polymorphicat\/one-code)\//.test(p)));
const languages = pkg.contributes.configuration.properties['one-lsp.bundledLanguages'];
const assets = names.map(path => path.match(/^extension\/languages\/([a-z]+)\/LICENSE\.txt$/)?.[1]).filter(Boolean).sort();
const navigation = manifest.contributes.configuration.properties['one-lsp.navigationLanguages'].items.enum;
assert.equal(assets.length, 27);
assert.equal(new Set(navigation).size, 27);
assert.deepEqual(languages.items.enum, navigation);
assert.deepEqual(assets, [...navigation].sort());
assert.deepEqual(languages.default, selection ? selection.split(' ') : navigation);
for (const id of assets) assert(pkg.contributes.snippets.some(s=>s.language===id));
for (const id of languages.items.enum) assert(pkg.activationEvents.includes('onLanguage:' + id));
for (const key of ['languages','grammars','snippets']) {
  for (const row of pkg.contributes[key]) {
    const path = row.path || row.configuration;
    assert(path.startsWith('./languages/'));
    JSON.parse(read(path.slice(2)));
  }
}
console.log('PASS universal VSIX', pkg.version, revision);
