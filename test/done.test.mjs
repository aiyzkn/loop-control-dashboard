import test from 'node:test';
import assert from 'node:assert/strict';
import { doneTime, filterDone, groupByDay, blobsQuery, blobsResult } from '../done.js';

const T = (o) => ({ id: 'x', title: '', project: 'p', refsText: '', created: '2026-12-01T00:00:00+09:00', updated: '', ...o });

test('doneTime: updated を使い、無ければ created、どちらも読めなければ 0', () => {
  assert.equal(doneTime(T({ updated: '2026-12-02T00:00:00Z' })), Date.parse('2026-12-02T00:00:00Z'));
  assert.equal(doneTime(T({})), Date.parse('2026-12-01T00:00:00+09:00'));
  assert.equal(doneTime({}), 0);
});

test('filterDone: 起票日ではなく完了の新しい順。検索は全部の語を含むもの', () => {
  const a = T({ id: '20261101-old', title: 'ＡＢＣ の件', updated: '2026-12-05T00:00:00Z' });
  const b = T({ id: '20261203-new', title: '別の件', project: 'q', updated: '2026-12-04T00:00:00Z', refsText: 'https://github.com/o/r/pull/12' });
  assert.deepEqual(filterDone([b, a]).map((t) => t.id), ['20261101-old', '20261203-new']);
  assert.deepEqual(filterDone([a, b], { q: 'abc 件' }).map((t) => t.id), ['20261101-old']);
  assert.deepEqual(filterDone([a, b], { q: 'pull/12' }).map((t) => t.id), ['20261203-new']);
  assert.deepEqual(filterDone([a, b], { project: 'q' }).map((t) => t.id), ['20261203-new']);
  assert.deepEqual(filterDone([a, b], { q: 'abc', project: 'q' }), []);
});

test('groupByDay: 今日・昨日・日付なし', () => {
  const now = new Date(2026, 11, 24, 12).getTime();
  const at = (d, h) => new Date(2026, 11, d, h).toISOString();
  const g = groupByDay([T({ updated: at(24, 9) }), T({ updated: at(24, 1) }), T({ updated: at(23, 9) }), T({ updated: at(20, 9) }), { id: 'n' }], now);
  assert.deepEqual(g.map((x) => [x.label, x.rows.length]), [['今日（2026-12-24）', 2], ['昨日（2026-12-23）', 1], ['2026-12-20', 1], ['日付なし', 1]]);
});

test('blobsQuery・blobsResult: sha だけを受け付け、切れた本文は null', () => {
  const o = ['a'.repeat(40), 'b'.repeat(40), 'c'.repeat(40)];
  assert.match(blobsQuery(o), /b1:object\(oid:"b{40}"\)/);
  assert.throws(() => blobsQuery(['x"){id}']));
  assert.deepEqual(blobsResult({ b0: { text: 'T', isTruncated: false }, b1: { text: 'U', isTruncated: true }, b2: null }, o), ['T', null, null]);
  assert.deepEqual(blobsResult(null, o), [null, null, null]);
});
