import test from 'node:test';
import assert from 'node:assert/strict';
import { navigation, symbolQuery, withinSyntaxBudget } from '../dist/index.js';
test('aborted versions never publish late successes or failures', async () => {
  const pending = [];
  const nav = navigation(
    (q, signal) =>
      new Promise((resolve, reject) =>
        pending.push({ signal, resolve, reject }),
      ),
  );
  const query = symbolQuery(
    { documentKey: 'file', contentVersion: '1', side: 'base' },
    2,
    7,
    '𐐀名',
    'definition',
  );
  assert.equal(query.range.end.character, 10);
  const old = nav.request(query);
  const next = nav.request({ ...query, contentVersion: '2', side: 'head' });
  assert.ok(pending[0].signal.aborted);
  pending[1].resolve(2);
  pending[0].resolve(1);
  assert.deepEqual(await Promise.all([old, next]), [undefined, 2]);
  const revoked = nav.request(query);
  nav.cancel();
  pending[2].reject(Error('revoked'));
  assert.equal(await revoked, undefined);
});
test('large, long or excessively many lines degrade before tokenization', () => {
  assert.ok(withinSyntaxBudget('hello'));
  for (const value of [
    'a'.repeat(5001),
    '\n'.repeat(10000),
    ('a'.repeat(100) + '\n').repeat(3000),
  ])
    assert.equal(withinSyntaxBudget(value), false);
});
