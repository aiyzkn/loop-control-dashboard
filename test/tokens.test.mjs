import test from 'node:test';
import assert from 'node:assert/strict';
import { TOKENS_KEY, LEGACY_KEYS, cleanTokens, loadTokens, saveTokens, clearTokens } from '../tokens.js';

const storage = (init = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m };
};

test('トークン: 空欄と重なりを除き、順を保つ', () => {
  assert.deepEqual(cleanTokens([' b ', '', 'a', 'b', null]), ['b', 'a']);
  assert.deepEqual(cleanTokens('x'), []);
});

test('トークン: 適用で localStorage に配列で保存し、以前の置き場所は消す', () => {
  const local = storage({ [LEGACY_KEYS[0]]: 'old' });
  const session = storage({ [LEGACY_KEYS[1]]: 'old2' });
  assert.equal(saveTokens(local, session, ['a', 'b', 'c']), true);
  assert.deepEqual(loadTokens(local, session), ['a', 'b', 'c']);
  assert.deepEqual([...local.m.keys()], [TOKENS_KEY]);
  assert.equal(session.m.size, 0);
  clearTokens(local, session);
  assert.deepEqual(loadTokens(local, session), []);
});

test('トークン: 以前の版の保存を読む（書き換えない）。主が無ければ使わない', () => {
  const local = storage({ [LEGACY_KEYS[0]]: 'main' });
  const session = storage({ [LEGACY_KEYS[1]]: 'alt' });
  assert.deepEqual(loadTokens(local, session), ['main', 'alt']);
  assert.equal(local.m.has(TOKENS_KEY), false);
  assert.deepEqual(loadTokens(storage({ [LEGACY_KEYS[1]]: 'alt' }), storage()), []);
});

test('トークン: 壊れた値・保存できない環境', () => {
  assert.deepEqual(loadTokens(storage({ [TOKENS_KEY]: '{' }), storage()), []);
  const full = { getItem: () => null, setItem: () => { throw new Error('quota'); }, removeItem: () => {} };
  assert.equal(saveTokens(full, storage(), ['a']), false);
});
