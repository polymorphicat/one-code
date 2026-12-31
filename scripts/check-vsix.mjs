import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {serverVersion} from './server-version.mjs';

const [file, expected, kind, target, selection] = process.argv.slice(2);
assert(['bundle','client'].includes(kind));
const read = path => execFileSync('unzip', ['-p', resolve(file), 'extension/' + path], {maxBuffer:320*1024*1024});
const source = path => readFileSync(new URL('../vscode-client/' + path, import.meta.url));
const names = execFileSync('unzip', ['-Z1', resolve(file)], {encoding:'utf8'}).trim().split('\n');
assert.equal(new Set(names).size,names.length);
assert(!names.some(p => p.endsWith('.vsix')));
const pkg = JSON.parse(read('package.json'));
const manifest = JSON.parse(source('package.json'));
assert.equal(pkg.publisher + '.' + pkg.name, 'polymorphicat.one-lsp');
assert(!pkg.extensionDependencies && !pkg.extensionPack);
assert.equal(pkg.version, manifest.version);
assert.equal(pkg.repository.url, 'https://github.com/polymorphicat/one-code.git');
assert.equal(pkg.repository.directory, 'vscode-client');
assert.deepEqual(pkg.contributes.commands,manifest.contributes.commands);
const revision = read('bin/one-lsp.commit').toString().trim();
assert.match(revision, /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/);
if (expected) assert.equal(revision, expected);
assert(read('LICENSE.txt').equals(source('LICENSE')));
for (const path of ['runtime.js','i18n.js','extension.js','activation.js','shared.js','status.js','download.js','registration.js','management.js']) {
  assert(read(path).equals(source(path)),path);
}
for (const locale of ['', 'zh-cn', 'zh', 'es', 'pt-br', 'pt', 'ja', 'de']) {
  const catalog = tag => 'package.nls' + (tag ? '.' + tag : '') + '.json';
  const tag = {'zh':'zh-cn',pt:'pt-br'}[locale] || locale;
  const messages = JSON.parse(source(catalog(tag)));
  messages['activation.enable'] = messages['activation.bundled'];
  assert.deepEqual(JSON.parse(read(catalog(locale))), messages);
}

const {bundle,...pins} = JSON.parse(read('server-release.json'));
assert.deepEqual(pins, JSON.parse(source('server-release.json')));
assert.equal(pins.version,serverVersion);
assert.deepEqual(Object.keys(pins.sha256).sort(), [
  'darwin-arm64', 'darwin-x64', 'linux-arm64', 'linux-x64', 'win32-arm64', 'win32-x64',
]);
for (const hash of Object.values(pins.sha256)) assert.match(hash,/^[0-9a-f]{64}$/);
const binaries = names.filter(p => p.startsWith('extension/bin/')).sort();
const xml = execFileSync('unzip', ['-p',file,'extension.vsixmanifest'],{encoding:'utf8'});
if (kind === 'bundle') {
  const windows = target.startsWith('win32-');
  const arm = target.endsWith('-arm64');
  const binary = windows ? 'one-lsp.exe' : 'one-lsp';
  const files = [binary, 'THIRD_PARTY_NOTICES.txt'];
  assert.deepEqual(binaries,[...files, 'one-lsp.commit'].map(f=>'extension/bin/'+f).sort());
  assert.equal(bundle.target,target);
  assert(xml.includes('TargetPlatform="' + target + '"'));
  const exe = read('bin/'+binary);
  const notices = read('bin/THIRD_PARTY_NOTICES.txt');
  for (const [name,body] of [[binary,exe],[files[1],notices]]) {
    assert.equal(createHash('sha256').update(body).digest('hex'),bundle.sha256[name]);
  }
  assert.match(notices.toString(), /Go standard library\s+Copyright (?:\(c\) )?\d+ The Go Authors/i);
  if (windows) {
    assert.equal(exe.readUInt16LE(), 0x5a4d);
    const pe = exe.readUInt32LE(0x3c);
    assert.equal(exe.readUInt32LE(pe), 0x4550);
    assert.equal(exe.readUInt16LE(pe + 4), arm ? 0xaa64 : 0x8664);
    assert.match(notices.toString(), /github.com\/Microsoft\/go-winio/);
  } else if (target.startsWith('darwin-')) {
    assert.equal(exe.readUInt32LE(),0xfeedfacf);
    assert.equal(exe.readUInt32LE(4),arm ? 0x100000c : 0x1000007);
  } else {
    assert.equal(exe.readUInt32BE(),0x7f454c46);
    assert.equal(exe.readUInt16LE(18),arm ? 183 : 62);
  }
} else {
  assert(!bundle && !xml.includes('TargetPlatform='));
  assert.deepEqual(binaries,['extension/bin/one-lsp.commit']);
}
const helper = 'extension/node_modules/vscode-languageclient/lib/node/terminateProcess.sh';
assert(!names.some(p => p !== helper && !binaries.includes(p) && /\.(?:exe|node|sh|dylib|so|vsix)$/.test(p)));
const notices = read('THIRD_PARTY_NOTICES.txt').toString();
for (const [path, dep] of Object.entries(JSON.parse(source('package-lock.json')).packages)) {
  if (!path || dep.dev) continue;
  const name = path.split('node_modules/').at(-1);
  assert(notices.includes('https://www.npmjs.com/package/' + name + '/v/' + dep.version + '\n'), name);
}
assert(!names.some(p => /\/node_modules\/(?:@shikijs|@polymorphicat\/one-code)\//.test(p)));
const languages = pkg.contributes.configuration.properties['one-lsp.bundledLanguages'];
assert.equal(languages.items.enum.length,13);
assert.deepEqual(languages.default,selection ? selection.split(' ') : languages.items.enum);
for (const id of languages.items.enum) assert(pkg.contributes.snippets.some(s=>s.language===id));
for (const key of ['languages','grammars','snippets']) {
  for (const row of pkg.contributes[key]) {
    const path = row.path || row.configuration;
    assert(path.startsWith('./languages/'));
    JSON.parse(read(path.slice(2)));
  }
}
console.log('PASS', kind, 'VSIX', pkg.version, revision);
