// 20261219-dashboard-answer-conflict: 見出しの形の質問、回答の行の位置、競合のときの当て直し
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseQuestions } from '../parse.js';
import { setAnswer, applyTaskEdits, rebaseTaskEdits } from '../edit.js';

const HEADING = `---
status: waiting
priority: normal
---

## 利用者への質問と回答

<!-- コメント -->

### Q1（2026-12-19）どれを足しますか

推奨は A〜C です。

- A. 読み込み
- B. パーマリンク

### Q2（2026-12-19）公開の URL

回答: 公開しました

- 指示（2026-12-19、dashboard:x）: ほかの指示

## 決定事項
`;

test('見出しの形（### Q1）の質問を読む。字下げの無い「回答:」も回答とみなす', () => {
  const qs = parseQuestions(HEADING);
  assert.deepEqual(qs.map((q) => q.id), ['Q1', 'Q2']);
  assert.equal(qs[0].question, 'どれを足しますか');
  assert.equal(qs[0].answer, '');
  assert.deepEqual(qs[0].details, ['推奨は A〜C です。', 'A. 読み込み', 'B. パーマリンク']);
  assert.equal(qs[1].answer, '公開しました');
});

test('見出しの形で回答の行が無ければ、質問の本文の後ろに足す', () => {
  const out = setAnswer(HEADING, 'Q1', 'すべて');
  const lines = out.split('\n');
  const i = lines.indexOf('  - 回答: すべて');
  assert.ok(i > 0);
  assert.equal(lines[i - 1], '- B. パーマリンク');
  assert.equal(parseQuestions(out)[0].answer, 'すべて');
  assert.equal(parseQuestions(out)[1].answer, '公開しました');
});

test('箇条書きの形でも、回答の行は字下げの行の後ろに足す（answer.ps1 と同じ位置）', () => {
  const text = '## 利用者への質問と回答\n\n- Q1（2026-12-19、a）: どれ？\n  - A. こちら\n  - B. あちら\n- Q2: 次\n  - 回答: 済み\n';
  const out = setAnswer(text, 'Q1', 'A');
  assert.match(out, /  - B\. あちら\n  - 回答: A\n- Q2/);
});

test('回答がそろうと doing に戻す（見出しの形でも）', () => {
  const r = applyTaskEdits(HEADING, { answers: { Q1: 'すべて' } }, { who: 'dashboard:t', now: '2026-12-19T10:00:00+09:00' });
  assert.match(r.text, /^status: doing$/m);
});

test('競合の当て直し: 利用者が変えた項目と回答だけを、最新の内容に当てる', () => {
  const original = HEADING;
  // 読んだ後に、エージェントが priority を変え、ログを足した
  const latest = HEADING.replace('priority: normal', 'priority: high') + '\n## ログ\n\n- 2026-12-19T09:59:00+09:00 [agent] checkpoint\n';
  // 画面の先頭の項目は、読んだ時点の値（priority: normal）のまま、status だけ利用者が変えた
  const edits = { front: { priority: 'normal', status: 'blocked' }, answers: { Q1: 'すべて' } };
  const r = rebaseTaskEdits(original, latest, edits, { who: 'dashboard:t', now: '2026-12-19T10:00:00+09:00' });
  assert.ok(r.changed);
  assert.match(r.text, /^priority: high$/m);   // エージェントの変更を戻さない
  assert.match(r.text, /^status: blocked$/m);  // 利用者の変更は当てる
  assert.match(r.text, /\[agent\] checkpoint/);
  assert.equal(parseQuestions(r.text)[0].answer, 'すべて');
});

// 20261219-computer-use-setting: computer_use のフラグ
import { parseTask } from '../parse.js';
import { flagFront } from '../edit.js';

test('computer_use: 読み取りと、書き換えの画面の付け外し', () => {
  const t = parseTask('projects/x/tasks/20261219-a.md', '---\nid: 20261219-a\nstatus: ready\ncomputer_use: true\n---\n# a\n');
  assert.equal(t.computerUse, true);
  assert.deepEqual(flagFront({ computer_use: undefined }, { paused: false, keepSession: false, computerUse: true }).computer_use, 'true');
  assert.equal(flagFront({ computer_use: 'true' }, { paused: false, keepSession: false, computerUse: false }).computer_use, '');
  assert.equal('computer_use' in flagFront({}, { paused: false, keepSession: false }), false);
});
