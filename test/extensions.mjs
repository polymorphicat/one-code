import { localizedManifest } from '../scripts/language-locales.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import tm from 'vscode-textmate';
import onig from 'vscode-oniguruma';

const read = path => JSON.parse(readFileSync(path));
const packages = {
  go: ['goerr', 'gofunc'],
  java: ['jmain', 'jmethod'],
  kotlin: null, // Uses the pinned Kotlin syntax package.
  typescript: ['tsfunc', 'tsiface'],
  javascript: ['jsasync', 'jsfunc'],
  python: ['pydef', 'pymain'],
  c: ['cguard', 'cmain'],
  cpp: ['cppns', 'cpptpl'],
  rust: ['rsfn', 'rstest'],
  csharp: ['csclass', 'csprop'],
  php: ['phpclass', 'phpfunc'],
  shellscript: ['shfunc', 'shif'],
  scala: ['scclass', 'scdef'],
  zig: ['zigfn','zigtest'],
  lua: ['luafn','luamod'],
  dart: ['dartcls','dartmain'],
  groovy: ['gclass','gmethod'],
  ruby: ['rbclass','rbdef'],
  r: ['rfn','rsource'],
  swift: ['swfn','swstruct'],
  sql: ['sqlselect','sqltable'],
  powershell: ['psfn','psparam'],
  perl: ['plsub','pluse'],
  elixir: ['exdef','exmodule'],
  haskell: ['hsfn','hsmodule'],
  julia: ['jlfn','jlmodule'],
  clojure: ['cljdefn','cljns'],
};

test('one standalone extension and the scoped packages share one publisher', () => {
  const publisher = 'polymorphicat';
  const manifest = read('vscode-client/package.json');
  assert.equal(manifest.publisher, publisher);
  assert.equal(manifest.name, 'one-code');
  assert.equal(manifest.displayName, 'One Code');
  assert.equal(manifest.contributes.configuration.title, 'One Code');
  const clientLock = read('vscode-client/package-lock.json');
  assert.equal(clientLock.name, manifest.name);
  assert.equal(clientLock.packages[''].name, manifest.name);
  assert.equal(clientLock.version, manifest.version);
  assert.equal(manifest.repository.directory, 'vscode-client');
  assert.equal(manifest.extensionDependencies, undefined);
  assert.equal(manifest.extensionPack, undefined);
  const commands = manifest.contributes.commands.map(({command}) => command);
  for (const id of ['installServer','updateServer','registerServer','installAndRegisterServer','unregisterServer','selectServer','uninstallServer'])
    assert(commands.includes('one-lsp.'+id),id);
  for (const [folder, name] of [['', 'one-code'], ['server/', 'one-code-server']]) {
    const id = '@' + publisher + '/' + name;
    const lock = read(folder + 'package-lock.json');
    assert.equal(read(folder + 'package.json').name, id);
    assert.equal(lock.name, id);
    assert.equal(lock.packages[''].name, id);
  }
});

test('all language extension directories are covered', () => {
  const ids = readdirSync('extensions', { withFileTypes: true })
    .filter(item => item.isDirectory()).map(item => item.name);
  assert.deepEqual(ids.sort(), Object.keys(packages).sort());
});

for (const [id, prefixes] of Object.entries(packages)) {
  test(id + ' is a separate static extension requiring only One Code', () => {
    const dir = 'extensions/' + id + '/';
    const manifest = read(dir + 'package.json');
    assert.equal(manifest.license, 'MIT');
    const locales = localizedManifest(manifest);
    assert.equal(locales['package.json'].description, '%description%');
    assert.equal(locales['package.nls.json'].description, manifest.description);
    for (const tag of ['zh-cn', 'es', 'pt-br', 'ja', 'de']) {
      const description = locales['package.nls.' + tag + '.json'].description;
      assert.ok(description.includes(manifest.displayName.split(' · ').at(-1)));
      assert.ok(description.includes('One LSP'));
    }
    assert.equal(manifest.publisher + '.' + manifest.name, 'polymorphicat.one-code-' + id);
    assert.deepEqual(manifest.extensionDependencies, ['polymorphicat.one-code']);
    for (const key of ['main', 'browser', 'scripts', 'activationEvents', 'dependencies']) {
      assert.equal(manifest[key], undefined, key);
    }
    const syntax = ['scala','kotlin','zig','dart','elixir','haskell'].includes(id);
    assert.deepEqual(Object.keys(manifest.contributes).sort(),
      syntax ? ['grammars', 'languages', 'snippets'] : ['snippets']);
    const languages = ['javascript', 'typescript'].includes(id) ? [id, id + 'react'] : [id];
    assert.deepEqual(manifest.contributes.snippets,
      languages.map(language => ({ language, path: './snippets.json' })));
    assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
    if (prefixes) {
      const snippets = Object.values(read(dir + 'snippets.json'));
      assert.deepEqual(snippets.map(item => item.prefix).sort(), prefixes);
      const doc = readFileSync(dir + 'README.md', 'utf8');
      for (const snippet of snippets) {
        assert.ok(snippet.body.length && snippet.description);
        assert.ok(doc.includes(snippet.prefix), snippet.prefix);
      }
    }
  });
}

