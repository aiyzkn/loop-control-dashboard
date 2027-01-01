// 指令リポジトリ（loop-control）のファイルを読むための、純粋な関数（ブラウザでも Node.js の試験でも使う）。
// 形は auto-loop スキル（aiyzkn/auto-loop-engineering の skills/auto-loop）の決まりに合わせる。

// 先頭の値の囲み（YAML の "…" と '…'）を外す。囲みの形になっていない値は、そのまま返す（囲みの無い古いファイルも読む）
export function unquoteValue(v) {
  const s = String(v ?? '').trim();
  if (/^"(?:[^"\\]|\\.)*"$/.test(s)) return s.slice(1, -1).replace(/\\(["\\])/g, '$1');
  if (/^'(?:[^']|'')*'$/.test(s)) return s.slice(1, -1).replace(/''/g, "'");
  return s;
}

// 先頭に書く値にする。そのまま書くと YAML として読めない値（「: 」を含む件名・依存など）だけを "…" で囲む。
// キットの ConvertTo-FrontMatterScalar と同じ
export function quoteValue(v) {
  const s = String(v ?? '');
  if (!/:(?:\s|$)|\s#|^[[\]{}&*!|>'"%@`,#]|^[-?](?:\s|$)/.test(s)) return s;
  return '"' + s.replace(/[\\"]/g, '\\$&') + '"';
}

// タスクファイルの先頭（--- と --- の間）の「キー: 値」を読む
export function parseFrontMatter(text) {
  const lines = String(text).split(/\r?\n/);
  const fm = {};
  if (lines[0] !== '---') return fm;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i] === '---') break;
    const m = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(lines[i]);
    if (m) fm[m[1]] = unquoteValue(m[2]);
  }
  return fm;
}

// タスクファイルの「## <見出し>」の節の本文（次の ## まで）
export function section(text, heading) {
  const lines = String(text).split(/\r?\n/);
  const out = [];
  let inSec = false;
  for (const l of lines) {
    if (/^## /.test(l)) {
      if (inSec) break;
      inSec = l.slice(3).trim() === heading;
      continue;
    }
    if (inSec) out.push(l);
  }
  return out.join('\n').trim();
}

// 「現在地」の「- 次の一手: …」など、箇条の値を読む
export function bulletValue(sectionText, label) {
  for (const l of String(sectionText).split(/\r?\n/)) {
    const m = new RegExp('^-\\s*' + label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '[:：]\\s*(.*)$').exec(l.trim());
    if (m) return m[1].trim();
  }
  return '';
}

// 先頭の真偽の値（paused・keep_session）。キットの Test-FrontMatterFlag と同じ: 空・false・no・off・0 は偽、それ以外（true、理由の文など）は真
export function flagValue(v) {
  const s = String(v ?? '').trim().toLowerCase();
  return s !== '' && !['false', 'no', 'off', '0'].includes(s);
}

// タスクファイルを、一覧に出す形にする
export function parseTask(path, text) {
  const fm = parseFrontMatter(text);
  const m = /^projects\/([^/]+)\/(tasks|archive|archived)\/([^/]+)\.md$/.exec(path);
  const here = section(text, '現在地');
  return {
    path,
    project: fm.project || (m ? m[1] : ''),
    id: fm.id || (m ? m[3] : ''),
    archived: m ? m[2] !== 'tasks' : false,   // 保管済み（archive/ = 完了・取りやめ、archived/ = アーカイブ）
    aged: m ? m[2] === 'archived' : false,
    depends: fm.depends || '',
    claimedAt: fm.claimed_at || '',
    title: fm.title || '',
    status: fm.status || '',
    stage: fm.stage || '',
    priority: fm.priority || 'normal',
    assignee: fm.assignee || '',
    claimedBy: fm.claimed_by || '',
    heartbeatAt: fm.heartbeat_at || '',
    created: fm.created || '',
    updated: fm.updated || '',
    order: parseOrder(fm.order),
    wait: fm.wait || '',
    // 一時停止（着手・再開・自動起動の対象にしない）と、セッションを保つ（見張りが閉じない）。raw は先頭の値そのもの（キーが無ければ undefined）
    paused: flagValue(fm.paused),
    pausedRaw: fm.paused,
    keepSession: flagValue(fm.keep_session),
    keepSessionRaw: fm.keep_session,
    // Claude in Chrome が要る（自動起動は、このタスクのためのセッションだけ --chrome で起こす。キットの kick.chrome）
    chrome: flagValue(fm.chrome),
    chromeRaw: fm.chrome,
    // Claude Desktop の Computer use が要る（CLI のセッションでは進められない。自動起動は、このタスクのためにセッションを起こさない。キットの kick.ps1）
    computerUse: flagValue(fm.computer_use),
    computerUseRaw: fm.computer_use,
    logTimes: logTimes(section(text, 'ログ')),
    lastLogBy: lastLogAuthor(section(text, 'ログ')),
    lastLogText: lastLogEvent(section(text, 'ログ')),
    questions: parseQuestions(text),
    progress: bulletValue(here, '進行中'),
    next: bulletValue(here, '次の一手'),
    // PR / MR を拾うための本文（成果物と現在地。そのままは表示しない）
    refsText: (section(text, '成果物') + '\n' + here).replace(/<!--[\s\S]*?-->/g, ''),
  };
}

// 「## ログ」の行（`- <時刻> [<ID>] <出来事>`）から、書き手ごとの最後の時刻 { ID: 時刻 }
export function logTimes(logText) {
  const out = {};
  for (const m of String(logText || '').matchAll(/^-\s+(\S+)\s+\[([^\]]+)\]/gm)) {
    const at = Date.parse(m[1]);
    if (!Number.isNaN(at) && !(Date.parse(out[m[2]]) >= at)) out[m[2]] = m[1];
  }
  return out;
}

