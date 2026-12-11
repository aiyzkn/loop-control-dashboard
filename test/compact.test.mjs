// node --test test/  （タスクの表を詰める: PR の欄。20261211-dashboard-compact-rows）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compactPrs } from '../parse.js';

const pr = (n) => ({ url: `https://github.com/o/r/pull/${n}`, label: `o/r#${n}` });

test('compactPrs: マージ済み・閉じたものは行に出さず数える。読めていないものは出す', () => {
  const st = { 1: 'merged', 2: 'open', 3: 'closed' };
  const c = compactPrs([pr(1), pr(2), pr(3), pr(4)], (u) => st[u.split('/').pop()]);
  assert.deepEqual(c.shown.map((x) => x.label), ['o/r#2', 'o/r#4']);
  assert.equal(c.rest, 0);
  assert.equal(c.done, 2);
});

test('compactPrs: 上限を超えた分は rest に数える。空・状態の関数なしでも動く', () => {
  const c = compactPrs([pr(1), pr(2), pr(3)], undefined, 2);
  assert.equal(c.shown.length, 2);
  assert.equal(c.rest, 1);
  assert.equal(c.done, 0);
  assert.deepEqual(compactPrs(undefined), { shown: [], rest: 0, done: 0 });
});