test('Kotlin and KTS use the pinned syntax package', () => {
  const manifest = read('extensions/kotlin/package.json');
  const syntax = read('vscode/package.json');
  assert.deepEqual(manifest.contributes, syntax.contributes);
  assert.deepEqual(manifest.contributes.languages[0].extensions, ['.kt', '.kts', '.gradle.kts']);
  assert(!syntax.extensionDependencies);
  const origin = read('extensions/kotlin/kotlin-source.json');
  assert.equal(origin.package, read('package.json').name);
  assert.equal(origin.standaloneExtension, syntax.publisher + '.' + syntax.name);
  assert.equal(syntax.publisher, manifest.publisher);
  assert.equal(origin.license, syntax.license);
  assert.equal(syntax.license, 'MIT');
  assert.doesNotMatch(origin.notice, /internal|not authorized/i);
  for (const [file, hash] of Object.entries(origin.sha256)) {
    assert.equal(createHash('sha256').update(readFileSync('vscode/' + file)).digest('hex'), hash);
  }
});

async function tokenize(t, dir, entry, external = {}) {
  await onig.loadWASM(readFileSync(new URL('onig.wasm', import.meta.resolve('vscode-oniguruma'))));
  const registry = new tm.Registry({
    onigLib: Promise.resolve({
      createOnigScanner: patterns => new onig.OnigScanner(patterns),
      createOnigString: text => new onig.OnigString(text),
    }),
    loadGrammar: async scope => scope === entry.scopeName
      ? tm.parseRawGrammar(readFileSync(dir + entry.path, 'utf8'), entry.path)
      : external[scope] ?? null,
  });
  t.after(() => registry.dispose());
  const grammar = await registry.loadGrammar(entry.scopeName);
  let stack = tm.INITIAL;
  function scopes(line) {
    const result = grammar.tokenizeLine(line, stack);
    stack = result.ruleStack;
    return new Map(result.tokens.map(t => [line.slice(t.startIndex, t.endIndex), t.scopes.at(-1)]));
  }
  return scopes;
}

test('Scala and sbt use a static TextMate grammar', async t => {
  const dir = 'extensions/scala/';
  const { languages: [language], grammars: [entry] } = read(dir + 'package.json').contributes;
  assert.equal(language.id, 'scala');
  assert.deepEqual(language.extensions, ['.scala', '.sbt']);
  const config = read(dir + language.configuration);
  assert.equal(config.comments.lineComment, '//');
  assert.match('if ready then', new RegExp(config.indentationRules.increaseIndentPattern));
  assert.match('end if', new RegExp(config.indentationRules.decreaseIndentPattern));
  assert.equal(entry.language, language.id);
  assert.equal(entry.scopeName, 'source.scala');
  assert.equal(read(dir + entry.path).scopeName, entry.scopeName);
  const scopes = await tokenize(t, dir, entry);
  assert.equal(scopes('case class User(id: Long) // person').get('User'), 'entity.name.type.scala');
  scopes('/* nested /* note */');
  assert.equal(scopes('ok */ def 计算() = 42').get('计算'), 'entity.name.function.scala');
  assert.equal(scopes('ThisBuild / scalaVersion := "3.5.0"').get(':='), 'keyword.operator.scala');
  assert.equal(scopes('val t = "a\\\"b"').get('\\"'), 'constant.character.escape.scala');
  scopes('val multiline = """');
  assert.equal(scopes('// still text').get('// still text'), 'string.quoted.triple.scala');
});

