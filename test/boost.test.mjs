import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseBoost } from '../parse.js';
import { BOOST_PATH, boostFile } from '../edit.js';

test('並列数: 中身と場所はキットの boost.ps1 と同じ', () => {
  assert.equal(BOOST_PATH, 'state/boost.json');
  const j = JSON.parse(boostFile({ until: new Date(2026, 11, 31), sessions: '3', by: 'dashboard:me', reason: 'a\nb', now: 'T' }));
  assert.deepEqual(Object.keys(j), ['until', 'sessions', 'by', 'reason', 'setAt']);
  assert.equal(j.sessions, 3);
  assert.ok(!j.reason.includes('\n'));
  for (const n of [1, 5, 'x']) assert.throws(() => boostFile({ until: new Date(), sessions: n, by: 'a' }));
  assert.throws(() => boostFile({ until: 'x', sessions: 2, by: 'a' }));
});

test('並列数: 期限が無い・過ぎた・読めないときは上げない。4 本まで', () => {
  const now = Date.parse('2026-12-24T10:00:00+09:00');
  const p = (o) => parseBoost(typeof o === 'string' ? o : JSON.stringify(o), now);
  const on = p({ until: '2026-12-25T00:00:00+09:00', sessions: 3 });
  assert.equal(on.active, true); assert.equal(on.sessions, 3);
  assert.equal(p({ until: '2026-12-25T00:00:00+09:00', sessions: 99 }).sessions, 4);
  assert.equal(p({ until: '2026-12-24T09:00:00+09:00', sessions: 3 }).expired, true);
  for (const x of ['', '壊れた', { until: '', sessions: 3 }, { until: 'いつか', sessions: 3 }, { until: '2026-12-25T00:00:00+09:00' }, { until: '2026-12-25T00:00:00+09:00', sessions: 'x' }, { until: '2026-12-25T00:00:00+09:00', sessions: 1 }]) {
    assert.equal(p(x).active, false); assert.equal(p(x).sessions, 1);
  }
});