// クラウドの作業の実行の印（cloud-claude だけが書く。AGENTS.md 1 章）
export const CLOUD_WORK_PATH = 'state/cloud/work.json';
const CLOUD_WORK_AGENT = 'cloud-claude';
// 名簿（roster.md）にあって、PC の状況（state/pcs/<ID>.json）を書かないエージェント（クラウドなど）の行。
// 動きは、進行中のタスクの担当・ログと、クラウドの作業の実行の印から導く。lastAt は最後の記録の時刻（無ければ空）
export function agentsWithoutPc(roster, pcs, tasks, cloudWorkText = '') {
  const known = new Set((pcs || []).map((p) => p.agentId));
  let work = null;
  try { work = JSON.parse(cloudWorkText || 'null'); } catch { /* 読めない印は、無いものとして扱う */ }
  const seen = new Set();
  return (roster || []).filter((r) => r.id && !known.has(r.id) && !seen.has(r.id) && seen.add(r.id)).map((r) => {
    const claimed = (tasks || []).filter((t) => t.claimedBy === r.id);
    const run = r.id === CLOUD_WORK_AGENT && work ? work : null;
    const times = [...(tasks || []).map((t) => t.logTimes && t.logTimes[r.id]), ...claimed.flatMap((t) => [t.heartbeatAt, t.claimedAt]), run && run.startedAt, run && run.finishedAt]
      .filter((x) => !Number.isNaN(Date.parse(x))).sort((a, b) => Date.parse(b) - Date.parse(a));
    return {
      id: r.id, pc: r.pc, tool: r.tool,
      doing: claimed.filter((t) => t.status === 'doing'),
      held: claimed.filter((t) => ['waiting', 'review', 'blocked'].includes(t.status)),
      ready: (tasks || []).filter((t) => t.status === 'ready' && !t.claimedBy && t.assignee === r.id),
      lastAt: times[0] || '',
    };
  });
}

// 「## ログ」の最後の行の出来事（`- <時刻> [<ID>] <出来事>` の <出来事>）。無ければ空
export function lastLogEvent(logText) {
  const lines = String(logText).replace(/<!--[\s\S]*?-->/g, '').split(/\r?\n/).filter((l) => /^-\s/.test(l.trim()));
  if (!lines.length) return '';
  const m = /^-\s+\S+\s+\[[^\]]+\]\s*(.*)$/.exec(lines[lines.length - 1].trim());
  return m ? m[1] : '';
}

// 「## ログ」の最後の行の書き手（`- <時刻> [<ID>] <出来事>` の <ID>）。無ければ空
export function lastLogAuthor(logText) {
  const lines = String(logText).replace(/<!--[\s\S]*?-->/g, '').split(/\r?\n/).filter((l) => /^-\s/.test(l.trim()));
  if (!lines.length) return '';
  const m = /^-\s+\S+\s+\[([^\]]+)\]/.exec(lines[lines.length - 1].trim());
  return m ? m[1] : '';
}

// 表示の状態（status を「いま誰の番か」「何を待っているか」で細かく分けたもの）。
// status の値そのものは変えない（AGENTS.md の 8 値）。細分は、キー wait と、ログ・PC の状況から導く。
//   Claude の番（暖色）: running 実行中 / merged マージ済み・確認待ち / confirm 確認待ち / doing 作業中 / ready 着手待ち
//   利用者の番（寒色）: wait-spec 仕様の確認 / wait-approval 承認待ち / wait-command コマンドの実行依頼 / wait-answer 回答待ち / review マージ待ち
//   そのほか: blocked 外部要因で停止 / draft 下書き / done・dropped
export const WAIT_KINDS = ['spec', 'approval', 'command', 'answer'];
export const PHASES = ['running', 'merged', 'confirm', 'doing', 'ready', 'wait-spec', 'wait-approval', 'wait-command', 'wait-answer', 'review', 'blocked', 'draft'];
export const PHASE_JA = {
  running: 'Claude 実行中', merged: 'マージ済み・Claude 確認待ち', confirm: 'Claude 確認待ち', doing: 'Claude 作業中', ready: 'Claude 着手待ち',
  'wait-spec': '仕様の確認待ち', 'wait-approval': '承認待ち', 'wait-command': 'コマンドの実行待ち', 'wait-answer': '回答待ち', review: 'マージ待ち',
  blocked: '外部要因で停止', draft: '下書き', done: '完了', dropped: '取りやめ', archived: 'アーカイブ',
};
export const PHASE_TURN = {
  running: 'agent', merged: 'agent', confirm: 'agent', doing: 'agent', ready: 'agent',
  'wait-spec': 'user', 'wait-approval': 'user', 'wait-command': 'user', 'wait-answer': 'user', review: 'user',
  blocked: 'other', draft: 'other', done: 'other', dropped: 'other', archived: 'other',
};

// PR のマージを記録したログ（ダッシュボードのマージ「PR … をマージ」・「Claude に戻す」・「マージしました」の報告・PC の見回りとクラウドの検知）
export const MERGE_LOG = /をマージ|マージ済みを確認|でマージを確認|マージ済みの報告/;

// タスクの PR の状態（'open' | 'merged' | 'closed' | 'unknown'）がすべて分かっていて、すべてマージ済み・閉じているか
export function prsFinished(states) {
  const xs = [...(states || [])];
  return xs.length > 0 && xs.every((x) => x === 'merged' || x === 'closed');
}

// タスクの表の PR の欄に出すもの（20261211-dashboard-compact-rows）。マージ済み・閉じたものは行に出さず数だけ返す。
// stateOf(url) は 'open' | 'merged' | 'closed' | undefined（まだ読んでいない・GitLab など）。読めていないものは出す。
// limit を超えた分は rest に数える（詳細のダイアログで全部を見る）
export function compactPrs(prs, stateOf = () => undefined, limit = 2) {
  const live = [];
  let done = 0;
  for (const x of prs || []) {
    const st = stateOf(x.url);
    if (st === 'merged' || st === 'closed') done++;
    else live.push(x);
  }
  return { shown: live.slice(0, limit), rest: Math.max(0, live.length - limit), done };
}

