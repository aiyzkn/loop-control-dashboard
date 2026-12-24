import test from 'node:test';
import assert from 'node:assert/strict';
import { taskStage, mergeQueue, mergeStep, currentItem, userWaits, afterMergeGuide, afterMergeStatus, TASK_STAGES, MERGE_STEPS } from '../flow.js';

const T = (o) => ({ status: 'doing', priority: 'normal', order: null, created: '2026-12-01T00:00:00+09:00', ...o });

test('taskStage: 状態ごとの段', () => {
  assert.equal(TASK_STAGES.length, 5);
  assert.deepEqual(taskStage(T({ status: 'ready' }), 'ready'), { index: 0, tag: '' });
  assert.deepEqual(taskStage(T({ status: 'draft' }), 'draft'), { index: 0, tag: '下書き' });
  assert.deepEqual(taskStage(T({ status: 'doing' }), 'doing'), { index: 1, tag: '' });
  assert.deepEqual(taskStage(T({ status: 'doing' }), 'running'), { index: 1, tag: '' });
  assert.deepEqual(taskStage(T({ status: 'waiting' }), 'wait-answer'), { index: 1, tag: '判断待ち' });
  assert.deepEqual(taskStage(T({ status: 'waiting' }), 'wait-answer', true), { index: 2, tag: '判断待ち' });
  assert.deepEqual(taskStage(T({ status: 'blocked' }), 'blocked'), { index: 1, tag: '停止' });
  assert.deepEqual(taskStage(T({ status: 'review' }), 'review', true), { index: 2, tag: '' });
  assert.deepEqual(taskStage(T({ status: 'review' }), 'merged', true), { index: 3, tag: '' });
  assert.deepEqual(taskStage(T({ status: 'doing' }), 'merged', true), { index: 3, tag: '' });
  assert.deepEqual(taskStage(T({ status: 'done' }), 'done'), { index: 4, tag: '' });
  assert.deepEqual(taskStage(T({ status: 'dropped' }), 'dropped'), { index: 4, tag: '取りやめ' });
});

test('mergeQueue: 案件を横断して優先度 → order → 古い順、マージ済み・閉じたものを除く', () => {
  const a = T({ id: 'a', status: 'review', priority: 'normal', created: '2026-12-01' });
  const b = T({ id: 'b', status: 'review', priority: 'high', created: '2026-12-03' });
  const c = T({ id: 'c', status: 'review', priority: 'high', order: 1, created: '2026-12-04' });
  const d = T({ id: 'd', status: 'doing' });
  const e = T({ id: 'e', status: 'review', prsFinished: true });
  const prs = { a: [{ url: 'u/a1', label: 'a#1' }, { url: 'u/a2', label: 'a#2' }], b: [{ url: 'u/b1', label: 'b#1' }], c: [{ url: 'u/c1', label: 'c#1' }], d: [{ url: 'u/d1', label: 'd#1' }], e: [{ url: 'u/e1', label: 'e#1' }] };
  const states = new Map([['u/a2', 'merged'], ['u/b1', 'open']]);
  const q = mergeQueue([a, b, c, d, e], (t) => prs[t.id], states);
  assert.deepEqual(q.map((x) => x.label), ['c#1', 'b#1', 'a#1']);
  assert.equal(q[1].state, 'open');
  assert.equal(q[0].state, 'unknown');
});

test('mergeStep と currentItem', () => {
  assert.equal(MERGE_STEPS.length, 4);
  assert.equal(mergeStep({}), 0);
  assert.equal(mergeStep({ reviewed: true }), 1);
  assert.equal(mergeStep({ reviewed: true, approved: true }), 2);
  assert.equal(mergeStep({ merged: true }), 3);
  const q = [{ url: 'x' }, { url: 'y' }];
  assert.equal(currentItem(q, 'y').url, 'y');
  assert.equal(currentItem(q, 'z').url, 'x');
  assert.equal(currentItem([], 'x'), null);
});

test('userWaits: 利用者の番だけを、待ちの長い順に', () => {
  const now = Date.parse('2026-12-10T00:00:00Z');
  const rows = userWaits([
    T({ id: 'w', status: 'waiting', updated: '2026-12-08T00:00:00Z' }),
    T({ id: 'r', status: 'review', updated: '2026-12-05T00:00:00Z' }),
    T({ id: 'd', status: 'doing', updated: '2026-12-01T00:00:00Z' }),
    T({ id: 'n', status: 'review', updated: '', heartbeatAt: '', claimedAt: '', created: '' }),
  ], now);
  assert.deepEqual(rows.map((x) => x.task.id), ['r', 'w']);
  assert.equal(Math.round(rows[0].days), 5);
});

test('mergeQueue: このタブでマージして doing に戻ったタスクは、開いている PR が残っていれば順番待ちに残す', () => {
  const a = T({ id: 'a', status: 'doing' });
  const b = T({ id: 'b', status: 'doing' });
  const prs = { a: [{ url: 'u/1', label: '#1' }, { url: 'u/2', label: '#2' }, { url: 'u/3', label: '#3' }], b: [{ url: 'u/4', label: '#4' }] };
  const states = new Map([['u/1', 'merged'], ['u/2', 'open'], ['u/4', 'open']]);
  assert.deepEqual(mergeQueue([a, b], (t) => prs[t.id], states, new Set(['a'])).map((x) => x.label), ['#2']);
  assert.deepEqual(mergeQueue([a, b], (t) => prs[t.id], states), []);
});

test('afterMergeGuide: 利用者の操作と Claude の動き', () => {
  const all = afterMergeGuide({ logged: 'ok', siblings: [], rest: 0 });
  assert.equal(all.finished, true);
  assert.match(all.yours, /閉じてかまいません/);
  assert.match(all.claude, /「作業中」に戻しました/);
  const next = afterMergeGuide({ logged: 'ok', siblings: [], rest: 2 });
  assert.equal(next.finished, false);
  assert.match(next.yours, /あと 2 件/);
  const sib = afterMergeGuide({ logged: 'ok', siblings: ['app#2'], rest: 3 });
  assert.match(sib.yours, /同じタスクの PR があと 1 件あります（app#2）/);
  assert.match(sib.claude, /残りの PR もマージされたら/);
  assert.match(afterMergeGuide({ logged: 'unlogged' }).claude, /見回りが 10 分ほどで/);
  assert.match(afterMergeGuide({ logged: 'notask' }).claude, /作業はありません/);
});

test('afterMergeStatus: 操作が要るのは判断待ちと停止だけ', () => {
  for (const p of ['merged', 'confirm', 'doing', 'running', 'done', 'archived', 'review', 'dropped']) assert.equal(afterMergeStatus(p).action, false, p);
  for (const p of ['wait-answer', 'wait-command', 'blocked']) assert.equal(afterMergeStatus(p).action, true, p);
  assert.equal(afterMergeStatus('done').label, '完了');
});
