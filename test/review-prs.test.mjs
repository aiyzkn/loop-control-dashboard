// node --test test/  （マージ待ちのタスクの「マージする PR」と、PR への一言）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTask, reviewPrItems, taskPhase } from '../parse.js';
import { withPrNotes, applyTaskEdits, rebaseTaskEdits, saysMerged, mergeReported } from '../edit.js';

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

test('prMergeOrder: base が基準ブランチならいま、前の PR の上に積んであれば後で、前が済んだのに base が残れば付け替え待ち', async () => {
  const { prMergeOrder } = await import('../parse.js');
  const m3 = { label: 'b#7', state: 'open', base: 'main', head: 'm3', defaultBranch: 'main' };
  const m4 = { label: 'b#8', state: 'open', base: 'm3', head: 'm4', defaultBranch: 'main' };
  const m5 = { label: 'b#9', state: 'open', base: 'm4', head: 'm5', defaultBranch: 'main' };
  const all = [m3, m4, m5];
  assert.deepEqual(prMergeOrder(m3, all), { kind: 'now' });
  assert.deepEqual(prMergeOrder(m4, all), { kind: 'after', dep: 'b#7', base: 'm3', defaultBranch: 'main' });
  assert.equal(prMergeOrder(m5, all).dep, 'b#8');
  // #7 がマージされたが、#8 の base は m3 のまま → 付け替え待ち
  const merged = [{ ...m3, state: 'merged' }, m4, m5];
  assert.deepEqual(prMergeOrder(m4, merged), { kind: 'retarget', dep: 'b#7', base: 'm3', defaultBranch: 'main' });
  // 前の PR がタスクに無い・まだ読めていない → 付け替え待ち（dep は空）
  assert.equal(prMergeOrder(m4, [m4]).kind, 'retarget');
  assert.equal(prMergeOrder(m4, [{ ...m3, state: 'unknown' }, m4]).dep, '');
  // 開いていない・base が分からない
  assert.equal(prMergeOrder({ ...m3, state: 'merged' }, all), null);
  assert.equal(prMergeOrder({ ...m3, state: 'unknown' }, all), null);
  assert.deepEqual(prMergeOrder({ label: 'x', state: 'open' }, []), { kind: 'now' });
});

test('mergeVerdict: base が基準ブランチでない（積み重ねた）PR はマージさせない', async () => {
  const { mergeVerdict } = await import('../edit.js');
  const pr = { state: 'open', merged: false, draft: false, mergeable: true, mergeable_state: 'clean' };
  const on = (ref) => ({ ...pr, base: { ref, repo: { default_branch: 'main' } } });
  assert.equal(mergeVerdict(on('main'), null).ok, true);
  const v = mergeVerdict(on('loop/x/m3'), null);
  assert.equal(v.ok, false);
  assert.match(v.reasons[0], /loop\/x\/m3/);
  assert.match(v.reasons[0], /main に入りません/);
});

test('saysMerged: マージ済みの報告だけを拾い、予定・条件・否定は拾わない', () => {
  for (const s of ['マージしました。', 'マージしました', 'マージ済みです', 'マージ済', '#7 をマージした。', 'マージ完了', 'マージしました。README も直してください', 'merged']) assert.equal(saysMerged(s), true, s);
  for (const s of ['', null, 'マージしてください', 'マージしたら教えて', 'マージしましたら連絡します', 'まだマージしていません', 'マージしていません', 'マージ済みではありません', '後でマージします', 'マージ済みですか？', '未マージです', 'README を直してください']) assert.equal(saysMerged(s), false, String(s));
});

test('mergeReported: 残りの全部に報告があるときだけ。状態を読めて開いているものがあれば、報告より実物を信じる', () => {
  const gl = (text = '') => ({ state: 'open', readable: false, text });
  assert.equal(mergeReported([gl('マージしました。'), gl('マージしました。')]), true);
  assert.equal(mergeReported([gl('マージしました。'), gl()]), false);
  assert.equal(mergeReported([gl(), gl()], 'マージしました'), true);
  assert.equal(mergeReported([{ state: 'merged', readable: true, text: '' }, gl('マージしました')]), true);
  assert.equal(mergeReported([{ state: 'open', readable: true, text: 'マージしました' }]), false);
  assert.equal(mergeReported([{ state: 'open', readable: true, text: '' }, gl('マージしました')], 'マージしました'), false);
  assert.equal(mergeReported([gl(), gl()]), false);
  assert.equal(mergeReported([], 'マージしました'), true);   // PR の URL の無いタスク
});

test('マージ済みの報告: 指示を残し、同じ書き換えで doing に戻す。表示は「マージ済み・Claude 確認待ち」', () => {
  const o = { who: 'dashboard:x', now: '2026-12-23T09:00:00+09:00' };
  const text = taskText('review').replace('status: review', 'status: review\nclaimed_by: pc1-claude');
  for (const log of ['', 'メモ']) {
    const e = { instruction: 'マージしました。', mergeReport: true, log };
    for (const r of [applyTaskEdits(text, e, o), rebaseTaskEdits(text, text, e, o)]) {
      const t = parseTask('projects/p/tasks/20261203-demo.md', r.text);
      assert.equal(t.status, 'doing');
      assert.match(r.text, /- 指示（2026-12-23、dashboard:x）: マージしました。/);
      assert.equal(taskPhase(t), 'merged', r.text);
    }
  }
  // マージ待ち・判断待ち以外の状態は変えない
  assert.match(applyTaskEdits(text.replace('status: review', 'status: blocked'), { instruction: 'マージしました。', mergeReport: true }, o).text, /status: blocked/);
});

test('taskPhase: PC の見回りがマージを検知して doing に戻したものは「マージ済み・Claude 確認待ち」', () => {
  const text = taskText('doing').replace('status: doing', 'status: doing\nclaimed_by: pc1-claude');
  const seen = `${text}- 2026-12-23T09:00:00+09:00 [pc1-claude] マージ済みを確認（見回り。1 件: https://gitlab.com/g/r/-/merge_requests/2）。status: review → doing\n`;
  assert.equal(taskPhase(parseTask('projects/p/tasks/20261203-demo.md', seen)), 'merged');
  assert.equal(taskPhase(parseTask('projects/p/tasks/20261203-demo.md', seen), new Set(['20261203-demo'])), 'running');
  assert.equal(taskPhase(parseTask('projects/p/tasks/20261203-demo.md', `${seen}- 2026-12-23T09:05:00+09:00 [pc1-claude] claim\n`)), 'doing');
});
