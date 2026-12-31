import { INITIAL, Registry, type IRawGrammar } from '@shikijs/vscode-textmate';
import { createJavaScriptRegexEngine } from '@shikijs/engine-javascript';
import syntax from '../vscode/syntaxes/kotlin.tmLanguage.json' with { type: 'json' };

export type Token = {
  /** Zero-based UTF-16 offsets within one line, end exclusive. */
  start: number;
  end: number;
  scope: string;
};
export const isKotlin = (path: string) => /\.kts?$/i.test(path);

function compile() {
  const engine = createJavaScriptRegexEngine();
  const registry = new Registry({
    onigLib: { createOnigScanner: engine.createScanner, createOnigString: engine.createString },
    loadGrammar: (name) => (name === syntax.scopeName ? (syntax as unknown as IRawGrammar) : null),
  });
  return registry.loadGrammar(syntax.scopeName)!;
}
let grammar: ReturnType<typeof compile> | undefined;

/** Start each snapshot with a fresh stack. Never concatenate old and new diff lines. */
export function tokenizeKotlin(source: string): Token[][] {
  grammar ??= compile();
  let state = INITIAL;
  return source.split('\n').map((line) => {
    const result = grammar!.tokenizeLine(line, state);
    state = result.ruleStack;
    return result.tokens.flatMap((t) => {
      const end = Math.min(line.length, t.endIndex);
      return t.startIndex >= end ? [] : [{ start: t.startIndex, end, scope: t.scopes.at(-1)! }];
    });
  });
}
export * from './review.js';