// running: この PC で手を動かしているセッションが担当しているタスクの ID の集まり（PC の状況の running から作る）
export function taskPhase(t, running = new Set()) {
  const s = t.status;
  if (s === 'doing') {
    if (running.has(t.id)) return 'running';
    // PC の見回り（kick-poll.ps1）がマージを検知して doing に戻した。書き手は担当のエージェントの ID だが、まだ誰も続けていない
    if (/^マージ済みを確認（見回り。/.test(t.lastLogText || '')) return 'merged';
    // 最後にログを書いたのが担当のエージェントでない（ダッシュボードで回答した・PR をマージしたなど）= 利用者が済ませ、エージェントが読むのを待っている
    if (t.claimedBy && t.lastLogBy && t.lastLogBy !== t.claimedBy) return MERGE_LOG.test(t.lastLogText || '') ? 'merged' : 'confirm';
    return 'doing';
  }
  // マージ待ちのまま、PR がすべてマージ済み・閉じた（GitHub の画面でマージした。app.js が PR の状態を読んで prsFinished を付ける）
  if (s === 'review' && t.prsFinished) return 'merged';
  if (s === 'waiting') {
    const qs = t.questions || [];
    // GitHub の画面などで全部に答えたが、status が waiting のまま（エージェントが次に読んで doing に戻す）
    if (qs.length && qs.every((q) => q.answer)) return 'confirm';
    return WAIT_KINDS.includes(t.wait) ? `wait-${t.wait}` : 'wait-answer';
  }
  if (s in PHASE_TURN) return s;
  return s || 'draft';
}

// PC の状況（state/pcs/<ID>.json）の running（[{ task, project, ... }] か、タスク ID の文字列の並び）から、タスク ID の集まりを作る
export function runningTaskIds(pcs) {
  const ids = new Set();
  for (const p of pcs || []) {
    if (!p || !Array.isArray(p.running)) continue;
    for (const r of p.running) {
      const id = typeof r === 'string' ? r : r && r.task;
      if (id) ids.add(String(id));
    }
  }
  return ids;
}

const PRIORITY_RANK = { urgent: 0, solo: 1, high: 2, normal: 3, low: 4 };
const STATUS_RANK = { doing: 0, waiting: 1, review: 2, blocked: 3, ready: 4, draft: 5, done: 6, dropped: 7, archived: 8 };
export function priorityRank(p) { return p in PRIORITY_RANK ? PRIORITY_RANK[p] : PRIORITY_RANK.normal; }

// order（任意の数。小さいほど先）。無い・数でなければ null
export function parseOrder(v) {
  const s = String(v ?? '').trim();
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  return Number(s);
}

// 同じ優先度の中の並び: order（無いものは後ろ）→ 古い順
export function compareInPriority(a, b) {
  const ao = a.order ?? null, bo = b.order ?? null;
  if (ao !== null && bo !== null && ao !== bo) return ao - bo;
  if (ao !== null && bo === null) return -1;
  if (ao === null && bo !== null) return 1;
  return String(a.created).localeCompare(String(b.created));
}

// 一覧の並び: 状態ごとに、優先度の高い順 → order → 古い順（status.ps1 と同じ考え方）
export function sortTasks(tasks) {
  return [...tasks].sort((a, b) =>
    (STATUS_RANK[a.status] ?? 9) - (STATUS_RANK[b.status] ?? 9) ||
    priorityRank(a.priority) - priorityRank(b.priority) ||
    compareInPriority(a, b));
}

// 「利用者への質問と回答」の質問。`- Q<n>（…）: 質問` と、その下の `  - 回答: …`。line・answerLine は 0 始まり
export function parseQuestions(text) {
  const lines = String(text).split(/\r?\n/);
  const out = [];
  let inSec = false;
  let fence = false;
  let cur = null;
  lines.forEach((l, i) => {
    if (/^## /.test(l)) { inSec = l.slice(3).trim() === '利用者への質問と回答'; cur = null; return; }
    if (/^#{1,3} /.test(l) && !/^###\s+Q\d/.test(l)) { cur = null; if (/^#{1,2} /.test(l)) return; }
    if (!inSec) return;
    if (/^\s*```/.test(l)) { fence = !fence; return; }
    if (fence || /^\s*<!--/.test(l)) return;
    // 質問は `- Q1（日付、書き手）: …` の箇条書き（決まりの形）。`### Q1（日付）…` の見出しの形も読む（20261219-dashboard-answer-conflict）
    const q = /^-\s*(Q\d+)(?![\w])\s*(.*)$/.exec(l) || /^###\s+(Q\d+)(?![\w])\s*(.*)$/.exec(l);
    if (q) {
      cur = { id: q[1], question: q[2].replace(/^[（(][^）)]*[）)]\s*/, '').replace(/^[:：]\s*/, '').trim(), answer: '', answerLine: -1, line: i, last: i, details: [], heading: l.startsWith('#') };
      out.push(cur);
      return;
    }
    if (!cur) return;
    // 「回答」とコロンの間の括弧書き（日付・書き手。例 `  - 回答（2026-12-04、利用者）: …`）も許す（20261210-answer-format）。
    // 見出しの形では、字下げの無い `回答: …`・`- 回答: …` も回答の行とみなす
    const a = (cur.heading ? /^\s*(?:-\s*)?回答(?:\s*[（(][^）)]*[）)])?\s*[:：]\s*(.*)$/ : /^\s+-\s*回答(?:\s*[（(][^）)]*[）)])?\s*[:：]\s*(.*)$/).exec(l);
    if (a && cur.answerLine < 0) { cur.answer = a[1].trim(); cur.answerLine = i; cur.last = i; return; }
    if (cur.heading) {
      // 見出しの形: 次の見出し（## は上で区切る）か、質問でない行（- 指示 …）まで。空行は飛ばす
      if (/^-\s*指示/.test(l)) { cur = null; return; }
      if (/\S/.test(l)) { cur.details.push(l.trim().replace(/^-\s*/, '')); cur.last = i; }
      return;
    }
    // 質問の下の字下げした行（PR の URL・選択肢など）。2 つめ以降の回答の行も含める。質問でない行（- 指示 …）で区切る
    if (/^\s+\S/.test(l)) { cur.details.push(l.trim().replace(/^-\s*/, '')); cur.last = i; }
    else if (/^\S/.test(l)) cur = null;
  });
  return out;
}

// 質問の見た目の分け方。未回答（回答の行が無い・空）は目立たせ、回答済みは控えめにする
export function questionState(q) {
  return q && String(q.answer || '').trim() ? 'answered' : 'open';
}

