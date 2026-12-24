import test from 'node:test';
import assert from 'node:assert/strict';
import { pickAnchor, anchorDelta } from '../viewstate.js';

const at = (tops) => tops.map(([key, top, bottom]) => ({ key, top, bottom }));

test('見ている位置: 上の帯の下に掛かっている区画を覚え、上の高さが変わっても同じ所に戻す', () => {
  const before = at([['flow', -500, -100], ['tasks', -100, 600], ['prs', 600, 900]]);
  const a = pickAnchor(before, 700, 60);
  assert.deepEqual(a, { key: 'tasks', top: -100, y: 700 });
  // 上の区画が 300px 縮んだ
  assert.equal(anchorDelta(a, at([['tasks', -400, 300]]), 700), -300);
  // 区画が無くなったら scrollY に戻す
  assert.equal(anchorDelta(a, at([['prs', 0, 10]]), 200), 500);
});

test('見ている位置: いちばん上では区画に合わせない', () => {
  const a = pickAnchor(at([['flow', 120, 400]]), 0, 60);
  assert.equal(a.key, '');
  assert.equal(anchorDelta(a, at([['flow', 200, 400]]), 0), 0);
});
