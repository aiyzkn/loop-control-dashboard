// 依存（depends）とアーカイブ（archived/）。キットの AutoLoop.psm1 と同じ書式・判定（20261205-loop-control-archive-dependence）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDepends, dependsText, dependencyState, dependencyIndex, dependents, dependencyCycles, pickFiles, parseTask, taskReached } from '../parse.js';
import { tasksPathOf, applyTaskEdits } from '../edit.js';

test('depends: 日本語・英語・区切りを読み、読めない規則は errors', () => {
  const r = parseDepends('先行 全て 完了 → 開始: x-1, x-2 ; 後続 1 つでも 着手 -> 完了: y-1 ; へんな規則');
  assert.equal(r.rules.length, 2);
  assert.deepEqual(r.rules[0], { rel: 'pred', mode: 'all', on: 'done', do: 'start', ids: ['x-1', 'x-2'] });
  assert.deepEqual(r.rules[1], { rel: 'succ', mode: 'any', on: 'start', do: 'done', ids: ['y-1'] });
  assert.equal(r.errors.length, 1);
  assert.equal(parseDepends('pred any start -> done: a').rules[0].mode, 'any');
  assert.deepEqual(parseDepends(''), { rules: [], errors: [] });
});

test('depends: 書き戻すと同じ形（キットと同じ日本語の 1 行）', () => {
  const s = '先行 全て 完了 → 開始: x-1, x-2 ; 後続 1つでも 着手 → 完了: y-1';
  assert.equal(dependsText(parseDepends(s).rules), s);
  assert.equal(dependsText([{ rel: 'pred', mode: 'all', on: 'done', do: 'start', ids: [] }]), '');
});

test('依存の状態: 開始は満たすまで依存待ち、完了はすべて満たしたら doneReady', () => {
  const a = { id: 'a', status: 'ready' };
  const b = { id: 'b', status: 'ready', depends: '先行 全て 完了 → 開始: a, z' };
  const c = { id: 'c', status: 'ready', depends: '先行 1つでも 着手 → 完了: a, missing' };
  let idx = dependencyIndex([a, b, c], ['projects/p/archive/z.md']);
  let sb = dependencyState(b, idx);
  assert.equal(sb.startBlocked, true);
  assert.match(sb.notes[0], /未: a/);
  assert.equal(dependencyState(c, idx).doneReady, false);
  assert.match(dependencyState(c, idx).warnings.join(), /missing が見つからない/);
  a.status = 'doing';
  idx = dependencyIndex([a, b, c], ['projects/p/archive/z.md']);
  assert.equal(dependencyState(c, idx).doneReady, true);
  assert.equal(dependencyState(b, idx).startBlocked, true);
  a.status = 'done';
  idx = dependencyIndex([a, b, c], ['projects/p/archive/z.md']);
  assert.equal(dependencyState(b, idx).startBlocked, false);
});

test('着手・完了の判定: claimed_at があれば着手、archived は完了、dropped は満たさない', () => {
  assert.equal(taskReached({ status: 'ready', claimedAt: '2026-12-05T10:00:00+09:00' }, 'start'), true);
  assert.equal(taskReached({ status: 'archived' }, 'done'), true);
  assert.equal(taskReached({ status: 'dropped' }, 'done'), false);
  const idx = dependencyIndex([{ id: 'd', status: 'dropped' }], [], ['projects/p/archived/old.md']);
  assert.equal(idx.get('old').status, 'archived');
  const s = dependencyState({ id: 'x', depends: '先行 全て 完了 → 開始: d, old' }, idx);
  assert.equal(s.startBlocked, true);
  assert.match(s.warnings.join(), /取りやめ/);
});

test('逆向きの関係と循環', () => {
  const ts = [
    { id: 'c-1', depends: '先行 全て 完了 → 開始: c-2' },
    { id: 'c-2', depends: '先行 全て 完了 → 開始: c-1' },
    { id: 'c-3', depends: '後続 全て 着手 → 完了: c-1' },
  ];
  const rev = dependents(ts);
  assert.equal(rev.get('c-1').length, 2);
  const cy = dependencyCycles(ts);
  assert.equal(cy.length, 1);
  assert.match(cy[0], /c-1/);
  assert.doesNotMatch(cy[0], /c-3/);
});

test('archived/ のファイルは完了の数に入れず、別に数える。読むと aged・保管済み', () => {
  const f = pickFiles([
    { type: 'blob', path: 'projects/p/tasks/t1.md' },
    { type: 'blob', path: 'projects/p/archive/t2.md' },
    { type: 'blob', path: 'projects/p/archived/t3.md' },
  ]);
  assert.deepEqual(f.archived, ['projects/p/archive/t2.md']);
  assert.deepEqual(f.aged, ['projects/p/archived/t3.md']);
  const t = parseTask('projects/p/archived/t3.md', '---\nstatus: archived\ndepends: 先行 全て 完了 → 開始: t1\n---\n# x\n');
  assert.equal(t.archived, true);
  assert.equal(t.aged, true);
  assert.equal(t.status, 'archived');
  assert.match(t.depends, /先行/);
});

test('戻す: archived/ からも tasks/ に戻せる', () => {
  assert.equal(tasksPathOf('projects/p/archived/t3.md'), 'projects/p/tasks/t3.md');
  assert.equal(tasksPathOf('projects/p/archive/t2.md'), 'projects/p/tasks/t2.md');
  assert.throws(() => tasksPathOf('projects/p/tasks/t1.md'));
});

test('書き換え: depends を先頭に書き、空にすれば値を消す', () => {
  const text = '---\nstatus: ready\ndepends:\n---\n# x\n\n## ログ\n';
  const r = applyTaskEdits(text, { front: { depends: '先行 全て 完了 → 開始: a' } }, { who: 'u', now: '2026-12-05T21:00:00+09:00' });
  assert.match(r.text, /^depends: "先行 全て 完了 → 開始: a"$/m);   // 「: 」を含むので囲む
  assert.equal(parseTask('projects/p/tasks/x.md', r.text).depends, '先行 全て 完了 → 開始: a');
  const r2 = applyTaskEdits(r.text, { front: { depends: '' } }, { who: 'u', now: '2026-12-05T21:00:00+09:00' });
  assert.match(r2.text, /^depends:$/m);
});