// 自動の読み直しを見送る理由（見送らないなら空）。利用者の入力・操作を邪魔しないよう、上から順に見る
export const AUTO_RELOAD_MINUTES = [0, 1, 3, 5, 10];
export const AUTO_RELOAD_IDLE_MS = 30 * 1000;
export function autoReloadHold(s) {
  if (!s.minutes) return 'off';
  if (!s.loaded) return 'not-loaded';
  if (s.loading) return 'loading';
  if (s.busy) return 'busy';
  if (s.hidden) return 'hidden';
  if (s.dialogOpen) return 'dialog';
  if (s.menuOpen) return 'menu';
  if (s.editing) return 'editing';
  if (s.dragging) return 'dragging';
  if (s.selecting) return 'selecting';
  if (s.now - (s.lastActivity || 0) < AUTO_RELOAD_IDLE_MS) return 'active';
  if (s.now - (s.lastLoaded || 0) < s.minutes * 60 * 1000) return 'not-due';
  return '';
}

// 受付（inbox.md）: 「## 」見出し 1 つが 1 件。コードの囲みの中と「## 手が空いた時に実行するタスク」の節は数えない（Get-InboxSummary と同じ）。
// 手が空いた時の定義（### <案件>: <件名>。「（停止）」で始まるものは除く）も返す
export function parseInbox(text) {
  const items = [];
  const idle = [];
  let fence = false;
  let mode = '';      // 'item' | 'idle' | ''
  let curIdle = null;
  for (const l of String(text).split(/\r?\n/)) {
    if (/^\s*```/.test(l)) { fence = !fence; continue; }
    if (fence) continue;
    if (/^##\s+\S/.test(l)) {
      if (/^##\s+手が空いた時に実行するタスク/.test(l)) { mode = 'idle'; continue; }
      mode = 'item';
      items.push({ heading: l.replace(/^##\s+/, '').trim(), urgent: false, solo: false });
      continue;
    }
    if (mode === 'item' && /^優先[:：]\s*(緊急|urgent)/.test(l)) { items[items.length - 1].urgent = true; continue; }
      if (mode === 'item' && /^優先[:：]\s*(単独|solo)/.test(l)) { items[items.length - 1].solo = true; continue; }
    if (mode === 'idle') {
      if (/<!--\s*ここから下に追記/.test(l)) { mode = ''; curIdle = null; continue; }
      const h = /^###\s+(.+?)\s*$/.exec(l);
      if (h) {
        curIdle = null;
        if (/^[（(]停止[）)]/.test(h[1])) continue;
        const pm = /^([^:：]+)[:：]\s*(.+)$/.exec(h[1]);
        curIdle = { project: pm ? pm[1].trim() : '', title: pm ? pm[2].trim() : h[1], stage: 'propose', interval: '', last: '' };
        idle.push(curIdle);
        continue;
      }
      if (!curIdle) continue;
      let m;
      if ((m = /^段階[:：]\s*(.*)$/.exec(l))) curIdle.stage = /実装|implement/.test(m[1]) ? 'implement' : 'propose';
      else if ((m = /^間隔[:：]\s*(.*)$/.exec(l))) curIdle.interval = m[1].trim();
      else if ((m = /^最終実施[:：]\s*(.*)$/.exec(l))) curIdle.last = m[1].trim();
    }
  }
  return { items, urgent: items.filter((i) => i.urgent).length, idle };
}

// 指令リポジトリのファイルの一覧（git の tree）から、読むファイルを選ぶ
export function pickFiles(treeEntries) {
  const tasks = [];
  const pcs = [];
  const pcPrs = [];   // PC の見回りが集めた、開いている PR / MR
  const projects = [];
  const archived = [];
  const aged = [];   // archived/（アーカイブ。完了の割合の母数に入れない）
  let inbox = '';
  let roster = '';
  for (const e of treeEntries) {
    if (e.type !== 'blob') continue;
    if (/^projects\/[^/]+\/tasks\/[^/]+\.md$/.test(e.path)) tasks.push(e.path);
    else if (/^projects\/[^/]+\/archive\/[^/]+\.md$/.test(e.path)) archived.push(e.path);   // 数えるだけで、読まない
    else if (/^projects\/[^/]+\/archived\/[^/]+\.md$/.test(e.path)) aged.push(e.path);
    else if (/^projects\/[^/]+\/project\.md$/.test(e.path)) projects.push(e.path);
    else if (/^state\/pcs\/[^/]+\.json$/.test(e.path)) pcs.push(e.path);
    else if (/^state\/prs\/[^/]+\.json$/.test(e.path)) pcPrs.push(e.path);
    else if (e.path === 'inbox.md') inbox = e.path;
    else if (e.path === 'roster.md') roster = e.path;
  }
  return { tasks, pcs, pcPrs, inbox, projects, archived, aged, roster };
}

// 「何分前」の表示。ISO 8601 が読めなければ空
export function ageText(iso, now = Date.now()) {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '';
  const min = Math.round((now - t) / 60000);
  if (min < 0) return `${-min} 分後`;
  if (min < 60) return `${min} 分前`;
  const h = Math.round(min / 6) / 10;
  if (h < 48) return `${h} 時間前`;
  return `${Math.round(h / 24)} 日前`;
}

// 組織への所属の判定。GET /user/memberships/orgs/<org> の結果（無ければ null）と、
// GET /orgs/<org>/members/<login> の HTTP の状態（204 = 所属）から決める
export function isOrgMember(membership, membersStatus) {
  if (membership && membership.state === 'active') return true;
  return membersStatus === 204;
}

// ---- リンクの組み立て（外部の URL は決まったホストだけ） ----

export const LINK_HOSTS = ['github.com', 'gitlab.com'];

// <ホスト>/<パス> の URL を組み立てる。ホストが決まったもの以外・パスに使えない文字があれば空
export function hostUrl(host, path = '') {
  const h = String(host || '').trim().toLowerCase();
  if (!LINK_HOSTS.includes(h)) return '';
  const p = String(path || '').trim().replace(/^\/+|\/+$/g, '');
  if (p && (!/^[A-Za-z0-9._~\-]+(\/[A-Za-z0-9._~\-]+)*$/.test(p) || p.split('/').some((x) => /^\.+$/.test(x)))) return '';
  return p ? `https://${h}/${p}` : `https://${h}/`;
}

// アカウント（ユーザー・組織）のプロフィール。'-' や空は無し
export function accountUrl(host, account) {
  const a = String(account || '').trim().replace(/^@/, '');
  if (!a || a === '-' || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(a)) return '';
  return hostUrl(host, a);
}

// リポジトリ（<owner>/<repo>。GitLab はグループを重ねてよい）のページ。'-'・空・1 段だけのもの（未確定の書き方）は無し
export function repoUrl(host, repo) {
  const r = String(repo || '').trim().replace(/^\/+|\/+$/g, '');
  if (!r || r === '-' || r.split('/').length < 2) return '';
  return hostUrl(host, r);
}

const unquote = (s) => String(s || '').trim().replace(/^`+|`+$/g, '').trim();

// project.md の先頭と「## リポジトリ」の表（列: キー・ホスト・リポジトリ・アカウント・本流リモート・基準ブランチ・備考）
export function parseProject(path, text) {
  const fm = parseFrontMatter(text);
  const m = /^projects\/([^/]+)\/project\.md$/.exec(path);
  const repos = [];
  for (const l of section(text, 'リポジトリ').split(/\r?\n/)) {
    if (!/^\s*\|/.test(l) || /^\s*\|\s*-/.test(l)) continue;
    const cells = l.trim().replace(/^\||\|$/g, '').split('|').map(unquote);
    if (cells[0] === 'キー' || cells.length < 4) continue;
    const [key, host, repo, account, remote = '', branch = ''] = cells;
    repos.push({ key, host, repo, account, remote, branch, url: repoUrl(host, repo), accountUrl: accountUrl(host, account) });
  }
  return { path, id: m ? m[1] : (fm.project || ''), title: fm.title || '', stage: fm.default_stage || '', repos };
}

// roster.md の名簿の表。line は 1 始まりの行の番号（GitHub の #L<n> で辿る）
export function parseRoster(text) {
  const out = [];
  String(text).split(/\r?\n/).forEach((l, i) => {
    if (!/^\s*\|/.test(l) || /^\s*\|\s*-/.test(l)) return;
    const cells = l.trim().replace(/^\||\|$/g, '').split('|').map(unquote);
    if (cells[0] === 'ID' || !cells[0]) return;
    out.push({ id: cells[0], pc: cells[1] || '', tool: cells[2] || '', account: cells[3] || '', note: cells[5] || '', line: i + 1 });
  });
  return out;
}

// 本文の中の PR / MR。完全な URL（github.com の /pull/<n>、gitlab.com の /-/merge_requests/<n>）と、
// 案件のリポジトリが 1 つに決まるときの #<n>（GitHub）・!<n>（GitLab）
export function findPullRequests(text, repos = []) {
  const s = String(text || '');
  const seen = new Set();
  const out = [];
  const add = (url, label) => { if (url && !seen.has(url)) { seen.add(url); out.push({ url, label }); } };
  const re = /https:\/\/(github\.com|gitlab\.com)\/([A-Za-z0-9._\-]+(?:\/[A-Za-z0-9._\-]+)+?)\/(pull|-\/merge_requests)\/(\d+)/g;
  let m;
  while ((m = re.exec(s))) {
    const url = hostUrl(m[1], `${m[2]}/${m[3]}/${m[4]}`);
    add(url, `${m[2].split('/').pop()}${m[3] === 'pull' ? '#' : '!'}${m[4]}`);
  }
  const one = (host) => { const r = repos.filter((x) => String(x.host).toLowerCase() === host && x.url); return r.length === 1 ? r[0] : null; };
  const gh = one('github.com');
  const gl = one('gitlab.com');
  // コードの囲み（`...`・...）の中は、色コード（#475569）などで PR 番号ではないことが多いので見ない。番号は 5 桁まで
  const plain = s.replace(re, ' ').replace(/https?:\/\/\S+/g, ' ').replace(/```[\s\S]*?```/g, ' ').replace(/`[^`\n]*`/g, ' ');
  const ref = /(^|[\s（(、,])([#!])(\d{1,5})(?![\w#!])/g;
  while ((m = ref.exec(plain))) {
    if (m[2] === '#' && gh) add(`${gh.url}/pull/${m[3]}`, `${gh.repo.split('/').pop()}#${m[3]}`);
    if (m[2] === '!' && gl) add(`${gl.url}/-/merge_requests/${m[3]}`, `${gl.repo.split('/').pop()}!${m[3]}`);
  }
  return out;
}

// マージ待ち（review）のタスクで、利用者にマージしてもらう PR / MR（成果物・現在地に書かれたもの）。
// states: url → 'open' | 'merged' | 'closed'（読めたものだけ）。開いている・分からないものを先に、マージ済み・閉じたものを後に
export function reviewPrItems(t, repos = [], states = new Map()) {
  if (!t || t.status !== 'review') return [];
  const items = findPullRequests(t.refsText, repos).map((x) => ({ ...x, state: states.get(x.url) || 'unknown' }));
  const done = (x) => (x.state === 'merged' || x.state === 'closed' ? 1 : 0);
  return items.map((x, i) => [x, i]).sort((a, b) => done(a[0]) - done(b[0]) || a[1] - b[1]).map(([x]) => x);
}

// 積み重ねた PR の順。いまマージしてよいか（base が基準ブランチ）、前の PR を待つか、base の付け替えを待つか。
// pr: { label, state: 'open' | 'merged' | 'closed' | 'unknown', base, head, defaultBranch }（base・head はブランチの名前）
// all: 同じタスクの PR（同じ形）。base が別の PR の head なら、その PR の上に積んである
// 戻り値: null（開いていない・分からない）/ { kind: 'now' } / { kind: 'after', dep: <前の PR の label>, base, defaultBranch }
//   / { kind: 'retarget', dep: <前の PR の label か ''>, base, defaultBranch }（前の PR はマージ済み・閉じた・見当たらない）
export function prMergeOrder(pr, all = []) {
  if (!pr || pr.state !== 'open') return null;
  if (!pr.base || !pr.defaultBranch || pr.base === pr.defaultBranch) return { kind: 'now' };
  const dep = all.find((o) => o.label !== pr.label && o.head && o.head === pr.base && o.state !== 'unknown');
  const common = { base: pr.base, defaultBranch: pr.defaultBranch };
  if (dep && dep.state === 'open') return { kind: 'after', dep: dep.label, ...common };
  return { kind: 'retarget', dep: dep ? dep.label : '', ...common };
}

// ---- 信号（3 色）とグラフ用の集計 ----

const HOUR = 3600 * 1000;

// タスクの信号: red = 止まっている、yellow = 判断待ち・マージ待ち・着手待ち（日数によらず）・印が古い（24 時間超）、green = 進んでいる、off = 下書き
export function taskSignal(t, now = Date.now()) {
  if (t.status === 'blocked') return 'red';
  // 一時停止は、利用者が外すまで進まない（注意）
  if (t.paused && !['done', 'dropped', 'archived', 'draft'].includes(t.status)) return 'yellow';
  if (t.status === 'waiting' || t.status === 'review' || t.status === 'ready') return 'yellow';
  if (t.status === 'doing') {
    const hb = Date.parse(t.heartbeatAt);
    return !Number.isNaN(hb) && now - hb > 24 * HOUR ? 'yellow' : 'green';
  }
  return 'off';
}

// PC の信号: red = 失敗・3 時間超の無音、yellow = 上限で止まったセッションがある・見送り、green = それ以外
export function pcSignal(p, now = Date.now()) {
  const u = Date.parse(p.updatedAt);
  if (p.error || p.decision === 'error' || Number.isNaN(u) || now - u > 3 * HOUR) return 'red';
  if ((p.sessions && p.sessions.limit > 0) || p.decision === 'skip') return 'yellow';
  return 'green';
}

// 全体の信号: 赤が 1 つでもあれば赤、次に黄、緑があれば緑、何も無ければ off
export function overallSignal(signals) {
  for (const c of ['red', 'yellow', 'green']) if (signals.includes(c)) return c;
  return 'off';
}

// 案件ごと・状態ごとの件数（グラフの積み上げ）
export function countByProject(tasks, statuses = ['doing', 'waiting', 'review', 'blocked', 'ready', 'draft']) {
  const map = new Map();
  for (const t of tasks) {
    if (!statuses.includes(t.status)) continue;
    if (!map.has(t.project)) map.set(t.project, Object.fromEntries(statuses.map((s) => [s, 0])));
    map.get(t.project)[t.status]++;
  }
  return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([project, counts]) => ({ project, counts }));
}