test('installer rejects unknown languages before building anything', () => {
  const result = spawnSync('bash', ['install.sh', 'go', 'unknown'], { encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /unknown/);
});

for (const id of ['zig','dart']) {
  test(id + ' grammar distinguishes declarations, strings and comments without starting another extension', async t => {
    const dir = 'extensions/' + id + '/';
    const { languages:[language], grammars:[entry] } = read(dir + 'package.json').contributes;
    assert.equal(language.id,id);
    assert.deepEqual(language.extensions,['.'+id]);
    assert.equal(entry.language,id);
    assert.equal(entry.scopeName,'source.'+id);
    const config=read(dir+language.configuration);
    assert.match('main() {',new RegExp(config.indentationRules.increaseIndentPattern));
    assert.match('  }',new RegExp(config.indentationRules.decreaseIndentPattern));
    const scopes=await tokenize(t, dir, entry);
    if (id === 'zig') {
      assert.equal(scopes('pub fn example() void {').get('example'),'entity.name.function.zig');
      const use=scopes('const util = @import("lib.zig"); // keep');
      assert.equal(use.get('@import'),'support.function.builtin.zig');
      assert.equal(use.get('lib.zig'),'string.quoted.double.zig');
      assert.equal(use.get('// keep'),'comment.line.double-slash.zig');
    } else {
      scopes('/* outer /* inner */');
      assert.equal(scopes('end */ class Example {').get('Example'),'entity.name.type.dart');
      assert.equal(scopes('final v = "Hi $name";').get('$name'),'variable.other.readwrite.dart');
      assert.equal(scopes('final raw = r"$name";').get('$name'),'string.quoted.double.dart');
    }
  });
}

for (const [id, extensions, marker] of [['elixir', ['.ex', '.exs'], '#'], ['haskell', ['.hs'], '--']]) {
  test(id + ' uses a scoped fallback and loads installed grammar rules first', async t => {
    const dir = 'extensions/' + id + '/';
    const { languages: [language], grammars: [entry] } = read(dir + 'package.json').contributes;
    assert.equal(language.id, id);
    assert.deepEqual(language.extensions, extensions);
    assert.deepEqual(Object.keys(language).sort(), ['aliases', 'configuration', 'extensions', 'id']);
    const config = read(dir + language.configuration);
    assert.equal(config.comments.lineComment, marker);
    assert.match(id === 'elixir' ? 'def run do' : 'run = do', new RegExp(config.indentationRules.increaseIndentPattern));
    assert.match(id === 'elixir' ? '  end' : '  in result', new RegExp(config.indentationRules.decreaseIndentPattern));
    assert.equal(entry.language, id);
    const external = 'source.' + id;
    assert.equal(entry.scopeName, external + '.one-code');
    const grammar = read(dir + entry.path);
    assert.equal(grammar.scopeName, entry.scopeName);
    assert.equal(grammar.patterns[0].include, external);

    const scopes = await tokenize(t, dir, entry);
    if (id === 'elixir') {
      assert.equal(scopes('defmodule Demo.Palette do').get('Demo.Palette'), 'entity.name.type.elixir');
      assert.equal(scopes('defp ready?(x) do').get('ready?'), 'entity.name.function.elixir');
      const row = scopes('  "# literal #{x}" # note');
      assert.equal(row.get('# literal '), 'string.quoted.double.elixir');
      assert.equal(row.get('# note'), 'comment.line.number-sign.elixir');
      assert.equal(scopes('  {:ok, 42}').get(':ok'), 'constant.other.symbol.elixir');
      scopes('@doc """');
      assert.equal(scopes('  # literal').get('  # literal'), 'string.quoted.triple.elixir');
      scopes('  """');
      assert.equal(scopes('end').get('end'), 'keyword.control.elixir');
    } else {
      assert.equal(scopes('module Demo.Palette where').get('Demo.Palette'), 'entity.name.type.haskell');
      assert.equal(scopes("mix' :: Int -> Int").get("mix'"), 'entity.name.function.haskell');
      const row = scopes('label = "-- literal" -- note');
      assert.equal(row.get('-- literal'), 'string.quoted.double.haskell');
      assert.equal(row.get('-- note'), 'comment.line.double-dash.haskell');
      assert.equal(scopes("letter = 'x'").get("'x'"), 'constant.character.haskell');
      scopes('{- outer {- inner -}');
      assert.equal(scopes('still a comment').get('still a comment'), 'comment.block.haskell');
      assert.equal(scopes('-} data Color = Red').get('Color'), 'entity.name.type.haskell');
    }

    const installed = { scopeName: external, patterns: [{ name: 'keyword.special.fixture', match: 'do' }] };
    const coexist = await tokenize(t, dir, entry, { [external]: installed });
    assert.equal(coexist('do').get('do'), 'keyword.special.fixture');
  });
}
