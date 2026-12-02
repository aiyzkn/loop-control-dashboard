// node --test test/  （マージ待ちのタスクの「マージする PR」と、PR への一言）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTask, reviewPrItems } from '../parse.js';
import { withPrNotes, applyTaskEdits } from '../edit.js';

const taskText = (status) => `---
id: 20261203-demo
status: ${status}
updated: 2026-12-03T00:00:00+09:00
---

# demo

## 利用者への質問と回答

## 現在地

- 進行中: #7 のマージ待ち

## 成果物

- PR https://github.com/a/b/pull/6 （マージ待ち）
- PR https://github.com/a/b/pull/5 （マージ済み）

## ログ

- 2026-12-03T00:00:00+09:00 [x] 起票
`;
const repos = [{ host: 'github.com', repo: 'a/b', url: 'https://github.com/a/b' }];

test('reviewPrItems: マージ待ち（review）のときだけ、成果物・現在地の PR を出す', () => {
  const t = parseTask('projects/p/tasks/20261203-demo.md', taskText('review'));
  const items = reviewPrItems(t, repos);
  assert.deepEqual(items.map((x) => x.url).sort(), ['https://github.com/a/b/pull/5', 'https://github.com/a/b/pull/6', 'https://github.com/a/b/pull/7']);
  assert.ok(items.every((x) => x.state === 'unknown'));
  for (const s of ['doing', 'waiting', 'done']) assert.deepEqual(reviewPrItems(parseTask('projects/p/tasks/20261203-demo.md', taskText(s)), repos), [], s);
  assert.deepEqual(reviewPrItems(null), []);
});

test('reviewPrItems: マージ済み・閉じたものは後ろへ（ほかは書かれた順のまま）', () => {
  const t = parseTask('projects/p/tasks/20261203-demo.md', taskText('review'));
  const before = reviewPrItems(t, repos).map((x) => x.url);
  const states = new Map([[before[0], 'merged']]);
  const after = reviewPrItems(t, repos, states);
  assert.equal(after[after.length - 1].url, before[0]);
  assert.equal(after[after.length - 1].state, 'merged');
  assert.deepEqual(after.slice(0, -1).map((x) => x.url), before.slice(1));
});

test('withPrNotes: 空の一言は足さず、指示の後ろに 1 行ずつ添える', () => {
  assert.equal(withPrNotes('', []), '');
  assert.equal(withPrNotes('  ', [{ label: 'b#6', url: 'https://github.com/a/b/pull/6', text: ' ' }]), '');
  assert.equal(withPrNotes('先に #6', [{ label: 'b#6', url: 'https://github.com/a/b/pull/6', text: 'マージしました\n念のため' }, { label: 'b#7', url: 'u', text: '' }]),
    '先に #6\nb#6（https://github.com/a/b/pull/6）について: マージしました 念のため');
});

test('一言だけ書いたときも、指示として「利用者への質問と回答」に残り、状態は変えない', () => {
  const text = taskText('review');
  const r = applyTaskEdits(text, { instruction: withPrNotes('', [{ label: 'b#6', url: 'https://github.com/a/b/pull/6', text: 'マージしました' }]) }, { who: 'dashboard:x', now: '2026-12-03T09:00:00+09:00' });
  assert.ok(r.changed);
  assert.match(r.text, /- 指示（2026-12-03、dashboard:x）: b#6（https:\/\/github\.com\/a\/b\/pull\/6）について: マージしました/);
  assert.match(r.text, /^status: review$/m);
});