// タスクの ID（先頭の 8 桁の日付）で、日ごとの起票（tasks と archive）と完了（archive）の数。直近 days 日
export function countByDay(treePaths, days = 14, now = Date.now()) {
  const ymd = (d) => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  const out = [];
  for (let i = days - 1; i >= 0; i--) out.push({ day: ymd(new Date(now - i * 24 * HOUR)), created: 0, archived: 0 });
  const idx = new Map(out.map((d, i) => [d.day, i]));
  for (const p of treePaths) {
    const m = /^projects\/[^/]+\/(tasks|archive)\/(\d{8})-[^/]+\.md$/.exec(p);
    if (!m || !idx.has(m[2])) continue;
    const d = out[idx.get(m[2])];
    d.created++;
    if (m[1] === 'archive') d.archived++;
  }
  return out;
}

// 完了の割合（0〜1）。archive の数 /（archive + 進行中・待ち）
export function doneRatio(archivedCount, openCount) {
  const all = archivedCount + openCount;
  return all ? archivedCount / all : 0;
}

// 日時の絶対表示（'2026-11-26 18:16'）。ISO 8601 に書かれた時刻（書いた PC の時刻）のまま出す。読めなければ空
export function absText(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(String(iso || ''));
  if (!m || Number.isNaN(Date.parse(iso))) return '';
  return `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}`;
}

