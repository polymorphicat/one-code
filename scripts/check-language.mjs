import { localizedManifest } from './language-locales.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const [id, file] = process.argv.slice(2);
const dir = new URL('../extensions/' + id + '/', import.meta.url);
const source = path => readFileSync(new URL(path, dir));
const read = path => execFileSync('unzip', ['-p', file, 'extension/' + path]);
const pkg = JSON.parse(read('package.json'));
const { 'package.json': manifest, ...locales } = localizedManifest(JSON.parse(source('package.json')));
assert.deepEqual(pkg, manifest);
for (const [path, data] of Object.entries(locales)) assert.deepEqual(JSON.parse(read(path)), data);
assert.equal(pkg.publisher + '.' + pkg.name, 'polymorphicat.one-code-' + id);
assert.deepEqual(pkg.extensionDependencies, ['polymorphicat.one-code']);
assert.equal(pkg.main, undefined);
assert.equal(pkg.browser, undefined);
const languages = ['javascript', 'typescript'].includes(id) ? [id, id + 'react'] : [id];
assert.deepEqual(pkg.contributes.snippets, languages.map(language => ({ language, path: './snippets.json' })));

// Check the complete archive, including unexpected binaries or scripts.
const assets = { 'readme.md': 'README.md' };
assets['LICENSE.txt'] = existsSync(new URL('LICENSE', dir)) ? 'LICENSE' : '../language-pack.LICENSE';
assert.equal(pkg.license, 'MIT');
if (id === 'kotlin') {
  const pinned = JSON.parse(source('kotlin-source.json'));
  assets['kotlin-source.json'] = 'kotlin-source.json';
  assert.deepEqual(pkg.contributes, JSON.parse(source('../../vscode/package.json')).contributes);
  for (const [path, hash] of Object.entries(pinned.sha256)) {
    assets[path] = '../../vscode/' + path;
    assert.equal(createHash('sha256').update(read(path)).digest('hex'), hash, path);
  }
} else {
  assets['snippets.json'] = 'snippets.json';
  if (existsSync(new URL('language-configuration.json', dir))) {
    assets['language-configuration.json'] = 'language-configuration.json';
    const grammar = 'syntaxes/' + id + '.tmLanguage.json';
    assets[grammar] = grammar;
  }
}
const entries = execFileSync('unzip', ['-Z1', file], { encoding: 'utf8' }).trim().split('\n');
assert.deepEqual(entries.sort(), [
  '[Content_Types].xml', 'extension.vsixmanifest', 'extension/package.json', ...Object.keys(locales).map(path => 'extension/' + path),
  ...Object.keys(assets).map(path => 'extension/' + path),
].sort());
for (const [path, original] of Object.entries(assets)) {
  assert(read(path).equals(source(original)), path);
}
console.log('PASS', pkg.name, pkg.version);
