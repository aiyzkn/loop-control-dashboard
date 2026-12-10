// 流れの表示（ビジネス プロセス フローのような段の帯）とマージの順番待ちの計算。DOM を使わない（試験できるように）
import { priorityRank, compareInPriority } from './parse.js';

// タスクの段（起票から完了まで）。index は今いる段、tag は段の上に添える印（判断待ち・停止など）
export const TASK_STAGES = ['起票', '実装', 'レビュー', 'マージ', '完了'];
const STAGE_HINT = [
  '着手を待っている（下書き・Claude 着手待ち）',
  'Claude が作業している（判断待ち・停止を含む）',
  'PR を出して、利用者のレビューとマージを待っている',
  'マージ済み。Claude が残りを確かめて完了にするのを待っている',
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
// マージ済み・閉じた PR は除く。同じタスクの PR は、書かれた順のまま続ける
export function mergeQueue(tasks, prsOf, states = new Map()) {
  const review = tasks.filter((t) => t.status === 'review' && !t.prsFinished);
  review.sort((a, b) => priorityRank(a.priority) - priorityRank(b.priority) || compareInPriority(a, b));
  const out = [];
  for (const t of review) {
    for (const x of prsOf(t) || []) {
      const st = states.get(x.url) || 'unknown';
      if (st === 'merged' || st === 'closed') continue;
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