// 利用率（PC の状況の usage.fiveHour / usage.sevenDay）の表示。
// 返すのは { pct: '23.5%' | '', level: 'ok' | 'warn' | 'alert' | 'off', resetsAt: '2026-11-26 18:16' | '', expired, prevPct }
// 解除時刻を過ぎた窓は expired。値は前の窓のもので、読み込み時点（now）では窓が新しくなっているので、pct は 0%、
// 前の窓の値は prevPct に入れる（20261128-dashboard-pc-usage-percent）。70% 以上で warn、90% 以上で alert
export function usageView(w, now = Date.now()) {
  if (!w || typeof w !== 'object') return { pct: '', level: 'off', resetsAt: '', expired: false, prevPct: '' };
  const v = Number(w.usedPercentage);
  const has = w.usedPercentage !== undefined && w.usedPercentage !== null && Number.isFinite(v);
  const r = Date.parse(w.resetsAt);
  const expired = !Number.isNaN(r) && r <= now;
  const text = has ? `${Math.round(v * 10) / 10}%` : '';
  if (expired) return { pct: '0%', level: 'ok', resetsAt: absText(w.resetsAt), expired: true, prevPct: text };
  const level = !has ? 'off' : v >= 90 ? 'alert' : v >= 70 ? 'warn' : 'ok';
  return { pct: text, level, resetsAt: absText(w.resetsAt), expired: false, prevPct: '' };
}

// 次の復帰（上限の解除）: 復帰タスクの次の実行（nextWakeAt）、無ければセッションの記録の上限の解除（limitResetAt）。
// 先の時刻のものだけ。どちらも無ければ null
export function nextResume(p, now = Date.now()) {
  for (const [key, kind] of [['nextWakeAt', 'wake'], ['limitResetAt', 'limit']]) {
    const t = Date.parse(p && p[key]);
    if (!Number.isNaN(t) && t > now) return { at: p[key], kind };
  }
  return null;
}

// 直近のスリープ（PC の状況の lastSleep。キットの kick-poll.ps1 が書く: sleptAt・wokeAt・hours・reason・wake・wakeTask・usageBefore）。
// 返すのは null（記録なし）か { slept, woke, length, reason, reasonNote, idle, wake, usage, usageNote }。
// reason が system-idle（スリープを止める要求が無く、OS のアイドルで寝た）のときは idle = true（表で注意の色にする）。
// usageBefore は「寝る前の利用率」のつもりの値。取った時刻（capturedAt）が寝た時刻より後なら、寝る前の値ではないので usageNote で断る
export const SLEEP_REASON_JA = {
  'system-idle': ['アイドル', 'スリープを止める要求が無く、OS のアイドルで寝た（上限に達していないのに寝たなら、要確認）'],
  'application-api': ['アプリの要求', 'アプリ（復帰タスク・上限の解除待ちなど）がスリープさせた'],
  'button-or-lid': ['電源ボタン・ふた', '人が電源ボタンを押したか、ふたを閉じた'],
};
export const SLEEP_WAKE_JA = { user: '人の操作', timer: 'タイマー（復帰タスク）' };

