import test from 'node:test';
import assert from 'node:assert/strict';
import { bulkFront, bulkItems, commonValue } from '../edit.js';
import { parseFrontMatter, autoReloadHold } from '../parse.js';

const who = 'dashboard:tester', now = '2026-12-22T22:00:00+09:00';
const task = (id, over = {}) => {
  const fm = { id, title: id, status: 'ready', stage: 'propose', priority: 'normal', order: '20', assignee: 'any', claimed_by: '', paused: '', updated: 'x', ...over };
  return `---\n${Object.entries(fm).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}: ${v}`.trimEnd()).join('\n')}\n---\n\n# ${id}\n\n## ログ\n\n- t [x] 起票\n`;
};
const target = (id, over) => ({ path: `projects/a/tasks/${id}.md`, text: task(id, over) });

test('一括変更: 選んだ項目だけを書き、変わらないタスクは含めない', () => {
  const list = [target('t1'), target('t2', { priority: 'high', stage: 'merge' }), target('t3', { priority: 'high' })];
  const items = bulkItems(list, { priority: 'high', stage: '', assignee: '' }, { who, now });
  assert.deepEqual(items.map((i) => i.path), ['projects/a/tasks/t1.md']);
  const fm = parseFrontMatter(items[0].after);
  assert.equal(fm.priority, 'high'); assert.equal(fm.stage, 'propose'); assert.equal(fm.order, '20'); assert.equal(fm.updated, now);
  assert.match(items[0].after, /- 2026-12-22T22:00:00\+09:00 \[dashboard:tester\] priority: normal → high\n/);
});

test('一括変更: 複数の項目を 1 度に。何も選ばなければ空', () => {
  const list = [target('t1'), target('t2')];
  const items = bulkItems(list, { stage: 'merge', assignee: 'pc1-claude', status: 'draft' }, { who, now });
  assert.equal(items.length, 2);
  for (const i of items) { const fm = parseFrontMatter(i.after); assert.deepEqual([fm.stage, fm.assignee, fm.status, fm.priority], ['merge', 'pc1-claude', 'draft', 'normal']); }
  assert.deepEqual(bulkItems(list, {}, { who, now }), []);
});

test('一括変更: 一時停止は、付いている理由を消さず、キーの無いファイルに外す行を足さない', () => {
  assert.deepEqual(bulkFront({ paused: 'on' }, { paused: '予算の確認待ち' }), { paused: '予算の確認待ち' });
  assert.deepEqual(bulkFront({ paused: 'on' }, { paused: '' }), { paused: 'true' });
  assert.deepEqual(bulkFront({ paused: 'off' }, { paused: 'true' }), { paused: '' });
  assert.deepEqual(bulkItems([target('t1', { paused: undefined })], { paused: 'off' }, { who, now }), []);
});

test('一括変更: 知らない値は書かない', () => {
  assert.throws(() => bulkFront({ priority: 'top' }), /優先度/);
  assert.throws(() => bulkFront({ status: 'x' }), /状態/);
  assert.throws(() => bulkFront({ stage: 'x' }), /段階/);
});

test('一括変更: いまの値の要約と、選択中は自動の再読み込みを見送る', () => {
  assert.equal(commonValue([{ p: 'a' }, { p: 'a' }], (t) => t.p), 'a');
  assert.equal(commonValue([{ p: 'a' }, { p: 'b' }], (t) => t.p), null);
  assert.equal(autoReloadHold({ minutes: 1, loaded: true, now: 1e9, selecting: true }), 'selecting');
  assert.equal(autoReloadHold({ minutes: 1, loaded: true, now: 1e9, selecting: false }), '');
});
