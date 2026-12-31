import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync as read } from 'node:fs';
import tm from 'vscode-textmate';
import onig from 'vscode-oniguruma';
import { isKotlin, tokenizeKotlin } from '../dist/index.js';

const manifest = JSON.parse(read('vscode/package.json'));
const entry = manifest.contributes.grammars[0];
await onig.loadWASM(read(new URL('onig.wasm', import.meta.resolve('vscode-oniguruma'))));
const registry = new tm.Registry({
  onigLib: Promise.resolve({
    createOnigScanner: (s) => new onig.OnigScanner(s),
    createOnigString: (s) => new onig.OnigString(s),
  }),
  loadGrammar: async () => tm.parseRawGrammar(read('vscode/' + entry.path, 'utf8'), entry.path),
});
const grammar = await registry.loadGrammar(entry.scopeName);
function verify(text) {
  let stack = tm.INITIAL;
  const lines = text.split('\n');
  const tokens = tokenizeKotlin(text);
  for (const [i, line] of lines.entries()) {
    const result = grammar.tokenizeLine(line, stack);
    stack = result.ruleStack;
    const actual = result.tokens
      .map((t) => ({
        start: t.startIndex,
        end: Math.min(line.length, t.endIndex),
        scope: t.scopes.at(-1),
      }))
      .filter((t) => t.end > t.start);
    assert.deepEqual(tokens[i], actual, line);
    assert.equal(tokens[i].map((t) => line.slice(t.start, t.end)).join(''), line);
  }
  return tokens;
}
test('VS Code manifest, syntax flags, editor configuration and snippets', () => {
  assert.equal(entry.language, 'kotlin');
  for (const ext of manifest.contributes.languages[0].extensions)
    assert.ok(isKotlin('build' + ext));
  assert.ok(!isKotlin('Read.kt.txt'));
  const config = JSON.parse(read('vscode/language-configuration.json'));
  assert.equal(config.comments.lineComment, '//');
  for (const exp of Object.values({ ...config.folding.markers, ...config.indentationRules }))
    new RegExp(exp);
  assert.ok(JSON.parse(read('vscode/snippets.json'))['Main function']);
});
test('VS Code Oniguruma and Web agree on Kotlin, KTS, escapes, nested templates, comments and CRLF', () => {
  for (const file of ['Review.kt', 'build.gradle.kts']) verify(read('examples/' + file, 'utf8'));
  const result = verify(
    [
      '#!/usr/bin/env kotlin',
      '/** @param a */ @field:JvmField val x=0xA_FuL',
      '/* one /* two */',
      'three */ fun `test me`() = "hi $name ${map { "${it}" }}"',
      'val example = """',
      '// still text',
      '"""',
      "val c = '\\n'",
    ].join('\r\n'),
  );
  assert.ok(result[1].some((t) => t.scope.startsWith('storage.type.annotation')));
  assert.ok(result[1].some((t) => t.scope.startsWith('constant.numeric')));
  assert.equal(result[3][0].scope, 'comment.block.kotlin');
  assert.ok(result[3].some((t) => t.scope.includes('quoted.kotlin')));
  assert.equal(result[5][0].scope, 'string.quoted.triple.kotlin');
  assert.ok(result[7].some((t) => t.scope.includes('escape')));
});
test('UTF-16 navigation offsets and independent revision state', () => {
  verify('/* unfinished');
  const line = 'val s = "😀" + 计算()';
  const [tokens] = verify(line);
  assert.equal(
    tokens.find((t) => t.scope === 'entity.name.function.kotlin').start,
    line.indexOf('计算'),
  );
  assert.equal(tokens[0].scope, 'storage.type.kotlin');
});