export function sleepView(s) {
  if (!s || typeof s !== 'object' || !s.sleptAt) return null;
  const h = Number(s.hours);
  const length = s.hours !== null && s.hours !== undefined && s.hours !== '' && Number.isFinite(h)
    ? (h < 1 ? `${Math.round(h * 60)} 分` : `${Math.round(h * 10) / 10} 時間`) : '';
  const r = SLEEP_REASON_JA[s.reason];
  const wakeJa = SLEEP_WAKE_JA[s.wake] || s.wake || '';
  const u = s.usageBefore && typeof s.usageBefore === 'object' ? s.usageBefore : null;
  const pct = (w) => {
    const v = Number(w && w.usedPercentage);
    return w && w.usedPercentage !== null && w.usedPercentage !== undefined && Number.isFinite(v) ? `${Math.round(v * 10) / 10}%` : '?';
  };
  const usage = u && (u.fiveHour || u.sevenDay) ? `5 時間 ${pct(u.fiveHour)}・週 ${pct(u.sevenDay)}` : '';
  const cap = Date.parse(u && u.capturedAt);
  const slept = Date.parse(s.sleptAt);
  const usageNote = usage && !Number.isNaN(cap) && !Number.isNaN(slept) && cap > slept
    ? `値は寝た後（${absText(u.capturedAt)}）に取ったもの。寝る前の値ではない` : '';
  return {
    slept: absText(s.sleptAt),
    woke: absText(s.wokeAt),
    length,
    reason: r ? r[0] : (s.reason || '不明'),
    reasonNote: r ? r[1] : '理由の記録が無い・知らない値',
    idle: s.reason === 'system-idle',
    wake: wakeJa + (s.wakeTask ? `（${s.wakeTask}）` : ''),
    usage,
    usageNote,
  };
}

// スリープの予定・入った時刻（PC の状況の sleepState。キットの pc-sleep-note.ps1 が、上限のスリープの確認の画面〈pending〉・
// スリープの直前〈sleeping〉に書く。起きたあとの見回りが消す）。返すのは null（印なし・起きた後）か { kind, text, sub }。
// sleeping でも、lastSleep の戻った時刻（wokeAt）が入った時刻（since）より後なら、もう起きている（見回りが印を消す前）ので null
export function sleepStateView(p, now = Date.now()) {
  const st = p && p.sleepState;
  if (!st || typeof st !== 'object') return null;
  const via = st.via ? `（${st.via}${st.reason ? `・${st.reason}` : ''}）` : (st.reason ? `（${st.reason}）` : '');
  if (st.state === 'sleeping') {
    const since = Date.parse(st.since);
    const woke = Date.parse(p.lastSleep && p.lastSleep.wokeAt);
    if (!Number.isNaN(since) && !Number.isNaN(woke) && woke > since) return null;
    return { kind: 'sleeping', text: `スリープ中（${st.since ? absText(st.since) : '時刻不明'} から）`, sub: `入る前に PC が書いた印${via}` };
  }
  if (st.state === 'pending') {
    const t = Date.parse(st.plannedAt);
    if (Number.isNaN(t)) return { kind: 'pending', text: 'スリープの確認中（自動ではスリープしない）', sub: `確認の画面を出している${via}` };
    if (t > now) return { kind: 'pending', text: `スリープの予定 ${absText(st.plannedAt)}`, sub: `確認の画面で応答が無ければ、この時刻にスリープする${via}` };
    return { kind: 'pending', text: `スリープの予定を過ぎた（${absText(st.plannedAt)}）`, sub: `スリープした・キャンセルした印がまだ届いていない${via}` };
  }
  return null;
}

// 次に PC を起こすタスク（PC の状況の nextWake: { at, task }。キットの Get-NextWakeInfo）。先の時刻のときだけ { at, task, label }、ほかは null
export const WAKE_TASK_JA = {
  'ClaudeAutoResumeGlobal-Wake': '上限の解除の復帰',
  AutoLoopKickWeekly: '週次の起動',
  AutoLoopKickCheck: '確認の復帰',
};
export function nextWakeView(p, now = Date.now()) {
  const w = p && p.nextWake;
  const t = Date.parse(w && w.at);
  if (Number.isNaN(t) || t <= now) return null;
  return { at: w.at, task: w.task || '', label: WAKE_TASK_JA[w.task] || w.task || '復帰のタスク' };
}

