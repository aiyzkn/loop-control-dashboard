// 流れの表示（ビジネス プロセス フローのような段の帯）とマージの順番待ちの計算。DOM を使わない（試験できるように）
import { priorityRank, compareInPriority } from './parse.js';

// タスクの段（起票から完了まで）。index は今いる段、tag は段の上に添える印（判断待ち・停止など）
export const TASK_STAGES = ['起票', '実装', 'レビュー', 'マージ', '完了'];
const STAGE_HINT = [
  '着手を待っている（下書き・Claude 着手待ち）',
  'Claude が作業している（判断待ち・停止を含む）',
  'PR を出して、利用者のレビューとマージを待っている',
  'マージ済み。Claude が残りを確認して完了にするのを待っている',
  '完了・取りやめ・アーカイブ',
];
export function stageHint(i) { return STAGE_HINT[i] || ''; }

// phase は parse.js の taskPhase の値。hasPr = タスクに PR / MR が書かれているか
export function taskStage(t, phase, hasPr = false) {
  const s = t.status;
  if (s === 'done' || s === 'archived' || s === 'dropped' || t.archived) return { index: 4, tag: s === 'dropped' ? '取りやめ' : '' };
  if (phase === 'merged') return { index: 3, tag: '' };
  if (s === 'review') return { index: 2, tag: '' };
  if (s === 'draft') return { index: 0, tag: '下書き' };
  if (s === 'ready') return { index: 0, tag: '' };
  if (s === 'waiting') return { index: hasPr ? 2 : 1, tag: '判断待ち' };
  if (s === 'blocked') return { index: hasPr ? 2 : 1, tag: '停止' };
  return { index: 1, tag: '' };   // doing（running・confirm を含む）
}

// マージの順番待ち。マージ待ち（review）のタスクの PR を、案件を横断して、優先度 → order → 古い順に並べる。
// prsOf(t) = そのタスクの PR（[{ url, label }]。GitHub の PR だけを渡す）、states = url → 'open' | 'merged' | 'closed'（読めたものだけ）。
// マージ済み・閉じた PR は除く。同じタスクの PR は、書かれた順のまま続ける。
// keep = このタブで 1 件以上マージしたタスクの ID。マージするとタスクは doing に戻るが、同じタスクに開いている PR が残っていれば、順番待ちに残す
export function mergeQueue(tasks, prsOf, states = new Map(), keep = new Set()) {
  const kept = (t) => t.status === 'doing' && keep.has(t.id);
  const review = tasks.filter((t) => (t.status === 'review' && !t.prsFinished) || kept(t));
  review.sort((a, b) => priorityRank(a.priority) - priorityRank(b.priority) || compareInPriority(a, b));
  const out = [];
  for (const t of review) {
    for (const x of prsOf(t) || []) {
      const st = states.get(x.url) || 'unknown';
      if (st === 'merged' || st === 'closed') continue;
      if (kept(t) && st !== 'open') continue;   // 開いていると読めたものだけ（読み終わる前に、済んだ PR を出さない）
      out.push({ task: t, url: x.url, label: x.label, state: st });
    }
  }
  return out;
}

// マージの流れの段（1 件の PR の中）。progress = { reviewed, approved, merged }（このブラウザで進めた印と、読んだ状態）
export const MERGE_STEPS = ['レビュー', '承認', 'マージ', '次へ'];
export function mergeStep(progress = {}) {
  if (progress.merged) return 3;
  if (progress.approved) return 2;
  if (progress.reviewed) return 1;
  return 0;
}

// マージのあとの案内（「次へ」の段）。yours = 利用者が次にすること、claude = Claude が自動ですること。
// logged: 'ok' タスクに記録して作業中に戻した / 'unlogged' 記録できなかった・書き込めない・GitHub の画面でマージした / 'notask' 関係するタスクが無い
// siblings: 同じタスクで、まだ開いている PR の名前。rest: 順番待ちに残っている PR の数（siblings を含む）
export function afterMergeGuide({ logged = 'ok', siblings = [], rest = 0 } = {}) {
  const yours = siblings.length ? `同じタスクの PR があと ${siblings.length} 件あります（${siblings.join('、')}）。続けてマージしてください`
    : rest > 0 ? `このタスクでの操作は終わりです。マージ待ちの PR があと ${rest} 件あるので、次の PR に進んでください`
      : '操作はすべて終わりです。このページを閉じてかまいません';
  const claude = logged === 'notask' ? '関係するタスクが無いため、Claude が続けて行う作業はありません'
    : siblings.length ? '残りの PR もマージされたら、内容を確認してタスクを完了にします'
      : logged === 'ok' ? 'タスクを「作業中」に戻しました。次の自動起動のときに、Claude が残りを確認してタスクを完了にします'
        : 'PC の見回りが 10 分ほどでマージを検知し、タスクを「作業中」に戻します。そのあと、Claude が残りを確認してタスクを完了にします';
  return { yours, claude, finished: !siblings.length && rest === 0 };
}

// マージしたタスクの、いまの状態と利用者の操作の要否。phase は parse.js の taskPhase の値（完了・アーカイブは 'done'）
export function afterMergeStatus(phase) {
  if (phase === 'done' || phase === 'archived') return { label: '完了', note: '操作は要りません', action: false };
  if (phase === 'dropped') return { label: '取りやめ', note: '操作は要りません', action: false };
  if (phase === 'running') return { label: 'Claude 実行中', note: '操作は要りません。Claude が残りを確認しています', action: false };
  if (phase === 'review') return { label: 'マージ待ち', note: '残りの PR のマージか、PC の見回りの検知（10 分ほど）を待っています', action: false };
  if (String(phase).startsWith('wait-')) return { label: '判断待ち', note: 'Claude から質問があります。タスクの「書き換え」で回答してください', action: true };
  if (phase === 'blocked') return { label: '外部要因で停止', note: 'タスクの現在地で理由を確認してください', action: true };
  return { label: 'Claude 確認待ち', note: '操作は要りません。次の自動起動で、Claude が確認して完了にします', action: false };
}

// いま進める PR（順番待ちの先頭のうち、選んだものがあればそれ）。選んだ URL が順番待ちに無ければ先頭
export function currentItem(queue, selectedUrl = '') {
  if (!queue.length) return null;
  return queue.find((q) => q.url === selectedUrl) || queue[0];
}

// 利用者の番（判断待ち・マージ待ち）のタスクの待ち時間。updated（無ければ heartbeat・claimed・created）からの日数で、長い順
export function userWaits(tasks, now = Date.now()) {
  const rows = [];
  for (const t of tasks) {
    if (t.status !== 'waiting' && t.status !== 'review') continue;
    const since = Date.parse(t.updated || t.heartbeatAt || t.claimedAt || t.created || '');
    if (!Number.isFinite(since)) continue;
    rows.push({ task: t, days: Math.max(0, (now - since) / 86400000) });
  }
  return rows.sort((a, b) => b.days - a.days);
}
