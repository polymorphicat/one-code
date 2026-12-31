export type Source = {
  documentKey: string;
  contentVersion: string;
  side: 'base' | 'head' | 'full';
};
export type Point = { line: number; character: number };
export type Intent = 'definition' | 'references';
export type Query = Source & {
  range: { start: Point; end: Point };
  intent: Intent;
};
export function symbolQuery(
  source: Source,
  line: number,
  character: number,
  word: string,
  intent: Intent,
): Query {
  if (
    !word ||
    /[\r\n]/.test(word) ||
    ![line, character].every((n) => Number.isSafeInteger(n) && n >= 0)
  )
    throw RangeError('Invalid symbol range');
  const { documentKey, contentVersion, side } = source;
  return {
    documentKey,
    contentVersion,
    side,
    intent,
    range: {
      start: { line, character },
      end: { line, character: character + word.length },
    },
  };
}
// One instance per view. Invalidate on changes to document, authority or revision.
export function navigation<T>(
  resolve: (q: Query, signal: AbortSignal) => Promise<T>,
) {
  let active: AbortController | undefined;
  function cancel() {
    active?.abort();
    active = undefined;
  }
  async function request(q: Query) {
    cancel();
    const current = (active = new AbortController());
    try {
      const result = await resolve(q, current.signal);
      if (active === current) return result;
    } catch (error) {
      if (active === current) throw error;
    } finally {
      if (active === current) active = undefined;
    }
  }
  return { request, cancel };
}
export function withinSyntaxBudget(text: string) {
  return (
    text.length <= 300000 &&
    !text.split('\n').some((line) => line.length > 5000) &&
    text.split('\n', 10001).length <= 10000
  );
}