// ---- 依存（depends）とアーカイブ（archived）。キットの AutoLoop.psm1（ConvertFrom-DependsText・Get-DependencyState）と同じ書式・判定 ----
// 先頭の 1 行: depends: <先行|後続> <全て|1つでも> <着手|完了> → <開始|完了>: <ID>, <ID> ; <次の規則>（英語 pred|succ all|any start|done -> start|done も読む）
export const DEP_JA = {
  rel: { pred: '先行', succ: '後続' },
  mode: { all: '全て', any: '1つでも' },
  on: { start: '着手', done: '完了' },
  do: { start: '開始', done: '完了' },
};
const DEP_WORD = {
  先行: 'pred', pred: 'pred', 後続: 'succ', succ: 'succ',
  全て: 'all', すべて: 'all', all: 'all', '1つでも': 'any', ひとつでも: 'any', any: 'any',
  着手: 'start', 開始: 'start', start: 'start', 完了: 'done', done: 'done',
};
export function parseDepends(text) {
  const rules = [];
  const errors = [];
  for (const part0 of String(text || '').split(/\s*;\s*/)) {
    const part = part0.trim().replace(/1 つでも/g, '1つでも');
    if (!part) continue;
    const m = /^(\S+)\s+(\S+)\s+(\S+)\s*(?:→|->)\s*([^:：\s]+)\s*[:：]\s*(.+)$/.exec(part);
    const r = m && { rel: DEP_WORD[m[1]], mode: DEP_WORD[m[2]], on: DEP_WORD[m[3]], do: DEP_WORD[m[4]], ids: m[5].split(/[,、\s]+/).map((s) => s.trim()).filter(Boolean) };
    if (!r || !['pred', 'succ'].includes(r.rel) || !['all', 'any'].includes(r.mode) || !['start', 'done'].includes(r.on) || !['start', 'done'].includes(r.do) || !r.ids.length) {
      errors.push(`読めない規則: ${part}`);
      continue;
    }
    rules.push(r);
  }
  return { rules, errors };
}
export function dependsText(rules) {
  return (rules || []).filter((r) => r && r.ids && r.ids.length)
    .map((r) => `${DEP_JA.rel[r.rel]} ${DEP_JA.mode[r.mode]} ${DEP_JA.on[r.on]} → ${DEP_JA.do[r.do]}: ${r.ids.join(', ')}`).join(' ; ');
}
// タスクが出来事（start = 着手した / done = 完了した）に達したか
export function taskReached(t, on) {
  if (!t) return false;
  if (on === 'done') return ['done', 'archived'].includes(t.status);
  return ['doing', 'waiting', 'review', 'blocked', 'done', 'archived'].includes(t.status) || !!t.claimedAt;
}
// 依存の判定に使う ID → タスク。開いているタスクは読んだもの、保管済みは本文を読まずにフォルダで決める（archive/ = done、archived/ = archived）
export function dependencyIndex(tasks, archivePaths = [], agedPaths = []) {
  const idx = new Map();
  const idOf = (p) => (/\/([^/]+)\.md$/.exec(p) || [])[1];
  for (const p of archivePaths) { const id = idOf(p); if (id) idx.set(id, { id, status: 'done', path: p }); }
  for (const p of agedPaths) { const id = idOf(p); if (id) idx.set(id, { id, status: 'archived', path: p }); }
  for (const t of tasks || []) if (t && t.id) idx.set(t.id, t);
  return idx;
}
// タスクの依存の状態。startBlocked: 「開始」の規則を満たしていない / doneReady: 「完了」の規則をすべて満たした
export function dependencyState(task, idx) {
  const res = { hasRules: false, startBlocked: false, doneReady: false, notes: [], warnings: [] };
  if (!task || !task.depends) return res;
  const { rules, errors } = parseDepends(task.depends);
  res.warnings.push(...errors);
  if (!rules.length) return res;
  res.hasRules = true;
  let doneRules = 0;
  let doneOk = true;
  for (const r of rules) {
    let hits = 0;
    const missing = [];
    for (const id of r.ids) {
      const o = idx.get(id);
      if (!o) { res.warnings.push(`依存のタスク ${id} が見つからない`); missing.push(id); continue; }
      if (o.status === 'dropped') res.warnings.push(`依存のタスク ${id} は取りやめ（dropped）`);
      if (taskReached(o, r.on)) hits += 1; else missing.push(id);
    }
    const ok = r.mode === 'all' ? hits === r.ids.length : hits >= 1;
    if (r.do === 'start' && !ok) { res.startBlocked = true; res.notes.push(`依存待ち（${dependsText([r])}。未: ${missing.join(', ')}）`); }
    if (r.do === 'done') { doneRules += 1; if (!ok) doneOk = false; }
  }
  res.doneReady = doneRules > 0 && doneOk;
  return res;
}
// 逆向きの関係（相手のタスクから見た依存）: ID → [{ from: 規則を書いたタスクの ID, rule }]
export function dependents(tasks) {
  const out = new Map();
  for (const t of tasks || []) {
    for (const r of parseDepends(t && t.depends).rules) {
      for (const id of r.ids) { if (!out.has(id)) out.set(id, []); out.get(id).push({ from: t.id, rule: r }); }
    }
  }
  return out;
}
// 「開始」の依存の循環。見つけた輪を 'A → B → A' の形で返す
export function dependencyCycles(tasks) {
  const edges = new Map();
  for (const t of tasks || []) {
    const ids = parseDepends(t && t.depends).rules.filter((r) => r.do === 'start').flatMap((r) => r.ids);
    if (ids.length) edges.set(t.id, ids);
  }
  const state = new Map();
  const stack = [];
  const cycles = [];
  const visit = (n) => {
    state.set(n, 1); stack.push(n);
    for (const m of edges.get(n) || []) {
      if (state.get(m) === 1) cycles.push([...stack.slice(stack.indexOf(m)), m].join(' → '));
      else if (!state.get(m)) visit(m);
    }
    stack.pop(); state.set(n, 2);
  };
  for (const n of edges.keys()) if (!state.get(n)) visit(n);
  return cycles;
}

// 並列数を上げる期間（state/boost.json）の状態。キットの Get-LoopBoost と同じ決まり:
// until が先の時刻で、sessions が 2 以上の整数のときだけ上げている（4 まで）。期限が空・過ぎた・読めないときは、上げない（一時停止とは逆）
export function parseBoost(text, now = Date.now()) {
  let j = null;
  try { j = JSON.parse(text || 'null'); } catch { j = null; }
  const s = (k) => (j && typeof j[k] === 'string' ? j[k] : '');
  const base = { exists: !!text, active: false, expired: false, sessions: 1, until: s('until'), by: s('by'), reason: s('reason'), setAt: s('setAt') };
  const t = Date.parse(base.until);
  const n = j && /^\d+$/.test(String(j.sessions)) ? Number(j.sessions) : 0;
  if (Number.isNaN(t) || !n) return base;
  if (t <= now) return { ...base, expired: true };
  return n >= 2 ? { ...base, active: true, sessions: Math.min(n, 4) } : base;
}

// エージェントの一時停止（state/pause.json）の状態。キットの Get-LoopPause と同じ決まり:
// until が先の時刻なら止めている。until が過ぎたら止めない（expired）。until が空・読めないときは、解除するまで止める（indefinite）
export function parsePause(text, now = Date.now()) {
  if (!text) return { exists: false, active: false, expired: false, indefinite: false, until: '', by: '', reason: '', setAt: '' };
  let j = null;
  try { j = JSON.parse(text); } catch { j = null; }
  const s = (k) => (j && typeof j[k] === 'string' ? j[k] : '');
  const base = { exists: true, until: s('until'), by: s('by'), reason: s('reason'), setAt: s('setAt') };
  const t = Date.parse(base.until);
  if (!base.until || Number.isNaN(t)) return { ...base, active: true, expired: false, indefinite: true };
  return { ...base, active: t > now, expired: t <= now, indefinite: false };
}
