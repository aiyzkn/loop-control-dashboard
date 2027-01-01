// loop-control ダッシュボード。
// ブラウザから GitHub の API（https://api.github.com）を、利用者の fine-grained の個人用トークンで読む。
// トークンに書き込みの権限があれば、タスクの書き換え・並べ替え・依頼の登録を、確認の画面（差分）のあと 1 回 = 1 コミットで書く。
// このページ（公開）には、データを置かない。読めるかどうかは、トークンの権限（非公開の loop-control を読めるか）で決まる。
// 表示はすべて textContent と、組み立てた href（github.com / gitlab.com と、このリポジトリの blob だけ）で入れる。
import { doneTime, filterDone, groupByDay, blobsQuery, blobsResult } from './done.js';
import {
  parseTask, sortTasks, parseInbox, pickFiles, ageText, isOrgMember,
  parseProject, parseRoster, findPullRequests, taskSignal, pcSignal, overallSignal,
  countByProject, countByDay, doneRatio, absText, usageView, nextResume, sleepView, sleepStateView, nextWakeView,
  taskPhase, runningTaskIds, PHASE_JA, PHASE_TURN, questionState, autoReloadHold, AUTO_RELOAD_MINUTES, reviewPrItems, prMergeOrder, prsFinished, compactPrs, section,
  DEP_JA, parseDepends, dependsText, dependencyState, dependencyIndex, dependents, dependencyCycles, parsePause,
} from './parse.js';
import { parseBoost, agentsWithoutPc, CLOUD_WORK_PATH } from './parse.js';
import {
  PRIORITIES, STATUSES, STAGES, staleChanges, kickRequestPath, kickRequest, applyTaskEdits, rebaseTaskEdits, flagFront, planReorder, priorityColumns, lineDiff, commitMessage, isoLocal,
  MERGE_METHODS, parsePrUrl, summarizeChecks, mergeVerdict, githubRepos, taskForPr,
  normalizeSlug, newTaskId, inboxEntry, appendToInbox, renderTask,
  tasksPathOf, reopenTask, addendumOnly, copyRequest, linkSegments, withPrNotes, mergeReported, changesFromItems,
  PAUSE_PATH, pauseUntil, pauseFile, BOOST_PATH, BOOST_SESSIONS, boostFile, bulkItems, commonValue,
} from './edit.js';
import { addReposFromUrls, parsePcPrs, openPrRows, authorPrsUrl } from './prs.js';
import { loadTokens, saveTokens, clearTokens, cleanTokens } from './tokens.js';
import { pickAnchor, anchorDelta } from './viewstate.js';
import { qrMatrix, qrPath } from './qr.js';
import { OPEN_STATUSES, projectSummary, matrix, shade, squarify, dayWindow, ganttRows, createdSeries, ribbonLayout, cumulative,
  calendarDays, sumDays, gridCells, timeTicks, limitRows, usageWindows, nightSpans, SUN_PLACE } from './viz.js';
import { TASK_STAGES, stageHint, taskStage, mergeQueue, MERGE_STEPS, mergeStep, currentItem, userWaits, afterMergeGuide, afterMergeStatus } from './flow.js';

const CONFIG = {
  org: 'aiyzkn',                 // 所属を確認する組織
  owner: 'aiyzkn',               // 指令リポジトリ
  repo: 'loop-control',
  api: 'https://api.github.com',
};
const SVG_NS = 'http://www.w3.org/2000/svg';

const $ = (id) => document.getElementById(id);
const el = (tag, attrs = {}, ...children) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'href') { e.href = v; e.rel = 'noopener noreferrer'; e.target = '_blank'; }
    else e.setAttribute(k, v);
  }
  for (const c of children) if (c != null) e.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return e;
};
const svg = (tag, attrs = {}, ...children) => {
  const e = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, String(v));
  for (const c of children) if (c != null) e.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return e;
};
// href が空なら、ただの文字にする
const link = (href, text, cls) => (href ? el('a', { href, class: cls }, text) : el('span', { class: cls }, text));
// 文の中の URL を、別のタブで開くリンクにする（質問・回答など、エージェントが書いた文。コピーしなくても開ける）
const linkify = (text) => linkSegments(text).map((p) => (p.url ? link(p.url, p.url) : p.text));
// ダイアログの右上の「×」（閉じる）。下の操作のボタンが画面の外に出ても閉じられるように。Esc でも閉じる
function closeX(dlg) {
  const b = el('button', { type: 'button', class: 'dlg-close', title: '閉じる（Esc）', 'aria-label': '閉じる' }, '×');
  b.addEventListener('click', () => { if (!busy) dlg.close(); });
  return b;
}

// ストレージそのものに触れない環境（設定で止めている場合は、参照しただけで例外）もあるので、包んで渡す
const storageOf = (name) => { try { return window[name]; } catch { return null; } };
let memoryTokens = [];   // 保存できない環境では、このページを開いている間だけ覚える
const storedTokens = () => { const t = loadTokens(storageOf('localStorage'), storageOf('sessionStorage')); return t.length ? t : memoryTokens; };
const mainToken = () => storedTokens()[0] || '';

async function gh(token, path, { raw = false, allow404 = false, method = 'GET', body } = {}) {
  const res = await fetch(CONFIG.api + path, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    cache: 'no-store',
  });
  if (allow404 && (res.status === 404 || res.status === 403)) return { status: res.status, body: null };
  if (!res.ok) {
    let detail = '';
    try { detail = (await res.json()).message || ''; } catch { }
    const err = new Error(`GitHub API ${res.status}: ${method} ${path}${detail ? `（${detail}）` : ''}`);
    err.status = res.status;
    err.detail = detail;
    throw err;
  }
  if (res.status === 204) return { status: 204, body: null };
  return { status: res.status, body: raw ? await res.text() : await res.json() };
}

// 2 本目からのトークンの持ち主を確かめる。使えなくても、ページの表示は止めない（{ error } を返す）
async function loadAltAccount(token) {
  try { return { token, login: (await gh(token, '/user')).body.login }; }
  catch (e) { return { error: e.status === 401 ? '無効か、期限が切れています（401）' : (e.message || String(e)) }; }
}
// { input } は欄に状態を出すため。使えないトークンには token を付けない
const loadAltAccounts = () => Promise.all(storedTokens().slice(1).map(async (input) => ({ input, ...(await loadAltAccount(input)) })));
// 使える 2 本目からのアカウント
const altAccounts = () => ((ctx && ctx.alts) || []).filter((a) => a.token);
// PR の読み取り: まず主のトークンで読み、読めなければ 2 本目からを順に使う。どれでも読めなければ body は null
async function ghAny(path) {
  let res = await gh(ctx.token, path, { allow404: true });
  for (const a of altAccounts()) {
    if (res.body) break;
    res = await gh(a.token, path, { allow404: true });
  }
  return res;
}
// そのリポジトリの PR に使うアカウント { token, login, canPush }。書き込めるほう（主を先）を選び、どれも書き込めなければ読めるほう。
// canPush は、権限を読めなければ undefined
function repoAccess(owner, repo) {
  const key = `${owner}/${repo}`.toLowerCase();
  if (!ctx.access.has(key)) {
    const { token, login } = ctx;
    const accounts = [{ token, login }, ...altAccounts()];
    const job = (async () => {
      let readable = null;
      for (const a of accounts) {
        const info = (await gh(a.token, `/repos/${owner}/${encodeURIComponent(repo)}`, { allow404: true })).body;
        const x = { token: a.token, login: a.login, canPush: info && info.permissions ? !!info.permissions.push : undefined };
        if (x.canPush) return x;
        if (info) readable ||= x;
      }
      return readable || { token, login, canPush: undefined };
    })();
    ctx.access.set(key, job);
    job.catch(() => ctx.access.delete(key));   // 失敗は覚えない（次に読み直す）
  }
  return ctx.access.get(key);
}

// 並列の数を絞って読む（API の二次的な制限を避ける）
async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k]); }
  });
  await Promise.all(workers);
  return out;
}

function setStatus(text, kind = '') {
  const s = $('status');
  s.textContent = text;
  s.className = 'status ' + kind;
}

async function load(token, { keepVerdicts = false, restore = null } = {}) {
  setStatus('確認中…');
  // 1. 利用者と、組織への所属
  const me = (await gh(token, '/user')).body;
  const altJob = loadAltAccounts();
  const membership = (await gh(token, `/user/memberships/orgs/${CONFIG.org}`, { allow404: true })).body;
  let membersStatus = 0;
  if (!membership) membersStatus = (await gh(token, `/orgs/${CONFIG.org}/members/${encodeURIComponent(me.login)}`, { allow404: true })).status;
  if (!isOrgMember(membership, membersStatus)) {
    throw Object.assign(new Error(`${me.login} は ${CONFIG.org} の組織のメンバーと確認できませんでした（トークンに組織の Members: Read が無い場合も、ここで止まります）`), { status: 'org' });
  }
  // 2. 指令リポジトリの一覧
  setStatus('読み込み中…');
  const repoInfo = (await gh(token, `/repos/${CONFIG.owner}/${CONFIG.repo}`)).body;
  const branch = repoInfo.default_branch;
  // 読んだ時点のコミットに固定して読む（書き込みのとき、ほかの変更との競合をこのコミットから見分ける）
  const head = await headOf(token, branch);
  const tree = (await gh(token, `${REPO()}/git/trees/${head.tree}?recursive=1`)).body;
  const entries = tree.tree || [];
  const files = pickFiles(entries);
  const read = (p) => gh(token, `${REPO()}/contents/${p.split('/').map(encodeURIComponent).join('/')}?ref=${head.sha}`, { raw: true }).then((r) => r.body);
  const [taskTexts, pcTexts, projectTexts, inboxText, rosterText, pcPrTexts] = await Promise.all([
    mapLimit(files.tasks, 6, read),
    mapLimit(files.pcs, 6, read),
    mapLimit(files.projects, 6, read),
    files.inbox ? read(files.inbox) : Promise.resolve(''),
    files.roster ? read(files.roster) : Promise.resolve(''),
    mapLimit(files.pcPrs, 6, read),
  ]);
  // エージェントの一時停止（state/pause.json。無ければ止めていない）
  const pauseText = entries.some((e) => e.type === 'blob' && e.path === PAUSE_PATH) ? await read(PAUSE_PATH) : '';
  // 並列数を上げる期間（state/boost.json。無ければふだんの数）
  const boostText = entries.some((e) => e.type === 'blob' && e.path === BOOST_PATH) ? await read(BOOST_PATH) : '';
  // クラウドの作業の実行の印（無ければ空）
  const cloudWorkText = entries.some((e) => e.type === 'blob' && e.path === CLOUD_WORK_PATH) ? await read(CLOUD_WORK_PATH) : '';
  const projects = new Map(files.projects.map((p, i) => { const x = parseProject(p, projectTexts[i]); return [x.id, x]; }));
  const tasks = sortTasks(files.tasks.map((p, i) => parseTask(p, taskTexts[i])));
  const pcs = pcTexts.map((t, i) => { try { return JSON.parse(t); } catch { return { agentId: files.pcs[i], error: '読めない' }; } });
  const inbox = parseInbox(inboxText);
  const roster = parseRoster(rosterText);
  // 書き込みに使う、読んだ時点の状態
  // 読み直しの間も、前に出した内容は消さない（消すと高さが縮んで、見ている位置がずれる）。
  // 完了の本文は、変わった・消えたファイルだけを捨てる。芝・未マージの PR・PR の状態は、前の値を出したまま読み直す
  const shas = new Map(entries.filter((e) => e.type === 'blob').map((e) => [e.path, e.sha]));
  for (const p of [...archivedTexts.keys()]) {
    if (ctx && ctx.blobs.has(p) && ctx.blobs.get(p) === shas.get(p)) continue;
    archivedTexts.delete(p);
    archivedCache?.delete(p);
  }
  contribStale = true;
  openPrsStale = true;
  if (!keepVerdicts) flowVerdicts.clear();   // マージの流れの承認の段で読んだ PR の状態（自動の読み直しでは保つ。マージの画面は読み直す）
  for (const [u, v] of prStateCache) if (typeof v === 'string') prStatePrev.set(u, v);
  prStateCache = new Map();   // マージ待ちのタスクの PR の状態も、読み込みのたびに読み直す
  ctx = {
    token, login: me.login, branch, head,
    alts: await altJob, access: new Map(),
    canWrite: !!(repoInfo.permissions && repoInfo.permissions.push),
    blobs: new Map(entries.filter((e) => e.type === 'blob').map((e) => [e.path, e.sha])),
    texts: new Map(files.tasks.map((p, i) => [p, taskTexts[i]])),
    tasks,
    inboxPath: files.inbox, inboxText,
    taskPaths: [...files.tasks, ...files.archived],
    projectIds: [...projects.keys()].sort(),
  };
  view = {
    branch, tasks, pcs, inbox, projects, roster, pauseText, boostText, cloudWorkText,
    pcPrs: pcPrTexts.map(parsePcPrs).filter(Boolean),
    archivedCount: files.archived.length,
    agedCount: (files.aged || []).length,
    paths: entries.filter((e) => e.type === 'blob').map((e) => e.path),
    files, truncated: tree.truncated,
  };
  // 描く直前の位置を覚えて、描いた後に戻す（最初の読み込みは、前に保存した位置）
  const shown = !$('main').hidden;
  const anchor = shown ? currentAnchor() : restore?.anchor;
  const inner = shown ? innerScrolls() : restore?.inner;
  render(view);
  if (anchor) holdPosition(anchor, inner);
  newRequestForm = ctx.canWrite ? buildNewRequestForm(roster) : null;
  $('newRequestBtn').hidden = !ctx.canWrite;
  if (!shown) $('tokenBox').open = false;   // 表示し直したときは、入力の画面を閉じる（表示中の読み直しでは、開いたままにする）
  showAccounts();
  setStatus(`${me.login} として表示しています（${new Date().toLocaleString()} 時点${autoReloadMinutes() ? `。${autoReloadMinutes()} 分ごとに自動で再読み込みします（操作中は見送り）` : '。自動では再読み込みしません'}）${ctx.canWrite ? '。書き込みできます' : '。書き込みの権限が無いので、参照だけです'}`, 'ok');
}

// 「トークン」の中の、トークンごとの入力欄。保存済みの値を入れておき（伏せ字）、足す・消すをして「適用」する
function tokenRow(value = '') {
  const input = el('input', { type: 'password', class: 'token-input', placeholder: 'github_pat_…', spellcheck: 'false', autocomplete: 'off' });
  input.value = value;
  const remove = el('button', { type: 'button', class: 'mini token-remove' }, '欄を削除');
  const row = el('li', { class: 'token-row' }, el('span', { class: 'token-role sub' }), input, remove, el('span', { class: 'token-owner sub', role: 'status' }));
  remove.addEventListener('click', () => {
    row.remove();
    if (!$('tokenList').children.length) $('tokenList').append(tokenRow());
    labelTokenRows();
  });
  return row;
}
function labelTokenRows() {
  [...$('tokenList').children].forEach((row, i) => {
    const name = i === 0 ? '1（主）' : String(i + 1);
    row.querySelector('.token-role').textContent = name;
    row.querySelector('.token-input').setAttribute('aria-label', `トークン ${name}`);
    row.querySelector('.token-remove').setAttribute('aria-label', `トークン ${name} の欄を削除`);
  });
}
// 保存済みのトークンで欄を作り直す。空のときは、主と、もう 1 本の欄を出す
function fillTokenRows() {
  const tokens = storedTokens();
  $('tokenList').replaceChildren(...(tokens.length ? tokens : ['', '']).map((t) => tokenRow(t)));
  labelTokenRows();
  showAccounts();
}
// 欄の下に、そのトークンの持ち主（使えないときは理由）を出す
function showAccounts() {
  if (!ctx) return;
  const byToken = new Map([[ctx.token, { login: ctx.login }], ...ctx.alts.map((a) => [a.input, a])]);
  for (const row of $('tokenList').children) {
    const a = byToken.get(row.querySelector('.token-input').value.trim());
    const s = row.querySelector('.token-owner');
    s.className = 'token-owner sub' + (a && a.error ? ' warn-text' : '');
    s.textContent = !a ? '' : a.error ? `使えません: ${a.error}` : `${a.login} のトークンを使っています`;
  }
}

let view = null;          // 表示に使った材料（書き込みの後は、ここを手元で直して描き直す）

// 書き込みの後に、全体を読み直さず、書いたファイルだけを手元の状態に反映して描き直す（API は tree の 1 回だけ）。
// changes = [{ path, content }]、commit = { sha, tree }。
// 書いていないファイルの blob の sha は、読んだ時点のままにする（ほかで変わっていたら、次の書き込みで競合として止めるため）
async function applyLocal(changes, commit) {
  ctx.head = commit;
  let now = null;
  try { now = new Map(((await gh(ctx.token, `${REPO()}/git/trees/${commit.tree}?recursive=1`)).body.tree || []).map((e) => [e.path, e.sha])); } catch { }
  for (const c of changes) {
    if (c.path === PAUSE_PATH) view.pauseText = c.content || '';   // エージェントの一時停止の設定・解除
    if (c.path === BOOST_PATH) view.boostText = c.content || '';   // 並列数を上げる期間の設定・解除
    if (c.content === null) {
      // 消したファイル（archive/ から tasks/ へ戻したときの、元の archive/ のファイル）
      ctx.blobs.delete(c.path);
      view.files.archived = view.files.archived.filter((p) => p !== c.path);
      view.paths = view.paths.filter((p) => p !== c.path);
      ctx.taskPaths = ctx.taskPaths.filter((p) => p !== c.path);
      if (archivedCache) archivedCache.delete(c.path);
      archivedTexts.delete(c.path);
      continue;
    }
    // 読めなければ消しておく（次にこのファイルを書くとき、ほかで変わっていなくても競合として止まる。「再読み込み」で直る）
    if (now && now.has(c.path)) ctx.blobs.set(c.path, now.get(c.path)); else ctx.blobs.delete(c.path);
    if (view && !view.paths.includes(c.path)) view.paths.push(c.path);   // 即時実行の依頼中の印などに使う
    if (c.path === ctx.inboxPath) {
      ctx.inboxText = c.content;
      view.inbox = parseInbox(c.content);
      continue;
    }
    if (/^projects\/[^/]+\/archive\/[^/]+\.md$/.test(c.path)) {
      // 完了したタスクへの追記（archive/ のまま）
      archivedTexts.set(c.path, c.content);
      (archivedCache ||= new Map()).set(c.path, parseTask(c.path, c.content));
      continue;
    }
    if (!/^projects\/[^/]+\/tasks\/[^/]+\.md$/.test(c.path)) continue;
    if (!ctx.texts.has(c.path)) {
      view.files.tasks.push(c.path);
      view.paths.push(c.path);
      ctx.taskPaths.push(c.path);
    }
    ctx.texts.set(c.path, c.content);
    ctx.tasks = sortTasks([...ctx.tasks.filter((x) => x.path !== c.path), parseTask(c.path, c.content)]);
  }
  view.tasks = ctx.tasks;
  view.archivedCount = view.files.archived.length;
  render(view);
}

// ---- 書き込み（1 回の操作 = 1 コミット。Git Data API） ----

let ctx = null;          // 読んだ時点の状態（load が作る）
let busy = false;        // 送っている間は、ほかの操作をしない
const REPO = () => `/repos/${CONFIG.owner}/${CONFIG.repo}`;

async function headOf(token, branch) {
  const ref = (await gh(token, `${REPO()}/git/ref/heads/${encodeURIComponent(branch)}`)).body;
  const commit = (await gh(token, `${REPO()}/git/commits/${ref.object.sha}`)).body;
  return { sha: ref.object.sha, tree: commit.tree.sha };
}

class Conflict extends Error {}

// 競合のあと、1 つのファイルの最新を読み直し、手元の控え（本文と blob）を更新する。当て直し（rebuild）に使う
const refreshFile = async (path) => (await refreshFiles([path])).get(path);
// 複数のファイル（一括変更）。tree は 1 回だけ読み、本文は blob が変わったものだけ読む。返すのは Map(path → 最新の本文)
async function refreshFiles(paths) {
  const { token, branch } = ctx;
  const head = await headOf(token, branch);
  const sha = new Map(((await gh(token, `${REPO()}/git/trees/${head.tree}?recursive=1`)).body.tree || []).map((e) => [e.path, e.sha]));
  const gone = paths.filter((p) => !sha.has(p));
  if (gone.length) throw new Error(`${gone.join('、')} が見つかりません（移動・削除された可能性があります）。「再読み込み」で確認してください`);
  const texts = await mapLimit(paths, 6, async (p) => (ctx.blobs.get(p) === sha.get(p) && ctx.texts && ctx.texts.has(p) ? ctx.texts.get(p)
    : (await gh(token, `${REPO()}/contents/${p.split('/').map(encodeURIComponent).join('/')}?ref=${head.sha}`, { raw: true })).body));
  paths.forEach((p, i) => { ctx.blobs.set(p, sha.get(p)); if (ctx.texts) ctx.texts.set(p, texts[i]); });
  return new Map(paths.map((p, i) => [p, texts[i]]));
}

// changes = [{ path, content }]。読んだ時点から、書き換えるファイルがほかで変わっていたら、上書きせずに Conflict。
// ほかのファイルだけが変わっていた（PC の状況の更新など）なら、最新の上に積む。
// 先頭が手元の ctx.head と同じでも、必ず blob を比べる: 自分の書き込みのあと applyLocal が ctx.head を進めるが、
// 書いていないファイルの blob は読んだ時点のままなので、その間にエージェントが push した変更を見落とす（2026-11-21 に古い版で上書きした）
async function commitChanges(changes, message) {
  const { token, branch } = ctx;
  let base = await headOf(token, branch);
  const now = (await gh(token, `${REPO()}/git/trees/${base.tree}?recursive=1`)).body.tree || [];
  const moved = staleChanges(changes, now, ctx.blobs);
  if (moved.length) throw new Conflict(`読んだ後に、ほかで書き換えられています: ${moved.join('、')}`);
  const tree = (await gh(token, `${REPO()}/git/trees`, {
    method: 'POST',
    // content が null のものは消す（archive/ → tasks/ の移動など）
    body: { base_tree: base.tree, tree: changes.map((c) => (c.content === null
      ? { path: c.path, mode: '100644', type: 'blob', sha: null }
      : { path: c.path, mode: '100644', type: 'blob', content: c.content })) },
  })).body;
  const commit = (await gh(token, `${REPO()}/git/commits`, { method: 'POST', body: { message, tree: tree.sha, parents: [base.sha] } })).body;
  try {
    await gh(token, `${REPO()}/git/refs/heads/${encodeURIComponent(branch)}`, { method: 'PATCH', body: { sha: commit.sha, force: false } });
  } catch (e) {
    // fast-forward にならない = 送る間に、ほかの push が入った。作ったコミットは捨てる（どこからも指されない）
    if (e.status === 422) throw new Conflict('送信している間に、ほかの書き込みが入りました');
    throw e;
  }
  return { sha: commit.sha, tree: tree.sha };
}

// 送る（確認の画面から、または並べ替えで確認を省いたとき）。成功したら手元に反映して描き直す（全体は読み直さない）
async function sendChanges(items, message) {
  const changes = changesFromItems(items);
  const commit = await commitChanges(changes, message);
  await applyLocal(changes, commit);
  setStatus(`保存しました（${commit.sha.slice(0, 7)}・${new Date().toLocaleTimeString()}）。ほかの変更は「再読み込み」で取り込みます`, 'ok');
}

function writeError(e) {
  return e instanceof Conflict
    ? `${e.message}。上書きはしていません。「再読み込み」で最新を読んでから、やり直してください`
    : e.status === 403 || e.status === 404
      ? `書き込めませんでした（${e.status}）。トークンに Contents: Read and write の権限があるか確認してください`
      : (e.message || String(e));
}

// 確認の画面: 差分を見せ、「送信」でコミットする。items = [{ path, before, after }]
// back があれば「戻る」で前の画面へ、onSent は送れた後に呼ぶ
// rebuild があれば、競合（読んだ後に同じファイルがほかで変わった）のとき、最新の内容に入力を当て直した items を作り、確認の画面を出し直す
function confirmAndSend(title, items, message, { back, onSent, note, rebuild } = {}) {
  const dlg = $('dialog');
  const body = el('div', { class: 'dlg-body' },
    note ? el('p', { class: 'note' }, note) : null,
    el('p', { class: 'sub' }, `コミット: ${message}`),
    ...items.map((it) => el('div', { class: 'diff-file' },
      el('div', { class: 'diff-path' }, link(blobUrl(ctx.branch, it.path), it.path)),
      el('pre', { class: 'diff' }, ...lineDiff(it.before, it.after, 1).map((d) =>
        el('span', { class: d.kind === '+' ? 'add' : d.kind === '-' ? 'del' : d.kind === '…' ? 'gap' : '' }, `${d.kind === '…' ? '…' : d.kind} ${d.text}\n`))))));
  const msg = el('p', { class: 'status', role: 'status' });
  const send = el('button', { type: 'button', class: 'primary' }, `送信（${items.length} ファイル・1 コミット）`);
  const cancel = el('button', { type: 'button' }, 'キャンセル');
  cancel.addEventListener('click', () => dlg.close());
  send.addEventListener('click', async () => {
    if (busy) return;
    busy = true; send.disabled = true; cancel.disabled = true;
    msg.textContent = '送信中…'; msg.className = 'status';
    try {
      await sendChanges(items, message);
      if (onSent) onSent();
      dlg.close();
    } catch (e) {
      if (e instanceof Conflict && rebuild) {
        try {
          msg.textContent = '最新の内容を読み込み中…';
          const again = await rebuild();
          busy = false;
          if (!again) { msg.className = 'status'; msg.textContent = '最新の内容には、すでに同じ変更が入っています。閉じて「再読み込み」してください'; return; }
          confirmAndSend(title, again, message, { back, onSent, rebuild,
            note: [REBUILT_NOTE, note].filter(Boolean).join(' ') });
          return;
        } catch (e2) {
          msg.className = 'status error';
          msg.textContent = writeError(e2 instanceof Conflict ? e2 : e);
        }
      } else {
        msg.className = 'status error';
        msg.textContent = writeError(e);
      }
    } finally {
      busy = false; send.disabled = false; cancel.disabled = false;
    }
  });
  let backBtn = null;
  if (back) {
    backBtn = el('button', { type: 'button' }, '戻る');
    backBtn.addEventListener('click', () => { if (!busy) back(); });
  }
  dlg.replaceChildren(el('h2', {}, title), body, msg, el('div', { class: 'dlg-actions' }, cancel, backBtn, send));
  if (!dlg.open) dlg.showModal();
}

const WHO = () => `dashboard:${ctx.login}`;
const REBUILT_NOTE = '読み込んだ後に、ほかの書き込み（エージェントの記録など）でファイルが変わっていたため、最新の内容に入力を当て直しました。差分を確認して、もう一度 [送信] を押してください。';

// マージ待ち（review）のタスクの PR の状態を読み、すべてマージ済み・閉じていれば、表示を「マージ済み・Claude 確認待ち」にする
// （t.prsFinished。値の status は書き換えない。書き換えは利用者が「Claude に戻す」で行う。PC の kick.ps1 も同じ状態を検知してセッションを起こす）。
// GitHub の PR だけを読む（GitLab の MR を含むタスクは対象にしない）。読んだ状態は読み込みのたびに捨てる
let prStateCache = new Map();   // PR の URL → 'open' | 'merged' | 'closed'、読んでいる間は Promise
function fetchPrState(u) {
  const pr = parsePrUrl(u);
  const job = ghAny(`/repos/${pr.owner}/${pr.repo}/pulls/${pr.number}`)
    .then((res) => { const b = res.body; prStateCache.set(u, b ? (b.merged ? 'merged' : b.state === 'open' ? 'open' : 'closed') : 'open'); })
    .catch(() => { prStateCache.set(u, 'open'); });   // 読めなければマージ待ちのまま
  prStateCache.set(u, job);
  return job;
}
const prStatePrev = new Map();   // 前の読み込みで分かった状態（読み直す間の表示に使う）
const prStateOf = (u) => { const v = prStateCache.get(u); return typeof v === 'string' ? v : prStatePrev.get(u); };
// タスクの表の PR（GitHub のもの）の状態を読む。新しく読んだものがあれば、読み終わってから 1 回だけ描き直す（マージ済みを行から外すため）
function loadTaskPrStates(urls) {
  if (!ctx || !ctx.token) return;
  const jobs = [...new Set(urls)].filter((u) => parsePrUrl(u) && !prStateCache.has(u)).map(fetchPrState);
  if (jobs.length) Promise.allSettled(jobs).then(() => { if (view) render(view); });
}
function checkReviewPrs(tasks, projects) {
  if (!ctx || !ctx.token) return;
  let changed = false;
  const pending = [];
  for (const t of tasks) {
    if (t.status !== 'review') continue;
    const all = reviewPrItems(t, (projects.get(t.project) || {}).repos || []);
    const urls = all.filter((x) => parsePrUrl(x.url)).map((x) => x.url);
    if (!urls.length || urls.length !== all.length) continue;
    const states = urls.map((u) => prStateCache.get(u));
    if (states.every((x) => typeof x === 'string')) {
      const f = prsFinished(states);
      if (!!t.prsFinished !== f) { t.prsFinished = f; changed = true; }
      continue;
    }
    for (const u of urls) {
      const cur = prStateCache.get(u);
      if (cur instanceof Promise) { pending.push(cur); continue; }
      if (cur) continue;
      pending.push(fetchPrState(u));
    }
  }
  if (changed && view) queueMicrotask(() => render(view));
  else if (pending.length) Promise.allSettled(pending).then(() => { if (view) { checkReviewPrs(view.tasks, view.projects); renderMergeFlow(view); } });
}

// 書き換えに、同じコミットで即時実行の依頼（state/kick/<ID>.json）を足す。足したら true
function withKick(items, agentId, taskId) {
  items.push({ path: kickRequestPath(agentId), before: '', after: kickRequest({ by: WHO(), task: taskId }), overwrite: true });
  return true;
}
const KICK_NOTE = (agentId, taskId) => `同じコミットで、${agentId} の PC に即時実行の依頼（タスク ${taskId}）を書きます。PC は 3 分ごとに見に行き、ほかのセッションが手を動かしていなければセッションを起こします（スマートフォンから保存したときも、PC が起きていれば進みます）`;

// 即時実行の依頼: 指令リポジトリに state/kick/<ID>.json を書く（1 コミット）。PC が 3 分ごと（kick.pollMinutes）に見に行き、
// ほかのセッションが手を動かしていなければ、新しいウィンドウでセッションを起こす。PC に HTTP の口は開けない
function requestKick(agentId, task = '', { back } = {}) {
  if (!ctx || !ctx.canWrite || busy) return;
  let path, after;
  try { path = kickRequestPath(agentId); after = kickRequest({ by: WHO(), task }); }
  catch (e) { setStatus(e.message, 'error'); return; }
  const title = task ? `このタスクを実行: ${task}（${agentId}）` : `今すぐ実行: ${agentId}`;
  confirmAndSend(title, [{ path, before: '', after, overwrite: true }], commitMessage(ctx.login, task ? 'このタスクを実行' : '今すぐ実行', task ? [task] : []), {
    back,
    note: `${agentId} の PC が、${task ? `タスク ${task} を先に再開・着手する` : '/auto-loop next を行う'}セッションを起こします。PC は 3 分ごとに見に行くので、起きるまで最大で 3 分と少しかかります。ほかのセッションが手を動かしている・上限の解除待ちのときは、空くまで待ちます（依頼は残ります）。結果は「PC」の表の「即時実行」に出ます`,
  });
}

// ---- 期限つきの設定: エージェントの一時停止（state/pause.json。キットの pause.ps1 と同じ。20261218-claude-usage-pause）と、
//      並列数を上げる期間（state/boost.json。キットの boost.ps1 と同じ。20261224-boost-parallel-period） ----
// 止めている間の帯と、設定・解除のボタン。期限までは、キットが Claude を起こす動き（自動起動・即時実行・上限からの再開・クラウドの起票）が止まる
const PAUSE_EFFECT = '止めている間は、PC の自動起動（ログオン・スリープ解除・一定間隔・週の解除時刻・確認の復帰）、「今すぐ実行」「このタスクを実行」、上限からの自動再開（auto-resume-global）、クラウドの起票・マージ待ちの確認が動きません。いま動いているセッションと、手で開いたセッションは止めません。期限を過ぎると、自動で元に戻ります。PC には、見回り（3 分ごと）で届きます';
const BOOST_EFFECT = '上げている間は、同じ PC で同時に動かす Claude のセッションを、ふだんの 1 本から選んだ本数まで増やします。PC の見回りが、およそ 10 分ごとに 1 本ずつ起こします。トークンの消費が増え、使用上限に早く達します。一時停止・上限の解除待ち・緊急と単独のタスクの着手中は増やしません。期限が過ぎると、ふだんの 1 本に戻ります（動いているセッションは止めません）';
// 期限つきの設定（一時停止・並列数を上げる）の帯を、上から順に並べる。どちらも設定していなければ、ボタンだけを 1 行に並べる
function renderPeriods({ pauseText, boostText }, now) {
  const box = $('pauseBar');
  if (!box) return;
  const canWrite = ctx && ctx.canWrite;
  const p = parsePause(pauseText, now), b = parseBoost(boostText, now);
  const when = (iso) => { const t = Date.parse(iso); return Number.isNaN(t) ? iso : new Date(t).toLocaleString(); };
  const button = (label, fn, cls = 'mini') => { if (!canWrite) return null; const x = el('button', { type: 'button', class: cls }, label); x.addEventListener('click', fn); return x; };
  const bar = (cls, title, range, x, effect, ...actions) => el('div', { class: `pause-bar ${cls}`, role: 'status' },
    el('strong', {}, title), el('span', {}, range),
    x.by ? el('span', { class: 'sub' }, ` ${x.by} が設定`) : null, x.reason ? el('span', { class: 'sub' }, `。理由: ${x.reason}`) : null,
    el('div', { class: 'sub' }, effect), el('div', { class: 'pause-actions' }, ...actions));
  const rows = [];
  if (p.active) rows.push(bar('active', 'エージェントの一時停止中', p.indefinite ? '（期限なし。解除するまで）' : `（${when(p.until)} まで）`, p, PAUSE_EFFECT,
    button('一時停止を解除', () => clearPeriod('pause', pauseText), 'mini primary'), button('期限を変更', () => openPeriodDialog('pause', pauseText))));
  if (b.active) rows.push(bar('boost', `並列数を上げています: 同じ PC で ${b.sessions} 本まで`, `（${when(b.until)} まで）`, b, p.active ? '一時停止が優先なので、解除するまで Claude は起きません' : BOOST_EFFECT,
    button('ふだんの数に戻す', () => clearPeriod('boost', boostText), 'mini primary'), button('本数・期限を変更', () => openPeriodDialog('boost', boostText))));
  if (canWrite && !(p.active && b.active)) rows.push(el('div', { class: 'pause-bar' }, el('div', { class: 'pause-actions' },
    p.active ? null : button('エージェントを一時停止…', () => openPeriodDialog('pause', pauseText)),
    b.active ? null : button('並列数を上げる…', () => openPeriodDialog('boost', boostText))),
  el('div', { class: 'sub' }, [
    p.active ? '' : p.expired ? `前の一時停止（${when(p.until)} まで）は期限切れ` : '一時停止: キットの外で Claude を使いたい期間、自動の動きを止めます',
    b.active ? '' : b.expired ? `前の並列数の設定（${when(b.until)} まで）は期限切れ` : '並列数を上げる: 使用上限に余裕がある期間、同時に動かすセッションを増やして早く進めます'].filter(Boolean).join('。'))));
  box.replaceChildren(...rows);
  box.hidden = !rows.length;
}

// 期限つきの設定の違い。どちらも、期限・理由を選び、確認の画面（差分）のあと 1 コミットで書く
const PERIODS = {
  pause: { path: PAUSE_PATH, title: 'エージェントの一時停止', effect: PAUSE_EFFECT, reason: '例 ほかの作業に利用枠を使う（任意）', log: '一時停止', file: pauseFile,
    clearTitle: 'エージェントの一時停止を解除', clearLog: '一時停止を解除',
    clearNote: '解除すると、PC は見回り（3 分ごと）で auto-resume-global・週の起動を戻し、次のきっかけ（ログオン・スリープ解除・一定間隔・確認の復帰・「今すぐ実行」）から、ふだんどおり動きます。クラウドの起票も、次の実行から動きます' },
  boost: { path: BOOST_PATH, title: '並列数を上げる', effect: BOOST_EFFECT, reason: '例 使用上限が 2 倍の期間（任意）', log: '並列数を上げる', file: boostFile,
    clearTitle: '並列数をふだんの数に戻す', clearLog: '並列数を戻す',
    clearNote: '戻すと、PC は次の見回り（3 分ごと）から、同じ PC で同時に動かすセッションを 1 本にします。いま動いているセッションは止めません' },
};

// 設定（期限を変えるときも）: 日数か日付と、理由（並列数は本数も）
function openPeriodDialog(kind, before) {
  if (!ctx || !ctx.canWrite || busy) return;
  const K = PERIODS[kind];
  const dlg = $('dialog');
  const days = el('input', { type: 'number', min: '0.5', max: '366', step: '0.5', value: '3', name: 'days' });
  const date = el('input', { type: 'date', name: 'date' });
  const byDays = el('input', { type: 'radio', name: 'kind', value: 'days', checked: 'checked' });
  const byDate = el('input', { type: 'radio', name: 'kind', value: 'date' });
  date.addEventListener('input', () => { byDate.checked = true; });
  days.addEventListener('input', () => { byDays.checked = true; });
  const reason = el('input', { type: 'text', name: 'reason', maxlength: '200', placeholder: K.reason });
  const cur = parseBoost(before);
  const sessions = kind === 'boost' ? el('select', { name: 'sessions' }, ...BOOST_SESSIONS.map((n) => el('option', { value: String(n) }, `${n} 本`))) : null;
  if (sessions) sessions.value = String(cur.active ? cur.sessions : BOOST_SESSIONS[0]);
  const msg = el('p', { class: 'status', role: 'status' });
  const next = el('button', { type: 'button', class: 'primary' }, '次へ（差分を表示）');
  const cancel = el('button', { type: 'button' }, 'キャンセル');
  cancel.addEventListener('click', () => dlg.close());
  next.addEventListener('click', () => {
    let until, after;
    try {
      until = byDate.checked ? pauseUntil({ date: date.value }) : pauseUntil({ days: days.value });
      after = K.file({ until, by: WHO(), reason: reason.value, ...(sessions ? { sessions: sessions.value } : {}) });
    } catch (e) { msg.className = 'status error'; msg.textContent = e.message; return; }
    confirmAndSend(K.title, [{ path: K.path, before: before || '', after, overwrite: true }],
      commitMessage(ctx.login, `${K.log}${sessions ? `（${sessions.value} 本）` : ''} ${until.toLocaleDateString()} ${until.toLocaleTimeString().slice(0, 5)} まで`), {
        back: () => openPeriodDialog(kind, before),
        note: K.effect,
      });
  });
  dlg.replaceChildren(el('div', { class: 'dlg-head' }, el('h2', {}, K.title), closeX(dlg)),
    el('div', { class: 'dlg-body period-form' },
      el('p', { class: 'note' }, K.effect),
      sessions ? el('label', {}, '同時に動かすセッション（PC ごと） ', sessions) : null,
      el('label', { class: 'check' }, byDays, ' いまから ', days, ' 日'),
      el('label', { class: 'check' }, byDate, ' ', date, ' の終わりまで'),
      el('label', {}, '理由 ', reason)),
    msg, el('div', { class: 'dlg-actions' }, cancel, next));
  if (!dlg.open) dlg.showModal();
}

function clearPeriod(kind, before) {
  if (!ctx || !ctx.canWrite || busy) return;
  const K = PERIODS[kind];
  confirmAndSend(K.clearTitle, [{ path: K.path, before: before || '', after: '', remove: true, overwrite: true }], commitMessage(ctx.login, K.clearLog), { note: K.clearNote });
}

// タスクの書き換えの画面（先頭の priority・status・stage・assignee・paused・keep_session・chrome、質問への回答、ログのメモ）
function openEditor(t) {
  if (!ctx || !ctx.canWrite || busy) return;
  const text = ctx.texts.get(t.path);
  const dlg = $('dialog');
  const select = (name, values, cur, labels = {}) => {
    const s = el('select', { name });
    for (const v of values) { const o = el('option', { value: v }, labels[v] ? `${labels[v]}（${v}）` : v); if (v === cur) o.selected = true; s.append(o); }
    if (!values.includes(cur)) { const o = el('option', { value: cur }, cur || '（なし）'); o.selected = true; s.prepend(o); }
    return s;
  };
  const f = {
    priority: select('priority', PRIORITIES, t.priority, PRIORITY_JA),
    status: select('status', STATUSES, t.status, STATUS_JA),
    stage: select('stage', STAGES, t.stage),
    assignee: el('input', { name: 'assignee', value: t.assignee, spellcheck: 'false' }),
    paused: el('input', { type: 'checkbox', name: 'paused' }),
    pausedReason: el('input', { name: 'pausedReason', value: t.paused && t.pausedRaw.toLowerCase() !== 'true' ? t.pausedRaw : '', placeholder: '（任意）理由。空なら true', spellcheck: 'false' }),
    keepSession: el('input', { type: 'checkbox', name: 'keepSession' }),
    chrome: el('input', { type: 'checkbox', name: 'chrome' }),
    computerUse: el('input', { type: 'checkbox', name: 'computer_use' }),
  };
  f.paused.checked = !!t.paused;
  f.keepSession.checked = !!t.keepSession;
  f.chrome.checked = !!t.chrome;
  f.computerUse.checked = !!t.computerUse;
  const deps = depsEditor(t);
  // チェックボックスと文字を 1 行に（行全体が label なので、label を入れ子にしない）
  const check = (input, label) => el('span', { class: 'check' }, input, el('span', {}, label));
  const openCount = t.questions.filter((q) => questionState(q) === 'open').length;
  const answers = t.questions.map((q) => ({ q, input: el('input', { name: q.id, placeholder: q.answer ? '置き換えるときだけ書く' : '回答を書く', spellcheck: 'false' }) }));
  // マージ待ち（review）のタスクは、マージしてもらう PR / MR を、質問と同じ形で出す。一言は任意（未入力でも「（まだ）」を出さない）
  const prProject = view && view.projects ? view.projects.get(t.project) : null;
  const prItems = reviewPrItems(t, prProject ? prProject.repos : []).map((x) => ({
    x, input: el('input', { name: `pr-${x.label}`, placeholder: '（任意）この PR について一言。指示として残します', spellcheck: 'false' }),
  }));
  const note = el('input', { name: 'log', placeholder: '（任意）ログに残すメモ。空なら変更の要約', spellcheck: 'false' });
  // 質問への回答とは別の、その場で思いついた指示。「利用者への質問と回答」の末尾に「- 指示（日付、書き手）: …」で足す
  const instruction = el('textarea', { name: 'instruction', rows: '3', placeholder: '（任意）質問への回答とは別に、エージェントへの指示・追加の依頼。複数行で書けます', spellcheck: 'false' });
  const row = (label, input, sub) => el('label', { class: 'field' }, el('span', {}, label), input, sub ? el('span', { class: 'sub' }, sub) : null);
  // 「マージしました」の報告（一言・指示の欄）があれば、マージ待ちから作業中（doing）に戻す。GitLab の MR など、状態を読めないものは報告を信じる
  const reportsMerged = () => t.status === 'review' && mergeReported(prItems.map((p) => ({ state: p.state, readable: !!parsePrUrl(p.x.url) && !p.unread, text: p.input.value })), instruction.value);
  // このタスクを実行（即時実行の依頼）。宛先は担当のエージェント、無ければ PC の状況のあるエージェントから選ぶ
  const agentIds = [...new Set([t.claimedBy, ...((view && view.pcs) || []).map((p) => p.agentId)].filter((x) => x && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(x)))];
  let kickRow = null;
  let target = null;
  // 保存と同時にこのタスクを実行（即時実行の依頼を同じコミットで書く）。作業中（doing）にする・回答で doing に戻るときは既定でオン。
  // 利用者が触ったら、その後は自動で変えない
  const autoKick = el('input', { type: 'checkbox', name: 'autoKick' });
  let autoKickTouched = false;
  autoKick.addEventListener('change', () => { autoKickTouched = true; });
  if (agentIds.length && !t.paused && !['done', 'dropped', 'draft'].includes(t.status)) {   // 一時停止のタスクは起こさない（kick.ps1 も見送る）
    target = select('kickAgent', agentIds, t.claimedBy && agentIds.includes(t.claimedBy) ? t.claimedBy : agentIds[0]);
    const kick = el('button', { type: 'button' }, 'このタスクを実行');
    kick.addEventListener('click', () => requestKick(target.value, t.id, { back: () => openEditor(t) }));
    kickRow = el('div', {}, el('h3', {}, '即時実行'),
      el('div', { class: 'fields' },
        row('保存と同時に実行', check(autoKick, '保存と同時にこのタスクを実行する'), '「差分を表示」→「送信」で、書き換えと一緒に即時実行の依頼も書きます（1 コミット）。作業中（doing）にするとき・回答で doing に戻るときは既定でオン。スマートフォンから指示したときも、PC が起きていれば数分で始まります'),
        row('実行するエージェント', target, t.claimedBy ? `担当のエージェント以外を選ぶと、選んだエージェントの PC が、依頼を担当の ${t.claimedBy} に回します（エスカレーション。届くまで最大で 2 回の見回り分）` : '着手できる（assignee が合う）エージェントを選ぶ。合わないエージェントを選ぶと、assignee のエージェント（ID で指定されているとき）に依頼を回します')),
      kick);
    const predict = () => {
      if (autoKickTouched) return;
      const toDoing = f.status.value === 'doing' && t.status !== 'doing';
      const opens = answers.filter((a) => !a.q.answer);
      const reported = f.status.value === t.status && reportsMerged();
      const allAnswered = f.status.value === t.status && ['waiting', 'review'].includes(t.status) && opens.length > 0 && opens.every((a) => a.input.value.trim());
      autoKick.checked = toDoing || allAnswered || reported;
    };
    f.status.addEventListener('change', predict);
    for (const a of answers) a.input.addEventListener('input', predict);
    for (const p of prItems) p.input.addEventListener('input', predict);
    instruction.addEventListener('input', predict);
    predict();
  }
  const msg = el('p', { class: 'status', role: 'status' });
  const next = el('button', { type: 'button', class: 'primary' }, '差分を表示');
  const cancel = el('button', { type: 'button' }, 'キャンセル');
  cancel.addEventListener('click', () => dlg.close());
  next.addEventListener('click', () => {
    const ans = {};
    for (const a of answers) if (a.input.value.trim()) { const v = a.input.value.trim(); ans[a.q.id] = `${isoLocal().slice(0, 10)}${/^[「『（(]/.test(v) ? '' : ' '}${v}`; }
    try {
      const edits = {
        front: {
          priority: f.priority.value, status: f.status.value, stage: f.stage.value, assignee: f.assignee.value,
          ...flagFront({ paused: t.pausedRaw, keep_session: t.keepSessionRaw, chrome: t.chromeRaw, computer_use: t.computerUseRaw }, { paused: f.paused.checked, pausedReason: f.pausedReason.value, keepSession: f.keepSession.checked, chrome: f.chrome.checked, computerUse: f.computerUse.checked }),
          // 依存: 規則があれば 1 行で書く。無くなったら空にする（もともと無ければ書かない）
          ...(deps.value() || t.depends ? { depends: deps.value() } : {}),
        },
        answers: ans, log: note.value,
        mergeReport: f.status.value === t.status && reportsMerged(),
        instruction: withPrNotes(instruction.value, prItems.map(({ x, input }) => ({ label: x.label, url: x.url, text: input.value }))),
      };
      const r = applyTaskEdits(text, edits, { who: WHO() });
      if (!r.changed) { msg.className = 'status'; msg.textContent = '変わったところがありません'; return; }
      const items = [{ path: t.path, before: text, after: r.text }];
      const kickTo = target && autoKick.checked ? target.value : '';
      const kicked = !!kickTo && withKick(items, kickTo, t.id);
      // 競合したら、最新の内容に、利用者が変えた項目・回答・指示だけを当て直す
      const rebuild = async () => {
        const latest = await refreshFile(t.path);
        const r2 = rebaseTaskEdits(text, latest, edits, { who: WHO() });
        if (!r2.changed || r2.text === latest) return null;
        const again = [{ path: t.path, before: latest, after: r2.text }];
        if (kicked) withKick(again, kickTo, t.id);
        return again;
      };
      confirmAndSend(`書き換えの確認: ${t.id}`, items, commitMessage(ctx.login, kicked ? '書き換えと即時実行' : '書き換え', [t.id]),
        { back: () => openEditor(t), note: kicked ? KICK_NOTE(kickTo, t.id) : undefined, rebuild });
    } catch (e) { msg.className = 'status error'; msg.textContent = e.message; }
  });
  dlg.replaceChildren(
    el('div', { class: 'dlg-head' }, el('h2', {}, `書き換え: ${t.title || t.id}`), closeX(dlg)),
    el('div', { class: 'dlg-body' },
      el('p', { class: 'sub' }, link(blobUrl(ctx.branch, t.path), t.path), t.claimedBy ? ` ・ 担当 ${t.claimedBy}（エージェントが作業中のことがあります。状態の書き換えは控えめに）` : ''),
      el('div', { class: 'fields' },
        row('優先度', f.priority, '緊急（urgent）・単独（solo）にできるのは利用者だけ（AGENTS.md 7.1）。緊急・単独の着手中は、同じアカウントでほかの高以下を動かさない（7.3）'),
        row('状態', f.status, '判断待ち（waiting）・マージ待ち（review）のまま質問にすべて答えると、作業中（doing）に戻します（エージェントの番）。done・dropped にしても、archive/ への移動と担当の解放はしません（エージェントの finish で行う）'),
        row('段階', f.stage),
        row('割り当て（assignee）', f.assignee, 'any・エージェントの ID・道具の名前'),
        row('一時停止（paused）', el('span', { class: 'check-row' }, check(f.paused, '一時停止する'), f.pausedReason), '着手・再開・自動起動の対象にしません（担当中なら、エージェントは区切りで記録して止まります）。状態と担当はそのまま。付け外しは利用者だけ'),
        row('セッションを保つ（keep_session）', check(f.keepSession, 'セッションを終わらせない'), 'このタスクを担当したセッションを、上限の解除待ち・入力の無い時間が続いても閉じません（Chrome の拡張機能をつないだセッションなど）。ほかのセッションは、そのセッションが動いている間はこのタスクを取りません'),
        row('Chrome（chrome）', check(f.chrome, 'Claude in Chrome が要る'), '自動起動は、このタスクのために起こすセッションだけ Claude in Chrome を有効にします（ほかのセッションは無効）。着手・再開の前に、エージェントがつながるかを確かめ、つながらなければ「Chrome を起動してください」と判断待ちにします。1 つのセッションで続けるなら、セッションを保つも付けてください'),
        row('Computer use（computer_use）', check(f.computerUse, 'Claude Desktop の Computer use が要る'), 'デスクトップのアプリの操作（Claude Desktop の Computer use）が要るタスクです。自動起動（CLI のセッション）は、このタスクのためにはセッションを起こしません。CLI のセッションが着手すると、Computer use のツールが無いので判断待ち（Claude Desktop のセッションを開く依頼）にします。Claude Desktop で Computer use を有効にしたセッションを開き、/auto-loop resume で続けてください'),
        row('依存（depends）', deps.node, '「開始」: 条件を満たすまで、このタスクに着手しません（依存待ち）。「完了」: 条件を満たしたら、PC の見回りがこのタスクを完了にします（作業中は除く）。着手 = 作業中・判断待ち・マージ待ち・停止・完了、完了 = 完了・アーカイブ。取りやめ・見つからない ID は満たしません')),
      answers.length ? el('h3', {}, '利用者への質問と回答',
        openCount ? el('span', { class: 'q-open-count' }, ` 未回答 ${openCount} 件`) : null) : null,
      // 未回答は色の帯と薄い地で目立たせ、回答済みは文字を控えめにする（並びは変えない）
      ...answers.map(({ q, input }) => el('div', { class: `question q-${questionState(q)}` },
        el('div', {}, questionState(q) === 'open' ? el('span', { class: 'q-badge' }, '未回答') : null, el('strong', {}, q.id), ' ', ...linkify(q.question)),
        q.details && q.details.length ? el('ul', { class: 'q-details sub' }, ...q.details.map((d) => el('li', {}, ...linkify(d)))) : null,
        el('div', { class: 'sub' }, '回答: ', ...(q.answer ? linkify(q.answer) : [el('span', { class: 'q-pending' }, '（まだ）')])),
        input)),
      ...prSection(prItems, t, (reported) => handBackMerged(t, target && (autoKick.checked || (reported && !autoKickTouched)) ? target.value : '', () => openEditor(t), reported)),
      el('h3', {}, '指示（回答とは別に）'),
      el('label', { class: 'field' }, instruction,
        el('span', { class: 'sub' }, '「利用者への質問と回答」の末尾に「- 指示（日付、書き手）: …」として足します。状態は変えません。ただし、マージ待ちのタスクに「マージしました」と書くと、作業中（doing）に戻します（エージェントは、次に起きたときに読みます。すぐに動かすなら下の「即時実行」）')),
      el('h3', {}, 'ログ'), note,
      kickRow),
    msg, el('div', { class: 'dlg-actions' }, cancel, next));
  if (!dlg.open) dlg.showModal();
}

// 書き換えの画面の「マージする PR」: 質問と同じ箱で、PR へのリンク・状態・マージのボタン・任意の一言。
// 状態（開いている・マージ済み・閉じている）は GitHub の PR だけ、開いたあとに読んで書き足す
const PR_STATE_JA = { open: 'マージ待ち', merged: 'マージ済み', closed: '閉じている', unknown: '状態を読み込み中…' };
// 積み重ねた PR の順（prMergeOrder）の表示
function prOrderText(o) {
  if (!o || o.kind === 'now') return '';
  if (o.kind === 'after') return `${o.dep} の後（${o.dep} をマージし、エージェントが base を ${o.defaultBranch} に付け替えてから。いまは base が ${o.base}）`;
  return `エージェントの base の付け替え待ち（${o.dep ? `${o.dep} は済み。` : ''}base が ${o.base} のままなので、マージしても ${o.defaultBranch} に入りません）`;
}
function prSection(items, t, onHandBack) {
  if (!items.length) return [];
  const count = el('span', { class: 'q-open-count' });
  // PR がすべてマージ済み・閉じたら「Claude に戻す」（ログと doing。GitHub の画面でマージしたとき）
  const handBack = el('button', { type: 'button', class: 'primary', hidden: '' }, 'Claude に戻す（マージ済みを記録）');
  handBack.addEventListener('click', () => { if (onHandBack) onHandBack(handBack.dataset.unread === '1'); });
  const HAND_BACK_READ = 'PR はすべてマージ済み・閉じています。「Claude に戻す」で、ログに「マージ済みを確認」を書いて作業中（doing）に戻します（エージェントが残りを確認して完了にします）。下の「保存と同時に実行」がオンなら、即時実行の依頼も一緒に書きます';
  const HAND_BACK_UNREAD = 'このページは GitLab の MR の状態を読めません。GitLab でマージが済んだら「マージしたので Claude に戻す」を押してください。ログに記録して作業中（doing）に戻し、エージェントが実物を確かめます。下の「保存と同時に実行」がオンなら、即時実行の依頼も一緒に書きます';
  const handBackNote = el('p', { class: 'sub', hidden: '' }, HAND_BACK_READ);
  // GitHub の PR は、状態と base・head を読んで、いまマージしてよいもの（base が基準ブランチ）と、
  // 前の PR・base の付け替えを待つもの（積み重ねた PR）を分ける。待つものにはマージのボタンを出さない
  const refresh = () => {
    let open = 0, now = 0;
    for (const it of items) {
      const finished = it.state === 'merged' || it.state === 'closed';
      const o = prMergeOrder({ label: it.x.label, ...it.info, state: it.state }, items.map((o2) => ({ label: o2.x.label, ...o2.info, state: o2.state })));
      const waiting = !!o && o.kind !== 'now';
      if (!finished) open += 1;
      if (o && o.kind === 'now') now += 1;
      it.box.className = `question pr-item ${finished ? 'q-answered' : waiting ? 'q-answered pr-wait' : 'q-open'}`;
      it.badge.style.display = finished ? 'none' : '';   // .q-badge の display が hidden 属性に勝つので、直に消す
      it.badge.textContent = waiting ? '後で' : o && o.kind === 'now' ? 'いまマージできる' : 'マージ待ち';
      it.badge.className = `q-badge${waiting ? ' q-badge-wait' : ''}`;
      it.stateText.textContent = waiting ? prOrderText(o) : PR_STATE_JA[it.state] || it.state;
      // 待つものは、誤ってマージしないよう「状態・マージ」を出さない（GitHub で開く・URL は出す）
      it.actions.replaceChildren(parsePrUrl(it.x.url) && !waiting ? mergeButton(t, it.x) : prPageButtons(it.x, true));
    }
    const allDone = items.every((it) => it.state === 'merged' || it.state === 'closed');
    // 残りが GitLab の MR など、状態を読めないものだけなら、利用者の申告で戻せるようにする
    const unreadOnly = !allDone && items.every((it) => it.state === 'merged' || it.state === 'closed' || !parsePrUrl(it.x.url));
    handBack.textContent = unreadOnly ? 'マージしたので Claude に戻す' : 'Claude に戻す（マージ済みを記録）';
    handBackNote.textContent = unreadOnly ? HAND_BACK_UNREAD : HAND_BACK_READ;
    handBack.dataset.unread = unreadOnly ? '1' : '';
    handBack.hidden = !((allDone || unreadOnly) && t.status === 'review' && ctx.canWrite);
    handBackNote.hidden = handBack.hidden;
    const wait = open - now;
    count.textContent = !open ? '' : now && wait > 0 ? ` マージ待ち ${open} 件（いまマージできる ${now} 件・後で ${wait} 件）` : ` マージ待ち ${open} 件`;
  };
  const boxes = items.map((it) => {
    it.badge = el('span', { class: 'q-badge' }, 'マージ待ち');
    it.stateText = el('span', { class: 'sub' });
    it.actions = el('span', {});
    it.info = {};
    it.box = el('div', { class: 'question q-open pr-item' },
      el('div', {}, it.badge, el('strong', {}, it.x.label), ' ', link(it.x.url, it.x.url)),
      el('div', { class: 'sub' }, '状態: ', it.stateText, ' ', it.actions),
      it.input);
    return it.box;
  });
  for (const it of items) {
    const pr = parsePrUrl(it.x.url);
    if (!pr) { it.state = 'open'; continue; }   // GitLab の MR は状態を読まない（マージ待ちとして出す）
    it.state = 'unknown';
    ghAny(`/repos/${pr.owner}/${pr.repo}/pulls/${pr.number}`)
      .then((res) => {
        const b = res.body;
        it.state = b ? (b.merged ? 'merged' : b.state === 'open' ? 'open' : 'closed') : 'open';
        if (b) it.info = { base: b.base && b.base.ref, head: b.head && b.head.ref, defaultBranch: b.base && b.base.repo && b.base.repo.default_branch };
        refresh();
      })
      .catch(() => { it.state = 'open'; it.unread = true; refresh(); it.stateText.textContent = '読み込めませんでした（マージ待ちとして出しています）'; });
  }
  refresh();
  return [el('h3', {}, 'マージする PR / MR', count),
    el('p', { class: 'sub' }, 'マージ待ちのタスクの成果物・現在地に書かれた PR / MR です。「後で」の PR は、前の PR の作業ブランチに積んであり、前の PR のマージのあと、エージェントが base を基準ブランチに付け替えてからマージします（それまでは「状態・マージ」を出しません）。一言は任意です（書くと「指示」として残します）'),
    ...boxes, handBackNote, handBack];
}

// GitHub の画面でマージ済みのタスクを、ログに記録して作業中（doing）に戻す。agentId があれば即時実行の依頼も同じコミットで書く
function handBackMerged(t, agentId, back, reported = false) {
  if (!ctx || !ctx.canWrite || busy) return;
  const before = ctx.texts.get(t.path);
  let r;
  try { r = applyTaskEdits(before, { log: reported ? '利用者からマージ済みの報告（ダッシュボード）' : 'GitHub でマージ済みを確認（ダッシュボード）', handBack: true }, { who: WHO() }); }
  catch (e) { setStatus(e.message, 'error'); return; }
  const items = [{ path: t.path, before, after: r.text }];
  const kicked = !!agentId && withKick(items, agentId, t.id);
  confirmAndSend(`Claude に戻す: ${t.id}`, items, commitMessage(ctx.login, kicked ? 'マージ済みを記録して即時実行' : 'マージ済みを記録', [t.id]),
    { back, note: kicked ? KICK_NOTE(agentId, t.id) : undefined });
}

// 並べ替え: 動かしたタスクと、振り直しで order の変わるタスクを、1 コミットで
function moveTask(columns, id, toPriority, toIndex) {
  if (!ctx || !ctx.canWrite || busy) return;
  let plan;
  try { plan = planReorder(columns, id, toPriority, toIndex); } catch (e) { setStatus(e.message, 'error'); return; }
  if (!plan.length) return;
  const byId = new Map(ctx.tasks.map((t) => [t.id, t]));
  const now = isoLocal();
  const items = plan.map((c) => {
    const t = byId.get(c.id);
    const before = ctx.texts.get(t.path);
    const front = { ...(c.priority ? { priority: c.priority } : {}), ...(c.order != null ? { order: String(c.order) } : {}) };
    const what = c.id === id
      ? `並べ替え: ${c.priority ? `優先度 ${PRIORITY_JA[t.priority] || t.priority} → ${PRIORITY_JA[c.priority]}、` : ''}${PRIORITY_JA[toPriority]}の ${toIndex + 1} 番目へ（order ${c.order ?? t.order}）`
      : `並べ替え: ${id} を動かしたため order を ${t.order ?? '（なし）'} → ${c.order} に振り直し`;
    return { path: t.path, before, after: applyTaskEdits(before, { front, log: what }, { who: WHO(), now }).text };
  });
  const message = commitMessage(ctx.login, '並べ替え', plan.map((c) => c.id));
  if (!prefs.get('quickReorder')) { confirmAndSend(`並べ替えの確認: ${id}`, items, message); return; }
  // 確認を省くとき: 先に画面の並びを動かし（送っている間は操作できない）、送れたら確定、だめなら元に戻す
  const after = new Map(items.map((it) => [it.path, it.after]));
  const guess = ctx.tasks.map((t) => (after.has(t.path) ? parseTask(t.path, after.get(t.path)) : t));
  busy = true;
  renderBoard(guess.filter((t) => OPEN.includes(t.status)), { pending: true });
  setStatus(`並べ替えを送信中…（${id}）`);
  sendChanges(items, message)
    .catch((e) => { renderBoard(ctx.tasks.filter((t) => OPEN.includes(t.status))); setStatus(`並べ替えを送信できませんでした: ${writeError(e)}`, 'error'); })
    .finally(() => { busy = false; });
}

// ---- 選択モード（並べ替えの画面で、選んだタスクをまとめて書き換える。20261222-sort-panel-bulk-edit） ----
// カードを 1 つ選ぶと始まり、選んだものが無くなる・カンバンの外を押す・Esc で終わる。描き直し（再読み込みなど）をまたいで保つ
const selection = { ids: new Set(), values: {} };
let syncSelection = () => {};   // 選択の変化を、描き直さずに画面へ映す（renderBoard が作り直す。描き直すとフォーカスが外れるため）
const selecting = () => selection.ids.size > 0;
function clearSelection() {
  if (!selecting()) return;
  selection.ids.clear(); selection.values = {};
  syncSelection();
}
function toggleSelected(ids, on) {
  if (busy) return;
  for (const id of ids) if (on ?? !selection.ids.has(id)) selection.ids.add(id); else selection.ids.delete(id);
  if (!selecting()) selection.values = {};
  syncSelection();
}

// 選んだタスクの一括変更のバー（カンバンのすぐ上）。update() で、選択に合わせて中身を直す
function bulkBar(open) {
  const chosen = () => open.filter((t) => selection.ids.has(t.id));
  const agents = [...new Set(['any', ...((view && view.roster) || []).map((r) => r.id), ...open.map((t) => t.assignee)].filter(Boolean))];
  const named = (values, ja) => values.map((v) => [v, ja[v] || v]);
  const defs = [
    { key: 'priority', label: '優先度', get: (t) => t.priority, options: named(PRIORITIES, PRIORITY_JA) },
    { key: 'stage', label: '段階', get: (t) => t.stage, options: named(STAGES, BULK_STAGE_JA) },
    { key: 'assignee', label: '割り当て', get: (t) => t.assignee, options: named(agents, { any: 'だれでも（any）' }) },
    // 完了・取りやめは、archive/ への移動と担当の解放が要るので、ここでは選べない（エージェントの finish で行う）
    { key: 'status', label: '状態', get: (t) => t.status, options: named(OPEN, STATUS_JA) },
    { key: 'paused', label: '一時停止', get: (t) => (t.paused ? 'on' : 'off'), options: [['on', '一時停止する'], ['off', '一時停止しない']] },
  ];
  const count = el('strong', { role: 'status' });
  const hint = el('span', { class: 'sub' });
  const apply = el('button', { type: 'button', class: 'primary' }, '確定');
  const cancel = el('button', { type: 'button' }, '選択を解除');
  cancel.addEventListener('click', clearSelection);
  apply.addEventListener('click', () => applyBulk(chosen(), selection.values));
  for (const d of defs) {
    d.keep = el('option', { value: '' });
    d.select = el('select', { name: `bulk-${d.key}` }, d.keep, ...d.options.map(([v, text]) => el('option', { value: v }, text)));
    d.select.addEventListener('change', () => { selection.values = { ...selection.values, [d.key]: d.select.value }; update(); });
  }
  const node = el('div', { class: 'bulk-bar', role: 'group', 'aria-label': '選んだタスクの一括変更', hidden: '' },
    count, ...defs.map((d) => el('label', {}, el('span', { class: 'sub' }, d.label), d.select)), el('span', { class: 'bulk-actions' }, apply, cancel), hint);
  function update() {
    const list = chosen();
    node.hidden = !list.length;
    if (!list.length) return;
    count.textContent = `${list.length} 件を選択中`;
    for (const d of defs) {
      const cur = commonValue(list, d.get);
      const name = (d.options.find(([v]) => v === cur) || [])[1] || cur;
      d.keep.textContent = `変更しない（${cur === null ? '混在' : name || 'なし'}）`;
      d.select.value = selection.values[d.key] || '';
      d.select.classList.toggle('changed', !!d.select.value);
    }
    const n = bulkItems(list.map((t) => ({ path: t.path, text: ctx.texts.get(t.path) })), selection.values, { who: WHO() }).length;
    const picked = defs.some((d) => d.select.value);
    apply.disabled = !n;
    apply.textContent = n ? `確定（${n} 件を変更）` : '確定';
    hint.textContent = !picked ? '変える項目だけを選んでください' : n < list.length ? `${list.length - n} 件は、すでに同じ値です` : '';
  }
  return { node, update };
}
const BULK_STAGE_JA = { propose: '提案だけ', implement: '実装まで', merge: 'マージまで' };

// 一括変更を送る（まとめて 1 コミット）。「確認を省略」がオンなら、差分の画面を出さずに送る。
// ほかで書き換えられていたら、最新の内容に当て直して、差分の画面を出す（選んだ項目だけを当てるので、その間のほかの変更は戻さない）
function applyBulk(list, values) {
  if (!ctx || !ctx.canWrite || busy || !list.length) return;
  const picked = { ...values };
  const build = (texts) => bulkItems(list.map((t) => ({ path: t.path, text: texts.get(t.path) })), picked, { who: WHO() });
  let items;
  try { items = build(ctx.texts); } catch (e) { setStatus(e.message, 'error'); return; }
  if (!items.length) return;
  const idOf = new Map(list.map((t) => [t.path, t.id]));
  const message = commitMessage(ctx.login, '一括変更', items.map((it) => idOf.get(it.path)));
  const claimed = list.filter((t) => t.claimedBy).length;
  const rebuild = async () => { const again = build(await refreshFiles(list.map((t) => t.path))); return again.length ? again : null; };
  const note = claimed ? `エージェントが担当中のタスクを ${claimed} 件含みます。担当（claimed_by）は変わりません` : undefined;
  const title = `一括変更の確認: ${items.length} 件`;
  if (!prefs.get('quickReorder')) { confirmAndSend(title, items, message, { note, rebuild, onSent: clearSelection }); return; }
  busy = true;
  $('board').querySelector('.board').classList.add('pending');
  setStatus(`一括変更を送信中…（${items.length} 件）`);
  sendChanges(items, message).then(() => { busy = false; clearSelection(); }, async (e) => {
    $('board').querySelector('.board').classList.remove('pending');
    try {
      const again = e instanceof Conflict ? await rebuild() : null;
      busy = false;
      if (again) { setStatus('ほかの書き込みと重なったため、差分の確認に切り替えました'); confirmAndSend(title, again, message, { note: [REBUILT_NOTE, note].filter(Boolean).join(' '), rebuild, onSent: clearSelection }); return; }
    } catch { busy = false; }
    setStatus(`一括変更を送信できませんでした: ${writeError(e)}`, 'error');
  });
}

// カンバンの外を押した・外の部品へフォーカスが移ったら、選択モードを終える。ダイアログ（差分の確認・編集）の中は外とみなさない。
// 押した要素が処理の中で画面から外れることがあるので、capture で先に見る。スクロール（スマートフォン）では終わらないよう click で見る
function setupSelectionExit() {
  const outside = (n) => n instanceof Element && !n.closest('#board') && !n.closest('dialog');
  for (const type of ['click', 'focusin']) document.addEventListener(type, (ev) => { if (selecting() && !busy && outside(ev.target)) clearSelection(); }, true);
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && selecting() && !busy && !document.querySelector('dialog[open]')) clearSelection(); });
}

// 並べ替えの画面: 優先度ごとの列。ドラッグ＆ドロップ、またはカードのボタン・Alt + 矢印キー
function renderBoard(open, { pending = false } = {}) {
  const board = $('board');
  if (!ctx.canWrite) {
    board.replaceChildren(el('p', { class: 'note' }, 'トークンに書き込みの権限が無いので、並べ替えはできません（README の「使い方」）'));
    return;
  }
  const columns = priorityColumns(open);
  for (const id of [...selection.ids]) if (!open.some((t) => t.id === id)) selection.ids.delete(id);   // 一覧から消えたもの（完了など）は外す
  if (!selecting()) selection.values = {};
  let dragId = null;
  const indexAt = (list, y) => {
    const cards = [...list.querySelectorAll('.task-card')].filter((c) => c.dataset.id !== dragId);
    const i = cards.findIndex((c) => { const r = c.getBoundingClientRect(); return y < r.top + r.height / 2; });
    return i < 0 ? cards.length : i;
  };
  const cards = new Map();   // id → { card, box }（選択の表示を直す）
  const headers = [];
  const cols = PRIORITIES.map((p, pi) => {
    const list = el('div', { class: 'col-list', 'data-priority': p });
    columns[p].forEach((t, i) => {
      const btn = (label, title, fn, disabled) => {
        const b = el('button', { type: 'button', class: 'mini', title, 'aria-label': `${t.id} を${title}` }, label);
        b.disabled = !!disabled;
        b.addEventListener('click', fn);
        return b;
      };
      const up = () => moveTask(columns, t.id, p, i - 1);
      const down = () => moveTask(columns, t.id, p, i + 1);
      const top = () => moveTask(columns, t.id, p, 0);
      const bottom = () => moveTask(columns, t.id, p, columns[p].length - 1);
      const left = () => moveTask(columns, t.id, PRIORITIES[pi - 1], columns[PRIORITIES[pi - 1]].length);
      const right = () => moveTask(columns, t.id, PRIORITIES[pi + 1], 0);
      const box = el('input', { type: 'checkbox', class: 'card-check', 'aria-label': `${t.title || t.id} を選択` });
      const card = el('div', { class: `task-card st-${t.status} ph-${taskPhase(t, runningTaskIds((view && view.pcs) || []))}`, draggable: 'true', tabindex: '0', 'data-id': t.id, 'aria-label': `${t.title || t.id}（${PRIORITY_JA[p]}の ${i + 1} 番目）。Alt + 矢印キーで動かす。Space キーで選択する` },
        el('div', {}, box, phaseBadge(t), ' ', el('span', { class: 'sub' }, t.project)),
        el('div', { class: 'card-title clamp3', title: t.title || t.id }, t.title || t.id),
        el('div', { class: 'card-foot' }, el('span', { class: 'sub' }, t.order != null ? `order ${t.order}` : 'order なし'),
          el('span', { class: 'card-btns' },
            btn('最上', '最上部へ移動', top, i === 0), btn('↑', '上へ', up, i === 0),
            btn('↓', '下へ', down, i === columns[p].length - 1), btn('最下', '最下部へ移動', bottom, i === columns[p].length - 1),
            btn('←', '優先度を上げる', left, pi === 0), btn('→', '優先度を下げる', right, pi === PRIORITIES.length - 1),
            btn('✎', '編集', () => openEditor(t)))));
      card.addEventListener('dragstart', (ev) => { dragId = t.id; ev.dataTransfer.effectAllowed = 'move'; ev.dataTransfer.setData('text/plain', t.id); card.classList.add('dragging'); });
      card.addEventListener('dragend', () => { dragId = null; card.classList.remove('dragging'); board.querySelectorAll('.over').forEach((x) => x.classList.remove('over')); });
      cards.set(t.id, { card, box });
      card.addEventListener('click', (ev) => { if (!ev.target.closest('button, a')) toggleSelected([t.id]); });
      card.addEventListener('keydown', (ev) => {
        if (ev.target === card && !ev.altKey && (ev.key === ' ' || ev.key === 'Enter')) { ev.preventDefault(); toggleSelected([t.id]); return; }
        if (!ev.altKey) return;
        const fn = { ArrowUp: i > 0 && up, ArrowDown: i < columns[p].length - 1 && down, ArrowLeft: pi > 0 && left, ArrowRight: pi < PRIORITIES.length - 1 && right }[ev.key];
        if (fn) { ev.preventDefault(); fn(); }
      });
      list.append(card);
    });
    list.addEventListener('dragover', (ev) => { if (!dragId) return; ev.preventDefault(); ev.dataTransfer.dropEffect = 'move'; list.classList.add('over'); });
    list.addEventListener('dragleave', (ev) => { if (!list.contains(ev.relatedTarget)) list.classList.remove('over'); });
    list.addEventListener('drop', (ev) => { ev.preventDefault(); list.classList.remove('over'); if (dragId) moveTask(columns, dragId, p, indexAt(list, ev.clientY)); });
    // 選択モードの間だけ出す、列の全選択・全解除
    const ids = columns[p].map((t) => t.id);
    const all = el('button', { type: 'button', class: 'mini col-all' });
    all.addEventListener('click', () => toggleSelected(ids, !ids.every((id) => selection.ids.has(id))));
    if (ids.length) headers.push(() => { const full = ids.every((id) => selection.ids.has(id)); all.textContent = full ? '全解除' : '全選択'; all.setAttribute('aria-label', `${PRIORITY_JA[p]}の列を${all.textContent}`); });
    let toggle = null;
    if (columns[p].length > BOARD_LIMIT) {
      const key = `board:${p}`;
      toggle = el('button', { type: 'button', class: 'mini more-btn' });
      const draw = () => {
        const open = expanded.has(key);
        list.classList.toggle('capped', !open);
        toggle.textContent = open ? '折りたたむ' : `すべて表示（${columns[p].length} 件）`;
        toggle.setAttribute('aria-expanded', String(open));
      };
      toggle.addEventListener('click', () => { if (!expanded.delete(key)) expanded.add(key); draw(); });
      draw();
    }
    return el('div', { class: `col pr-${p}` }, el('h3', {}, `${PRIORITY_JA[p]}（${columns[p].length}）`, ids.length ? all : null), list, toggle);
  });
  const quick = el('input', { type: 'checkbox', id: 'quickReorder' });
  quick.checked = !!prefs.get('quickReorder');
  quick.addEventListener('change', () => prefs.set('quickReorder', quick.checked));
  const bar = bulkBar(open);
  const grid = el('div', { class: 'board' + (pending ? ' pending' : '') }, ...cols);
  syncSelection = () => {
    // バーが出入りしてもカードの位置を画面の上で変えない（続けて押したときに、別のカードに当たらないように）
    const top = grid.isConnected ? grid.getBoundingClientRect().top : null;
    grid.classList.toggle('selecting', selecting());
    for (const [id, { card, box }] of cards) { const on = selection.ids.has(id); card.classList.toggle('selected', on); box.checked = on; }
    for (const f of headers) f();
    bar.update();
    bar.node.style.setProperty('--topbar-h', `${document.querySelector('.topbar').offsetHeight}px`);   // 上の帯に隠れない位置で止める
    if (top !== null) window.scrollBy(0, grid.getBoundingClientRect().top - top);
  };
  syncSelection();
  // 列の中のスクロールの位置は、描き直しても保つ
  const scrolled = new Map([...board.querySelectorAll('.col-list')].map((x) => [x.dataset.priority, x.scrollTop]));
  board.replaceChildren(
    el('div', { class: 'board-tools' },
      el('p', { class: 'note' }, '列の中・列の間でカードを動かすと、優先度（priority）と並びの順（order）を書き換えます。キーボードでは、カードを選んで Alt + 矢印キー。カードをクリックすると選択モードになり、選んだタスクの優先度・段階・割り当てなどをまとめて変更できます（もう一度クリック・Esc・カンバンの外をクリックで解除）。'),
      el('span', {}, el('label', {}, quick, ' 確認を省略してすぐ送信（このブラウザに保存する）'))),
    bar.node, grid);
  for (const x of grid.querySelectorAll('.col-list')) x.scrollTop = scrolled.get(x.dataset.priority) || 0;
}
const BOARD_LIMIT = 5;   // これより多い列は、高さを抑える
const TASK_LIMIT = 12;   // タスクの表で、最初に出す行数（利用者の対応が要る行は、後ろでも出す）
const PR_LIMIT = 10;     // 未マージの PR / MR
const LIST_LIMIT = 5;    // マージの流れの順番待ち・マージしたあとのタスク
const INBOX_LIMIT = 8;   // 受付の未整理

// ---- 長い一覧・長い文で画面が伸びないようにする（20261224-loopkit-long-content-ui） ----
// 「残りを表示」で開いたもの。描き直し（自動の再読み込みなど）をまたいで保つ
const expanded = new Set();
// nodes の limit 件目より後ろを隠し、開閉するボタンを返す（隠すものが無ければ null）。keep(i) が真のものは、後ろでも隠さない
function foldExtra(key, nodes, limit, keep = () => false) {
  const extra = nodes.filter((_, i) => i >= limit && !keep(i));
  if (!extra.length) return null;
  const b = el('button', { type: 'button', class: 'mini more-btn' });
  const draw = () => {
    const open = expanded.has(key);
    for (const n of extra) n.hidden = !open;
    b.textContent = open ? '折りたたむ' : `残り ${extra.length} 件を表示`;
    b.setAttribute('aria-expanded', String(open));
  };
  b.addEventListener('click', () => { if (!expanded.delete(key)) expanded.add(key); draw(); });
  draw();
  return b;
}

// このブラウザに保存する設定（開閉・確認を省くか・表示の色）。保存できない環境では、その場だけ
const prefs = {
  key: 'loop-control-dashboard.prefs',
  all() { try { return JSON.parse(localStorage.getItem(this.key) || '{}'); } catch { return {}; } },
  get(k) { return this.all()[k]; },
  set(k, v) { try { localStorage.setItem(this.key, JSON.stringify({ ...this.all(), [k]: v })); } catch { } },
};

// status の値ごとの名前（帯グラフ・凡例・書き換えの選択肢）。色は「いま誰の番か」で分ける（Claude = 暖色、利用者 = 寒色）
const STATUS_JA = { doing: 'Claude 作業中', waiting: '利用者の判断待ち', review: '利用者のマージ待ち', blocked: '外部要因で停止', ready: 'Claude 着手待ち', draft: '下書き' };
const TURN_JA = { agent: 'Claude の番', user: '利用者の番', other: '' };

// 一覧のラベル: status を、待ちの種類（wait）・確認待ち・実行中（PC の状況の running）まで分けて出す
function phaseBadge(t) {
  const ph = taskPhase(t, runningTaskIds((view && view.pcs) || []));
  const turn = TURN_JA[PHASE_TURN[ph]] || '';
  const tip = [turn, `status: ${t.status}`, t.wait ? `wait: ${t.wait}` : ''].filter(Boolean).join('・');
  const badge = el('span', { class: `badge ph-${ph}`, title: tip }, PHASE_JA[ph] || STATUS_JA[t.status] || t.status);
  const flags = flagChips(t);
  return flags.length ? el('span', { class: 'badges' }, badge, ...flags) : badge;
}

// 一時停止・セッションを保つ・依存の印（状態のラベルの横）
function flagChips(t) {
  const out = [];
  if (depView && OPEN.includes(t.status)) {
    const ds = dependencyState(t, depView.idx);
    const NL = String.fromCharCode(10);
    const warn = ds.warnings.length ? `${NL}注意: ${ds.warnings.join(' / ')}` : '';
    if (ds.startBlocked && ['ready', 'draft'].includes(t.status)) out.push(el('span', { class: 'flag flag-deps', title: `${ds.notes.join(NL)}${warn}` }, '依存待ち'));
    else if (ds.hasRules || ds.warnings.length) out.push(el('span', { class: `flag flag-dep${ds.warnings.length ? ' flag-dep-warn' : ''}`, title: `depends: ${dependsText(parseDepends(t.depends).rules)}${warn}` }, '依存'));
    const rev = depView.rev.get(t.id) || [];
    if (rev.length) out.push(el('span', { class: 'flag flag-dep-rev', title: rev.map((x) => `${x.from} が、このタスクを ${DEP_JA.rel[x.rule.rel]}として待つ（${DEP_JA.mode[x.rule.mode]} ${DEP_JA.on[x.rule.on]} → ${DEP_JA.do[x.rule.do]}）`).join(NL) }, `関係 ${rev.length}`));
  }
  if (t.paused) out.push(el('span', { class: 'flag flag-paused', title: `paused: ${t.pausedRaw}（着手・再開・自動起動の対象にしない）` }, '一時停止'));
  if (t.keepSession) out.push(el('span', { class: 'flag flag-keep', title: 'keep_session（担当したセッションを終わらせない）' }, 'セッション保持'));
  if (t.chrome) out.push(el('span', { class: 'flag flag-chrome', title: 'chrome（Claude in Chrome が要る。自動起動は、このタスクのためのセッションだけ有効にする）' }, 'Chrome'));
  if (t.computerUse) out.push(el('span', { class: 'flag flag-computer', title: 'computer_use（Claude Desktop の Computer use が要る。自動起動はこのタスクのためにセッションを起こさない）' }, 'Computer use'));
  return out;
}
const OPEN = ['doing', 'waiting', 'review', 'blocked', 'ready', 'draft'];
let depView = null;   // 依存の判定（render のたびに作り直す）

// 依存（depends）の書き換え: 規則ごとに {先行/後続} {全て/1つでも} {着手/完了} → {開始/完了} と、相手のタスク（複数選べる）。
// 一覧に無いタスク（完了・アーカイブ）は ID を書き足す。保存すると先頭の depends: に 1 行で書く（キットの書式）
function depsEditor(t) {
  const box = el('div', { class: 'deps-editor' });
  const candidates = ((view && view.tasks) || []).filter((o) => o.id !== t.id && OPEN.includes(o.status))
    .sort((a, b) => (a.project + a.id).localeCompare(b.project + b.id));
  const rows = [];
  const sel = (key, cur) => {
    const s = el('select', { 'aria-label': key });
    for (const [v, ja] of Object.entries(DEP_JA[key])) { const o = el('option', { value: v }, ja); if (v === cur) o.selected = true; s.append(o); }
    return s;
  };
  const addRow = (r = { rel: 'pred', mode: 'all', on: 'done', do: 'start', ids: [] }) => {
    const known = new Set(candidates.map((c) => c.id));
    const pick = el('select', { multiple: '', size: String(Math.min(6, Math.max(3, candidates.length))), 'aria-label': '相手のタスク', class: 'deps-pick' },
      ...candidates.map((c) => { const o = el('option', { value: c.id }, `${c.id}  ${c.title || ''}`); if (r.ids.includes(c.id)) o.selected = true; return o; }));
    const extra = el('input', { placeholder: '一覧に無い ID（完了・アーカイブなど。カンマ区切り）', spellcheck: 'false', value: r.ids.filter((id) => !known.has(id)).join(', ') });
    const f = { rel: sel('rel', r.rel), mode: sel('mode', r.mode), on: sel('on', r.on), do: sel('do', r.do) };
    const remove = el('button', { type: 'button', class: 'small' }, 'この規則を削除');
    const node = el('div', { class: 'deps-rule' },
      el('div', { class: 'deps-line' }, f.rel, ' タスクが ', f.mode, ' ', f.on, ' したら、このタスクを ', f.do),
      pick, extra, remove);
    const row = {
      node,
      value: () => ({ rel: f.rel.value, mode: f.mode.value, on: f.on.value, do: f.do.value,
        ids: [...[...pick.selectedOptions].map((o) => o.value), ...extra.value.split(/[,、\s]+/).map((s) => s.trim()).filter(Boolean)] }),
    };
    remove.addEventListener('click', () => { rows.splice(rows.indexOf(row), 1); node.remove(); });
    rows.push(row);
    box.insertBefore(node, add);
  };
  const add = el('button', { type: 'button', class: 'small' }, '規則を追加');
  add.addEventListener('click', () => addRow());
  box.append(add);
  const parsed = parseDepends(t.depends);
  for (const r of parsed.rules) addRow(r);
  if (parsed.errors.length) box.prepend(el('p', { class: 'sub error' }, `読めない規則があります（保存すると消えます）: ${parsed.errors.join(' / ')}`));
  return { node: box, value: () => dependsText(rows.map((r) => r.value()).filter((r) => r.ids.length)) };
}
const PRIORITY_JA = { urgent: '緊急', solo: '単独', high: '高', normal: '普通', low: '低' };
const DECISION_JA = { 'kick-work': '起こした（作業）', 'kick-idle': '起こした（手が空いたとき）', skip: '見送り', error: '失敗' };
const SIGNAL_JA = { red: '赤（止まっている・失敗）', yellow: '黄（判断待ち・着手待ち・注意）', green: '緑（進んでいる）', off: '消灯（下書き・動きなし）' };

// 指令リポジトリ（CONFIG で固定）の blob。line を渡すと、その行へ
function blobUrl(branch, path, line) {
  const base = `https://github.com/${CONFIG.owner}/${CONFIG.repo}/blob/${encodeURIComponent(branch)}/${path.split('/').map(encodeURIComponent).join('/')}`;
  return line ? `${base}?plain=1#L${Number(line)}` : base;
}

// ---- 部品: 3 色信号・アナログメーター・グラフ ----

function signal(color, title) {
  return el('span', { class: `signal sig-${color}`, role: 'img', 'aria-label': `信号: ${SIGNAL_JA[color] || color}`, title: title || SIGNAL_JA[color] },
    el('span', { class: 'lamp r' }), el('span', { class: 'lamp y' }), el('span', { class: 'lamp g' }));
}

// 半円のメーター。ratio は 0〜1。tone は 'good-high'（高いほど緑）/ 'good-low'（低いほど緑）
function gauge({ ratio, label, value, sub, tone = 'good-high' }) {
  const r = Math.max(0, Math.min(1, Number.isFinite(ratio) ? ratio : 0));
  const cx = 60, cy = 60, R = 48;
  const pt = (t) => [cx - R * Math.cos(Math.PI * t), cy - R * Math.sin(Math.PI * t)];
  const arc = (t0, t1) => { const [x0, y0] = pt(t0); const [x1, y1] = pt(t1); return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${R} ${R} 0 0 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`; };
  const bands = tone === 'good-high' ? ['bad', 'mid', 'good'] : ['good', 'mid', 'bad'];
  const angle = -90 + 180 * r;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => {
    const [x0, y0] = [cx - (R - 12) * Math.cos(Math.PI * t), cy - (R - 12) * Math.sin(Math.PI * t)];
    const [x1, y1] = [cx - (R - 7) * Math.cos(Math.PI * t), cy - (R - 7) * Math.sin(Math.PI * t)];
    return svg('line', { x1: x0.toFixed(2), y1: y0.toFixed(2), x2: x1.toFixed(2), y2: y1.toFixed(2), class: 'tick' });
  });
  const face = svg('svg', { viewBox: '0 0 120 72', class: 'gauge-face', role: 'img', 'aria-label': `${label}: ${value}` },
    svg('path', { d: arc(0, 1 / 3), class: `band ${bands[0]}` }),
    svg('path', { d: arc(1 / 3, 2 / 3), class: `band ${bands[1]}` }),
    svg('path', { d: arc(2 / 3, 1), class: `band ${bands[2]}` }),
    ...ticks,
    svg('g', { transform: `rotate(${angle.toFixed(1)} ${cx} ${cy})` },
      svg('line', { x1: cx, y1: cy + 6, x2: cx, y2: cy - R + 4, class: 'needle' })),
    svg('circle', { cx, cy, r: 4, class: 'hub' }));
  return el('figure', { class: 'gauge' }, face,
    el('figcaption', {}, el('div', { class: 'gauge-value' }, value), el('div', { class: 'label' }, label), sub ? el('div', { class: 'sub' }, sub) : null));
}

// 案件ごとの状態の積み上げ横棒
function projectBars(rows, projects, branch) {
  if (!rows.length) return el('p', { class: 'note' }, '進行中・待ちのタスクはありません');
  const max = Math.max(...rows.map((r) => OPEN.reduce((a, s) => a + r.counts[s], 0)), 1);
  const list = el('div', { class: 'bars' });
  for (const r of rows) {
    const total = OPEN.reduce((a, s) => a + r.counts[s], 0);
    const W = 100;
    let x = 0;
    const segs = [];
    for (const s of OPEN) {
      const n = r.counts[s];
      if (!n) continue;
      const w = (n / max) * W;
      segs.push(svg('rect', { x: x.toFixed(2), y: 0, width: Math.max(w - 0.6, 0.4).toFixed(2), height: 10, class: `seg st-${s}` }, svg('title', {}, `${STATUS_JA[s]} ${n} 件`)));
      x += w;
    }
    const p = projects.get(r.project);
    list.append(el('div', { class: 'bar-row' },
      el('div', { class: 'bar-label' }, link(p ? blobUrl(branch, p.path) : '', r.project)),
      el('div', { class: 'bar-track' }, svg('svg', { viewBox: `0 0 ${W} 10`, preserveAspectRatio: 'none', class: 'bar-svg', role: 'img', 'aria-label': `${r.project}: ` + OPEN.filter((s) => r.counts[s]).map((s) => `${STATUS_JA[s]} ${r.counts[s]}`).join('、') }, ...segs)),
      el('div', { class: 'bar-num' }, String(total))));
  }
  const legend = el('div', { class: 'legend' }, ...OPEN.map((s) => el('span', {}, el('i', { class: `key st-${s}` }), STATUS_JA[s])));
  return el('div', {}, legend, list);
}

// 日ごとの起票と完了（縦棒）
function dayChart(days) {
  const max = Math.max(...days.map((d) => d.created), 1);
  const W = 14 * days.length, H = 60;
  const bars = [];
  days.forEach((d, i) => {
    const x = i * 14 + 2;
    const hc = (d.created / max) * (H - 4);
    const ha = (d.archived / max) * (H - 4);
    const tip = `${d.day.slice(4, 6)}/${d.day.slice(6)}: 起票 ${d.created} 件・うち完了 ${d.archived} 件`;
    bars.push(svg('g', {},
      svg('title', {}, tip),
      svg('rect', { x, y: H - hc, width: 10, height: Math.max(hc, d.created ? 1 : 0), class: 'col created' }),
      svg('rect', { x, y: H - ha, width: 10, height: ha, class: 'col archived' })));
  });
  const labels = days.map((d, i) => (i % 2 === days.length % 2 ? null :
    svg('text', { x: i * 14 + 7, y: H + 11, class: 'axis', 'text-anchor': 'middle' }, `${Number(d.day.slice(6))}`)));
  return el('div', {},
    el('div', { class: 'legend' }, el('span', {}, el('i', { class: 'key created' }), '起票'), el('span', {}, el('i', { class: 'key archived' }), 'うち完了')),
    svg('svg', { viewBox: `0 0 ${W} ${H + 14}`, class: 'day-chart', role: 'img', 'aria-label': `直近 ${days.length} 日の起票と完了` },
      svg('line', { x1: 0, y1: H, x2: W, y2: H, class: 'baseline' }), ...bars, ...labels.filter(Boolean)));
}

// 上限（5 時間・週）の帯と、夜（日の入り〜日の出。東京）の背景。PC の状況の limits から（20261121-dashboard-improve D4）。
// 行 = roster.md の「AI のアカウント」（未記入なら PC ごと）。ウィンドウの始まりは記録に無いので、解除時刻からウィンドウの長さを引いた推定
function limitBlock({ pcs, roster, now }) {
  const t0 = new Date(now);
  const from = new Date(t0.getFullYear(), t0.getMonth(), t0.getDate() - 6).getTime();
  const to = new Date(t0.getFullYear(), t0.getMonth(), t0.getDate() + 2).getTime();
  const head = el('h3', {}, '上限の帯（直近 7 日と明日）');
  if (!pcs.some((p) => Array.isArray(p.limits) || usageWindows(p.usage).length)) {
    return el('div', { class: 'limits' }, head, el('p', { class: 'note' }, '上限の記録はまだありません（kick.ps1 が PC の状況に limits か usage を書くようになると出ます）'));
  }
  const rows = limitRows(pcs, roster, from, to, now);
  const W = 960, L = 170, laneH = 12, gap = 4, top = 20, rowH = laneH * 2 + gap + 14;
  const H = top + rows.length * rowH;
  const x = (f) => L + f * (W - L);
  const two = (n) => String(n).padStart(2, '0');
  const fmt = (ms) => { const d = new Date(ms); return `${d.getMonth() + 1}/${d.getDate()} ${two(d.getHours())}:${two(d.getMinutes())}`; };
  const chart = svg('svg', { class: 'limit-chart', viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': '上限の帯（直近 7 日と明日）' });
  for (const n of nightSpans(from, to)) {
    chart.append(svg('rect', { class: 'night', x: x(n.x0), y: top - 4, width: Math.max(0, x(n.x1) - x(n.x0)), height: H - top + 4 },
      svg('title', {}, `夜（${SUN_PLACE.name}の日の入り〜日の出） ${fmt(n.from)} 〜 ${fmt(n.to)}`)));
  }
  for (const tk of timeTicks(from, to, 8)) {
    chart.append(svg('line', { class: 'grid', x1: x(tk.f), x2: x(tk.f), y1: top - 4, y2: H }));
    if (tk.label) chart.append(svg('text', { class: 'axis', x: x(tk.f) + 3, y: 12 }, tk.label));
  }
  rows.forEach((r, i) => {
    const y = top + i * rowH;
    const lanes = { seven_day: y, five_hour: y + laneH + gap };
    chart.append(
      svg('text', { class: 'row-name', x: 0, y: y + laneH - 1 }, r.name, svg('title', {}, r.agents.join(', '))),
      svg('text', { class: 'axis', x: L - 6, y: lanes.seven_day + laneH - 2, 'text-anchor': 'end' }, '週'),
      svg('text', { class: 'axis', x: L - 6, y: lanes.five_hour + laneH - 2, 'text-anchor': 'end' }, '5 時間'));
    // 推定のウィンドウ（薄い色・破線）を先に描き、記録のあるウィンドウをその上に重ねる
    for (const b of r.estimates || []) {
      const label = b.kind === 'five_hour' ? '5 時間' : '週';
      chart.append(svg('rect', {
        class: `band est k-${b.kind}${b.active ? ' active' : ''}`,
        x: x(b.x0), y: lanes[b.kind], width: Math.max(2, x(b.x1) - x(b.x0)), height: laneH, rx: 2,
      }, svg('title', {}, `${r.name}: ${label}のウィンドウ（推定。解除のたびに再開した場合）${fmt(b.start)} 〜 ${fmt(b.reset)}${b.active ? '・現在のウィンドウ' : ''}`)));
    }
    for (const b of r.bands) {
      const label = b.kind === 'five_hour' ? '5 時間' : '週';
      chart.append(svg('rect', {
        class: `band k-${b.kind}${b.hit ? ' hit' : ''}${b.active ? ' active' : ''}`,
        x: x(b.x0), y: lanes[b.kind], width: Math.max(2, x(b.x1) - x(b.x0)), height: laneH, rx: 2,
      }, svg('title', {}, `${r.name}: ${label}のウィンドウ 開始（推定）${fmt(b.start)} 〜 解除 ${fmt(b.reset)}${b.peak != null ? `・最大 ${Math.round(b.peak)}%` : ''}${b.hit ? '（上限に当たった）' : ''}${b.active ? '・現在のウィンドウ' : ''}`)));
    }
  });
  if (now >= from && now <= to) {
    const nx = x((now - from) / (to - from));
    chart.append(svg('line', { class: 'now', x1: nx, x2: nx, y1: top - 6, y2: H }, svg('title', {}, `いま ${fmt(now)}`)));
  }
  const key = (cls, text) => el('span', { class: 'key' }, el('span', { class: `swatch ${cls}` }), text);
  return el('div', { class: 'limits' }, head,
    el('div', { class: 'scroll' }, chart),
    el('p', { class: 'limit-legend sub' }, key('k-five_hour hit', '5 時間のウィンドウ'), key('k-seven_day hit', '週のウィンドウ'), key('miss', '上限に当たっていないウィンドウ'), key('est', '推定のウィンドウ'),
      key('night', `夜（${SUN_PLACE.name}の日の入り〜日の出）`), key('now', 'いま')),
    el('p', { class: 'note sub' }, 'ウィンドウは、セッションの記録（上限に近づいたウィンドウ）と、ステータスラインが見た利用率（上の表の 5 時間・週と同じ値。上限に当たらなかったウィンドウも含む）から描きます。ウィンドウの始まりは記録に無いので、解除時刻からウィンドウの長さ（5 時間・7 日）を引いた推定です。破線の薄いウィンドウは、記録のあるウィンドウを起点に、解除のたびにすぐ再開した場合（理想的な使い方）を仮定して前後と間を敷き詰めた推定です。行は roster.md の「AI のアカウント」ごと（未記入なら PC ごと）。'));
}
// エージェントの ID → roster.md の行
function agentLink(id, roster, branch, files) {
  if (!id) return el('span', {}, '');
  const r = roster.find((x) => x.id === id);
  // 名簿に無いもの（any・道具の名前など）は、ただの文字
  return r && files.roster ? link(blobUrl(branch, files.roster, r.line), id, 'agent') : el('span', { class: 'agent' }, id);
}

function repoLinks(p) {
  if (!p || !p.repos.length) return el('span', { class: 'sub' }, '—');
  return el('ul', { class: 'repos' }, ...p.repos.map((r) => el('li', {},
    el('code', {}, r.key), ' ',
    link(r.url, r.repo || '(なし)'),
    r.url && r.branch ? el('span', { class: 'sub' }, ' ', link(`${r.url}/${r.host === 'gitlab.com' ? '-/' : ''}tree/${encodeURIComponent(r.branch)}`, r.branch)) : null,
    r.url ? el('span', { class: 'sub' }, ' ・ ', link(r.host === 'gitlab.com' ? `${r.url}/-/merge_requests` : `${r.url}/pulls`, r.host === 'gitlab.com' ? 'MR' : 'PR')) : null,
    r.account && r.account !== '-' ? el('span', { class: 'sub' }, ' ・ ', link(r.accountUrl, '@' + r.account, 'account')) : null)));
}

function render({ branch, tasks, pcs, inbox, projects, roster, archivedCount, agedCount = 0, paths, files, truncated, pauseText = '', boostText = '', cloudWorkText = '' }) {
  const now = Date.now();
  renderPeriods({ pauseText, boostText }, now);
  // 依存: ID → タスク（保管済みはフォルダで状態を決める）、逆向きの関係、循環
  depView = { idx: dependencyIndex(tasks, files.archived, files.aged || []), rev: dependents(tasks), cycles: dependencyCycles(tasks) };
  const open = tasks.filter((t) => OPEN.includes(t.status));
  const active = open.filter((t) => ['doing', 'waiting', 'review', 'blocked'].includes(t.status));
  const taskSigs = open.map((t) => taskSignal(t, now));
  const pcSigs = pcs.map((p) => pcSignal(p, now));
  const overall = overallSignal([...taskSigs, ...pcSigs]);

  // 参照のリンク（指令リポジトリの Markdown）
  $('repoName').replaceChildren(link(`https://github.com/${CONFIG.owner}/${CONFIG.repo}`, `${CONFIG.owner}/${CONFIG.repo}`));
  $('docs').replaceChildren(...['inbox.md', 'roster.md', 'policy.md', 'AGENTS.md', 'README.md']
    .filter((p) => paths.includes(p)).flatMap((p, i) => [i ? ' ・ ' : '', link(blobUrl(branch, p), p)]));

  // まとめ: 全体の信号・メーター・件数
  const counts = {};
  for (const t of open) counts[t.status] = (counts[t.status] || 0) + 1;
  const urgent = open.filter((t) => t.priority === 'urgent' && t.status !== 'draft').length + inbox.urgent;
  const newest = pcs.map((p) => Date.parse(p.updatedAt)).filter((x) => !Number.isNaN(x)).sort((a, b) => b - a)[0];
  const freshMin = newest ? Math.max(0, Math.round((now - newest) / 60000)) : null;
  const ratio = doneRatio(archivedCount, open.length);
  const moving = active.length ? (counts.doing || 0) / active.length : 0;

  $('overall').replaceChildren(
    el('div', { class: 'overall' }, signal(overall, SIGNAL_JA[overall]),
      el('div', {}, el('div', { class: 'overall-title' }, '全体の信号'), el('div', { class: 'sub' }, SIGNAL_JA[overall]),
        el('div', { class: 'sub' }, `タスク 赤 ${taskSigs.filter((s) => s === 'red').length} / 黄 ${taskSigs.filter((s) => s === 'yellow').length} / 緑 ${taskSigs.filter((s) => s === 'green').length}・PC 赤 ${pcSigs.filter((s) => s === 'red').length} / 黄 ${pcSigs.filter((s) => s === 'yellow').length} / 緑 ${pcSigs.filter((s) => s === 'green').length}`))),
    el('div', { class: 'gauges' },
      gauge({ ratio, label: '完了の割合', value: `${Math.round(ratio * 100)}%`, sub: `完了 ${archivedCount} / 全 ${archivedCount + open.length} 件${agedCount ? `（アーカイブ ${agedCount} 件は数えない）` : ''}` }),
      gauge({ ratio: moving, label: '手が動いている割合', value: active.length ? `${Math.round(moving * 100)}%` : '—', sub: `作業中 ${counts.doing || 0} / 担当中 ${active.length} 件` }),
      gauge({ ratio: freshMin == null ? 1 : Math.min(freshMin / 180, 1), label: 'PC の最後の確認', value: freshMin == null ? '—' : ageText(new Date(newest).toISOString(), now), sub: '3 時間で振り切れ', tone: 'good-low' })),
  );

  const summary = $('summary');
  summary.replaceChildren(
    ...[[STATUS_JA.doing, counts.doing || 0, 'doing'], [STATUS_JA.waiting, counts.waiting || 0, 'waiting'], [STATUS_JA.review, counts.review || 0, 'review'], [STATUS_JA.blocked, counts.blocked || 0, 'blocked'], [STATUS_JA.ready, counts.ready || 0, 'ready'], ['受付の未整理', inbox.items.length, 'inbox'], ['緊急', urgent, 'urgent']]
      .map(([k, v, c]) => el('div', { class: `card c-${c}` + ((c === 'urgent' || c === 'blocked') && v ? ' alert' : '') }, el('div', { class: 'num' }, v), el('div', { class: 'label' }, k))),
  );
  if (truncated) summary.append(el('p', { class: 'note' }, '※ ファイルが多く、一覧の一部しか読み込めませんでした'));

  // グラフ
  $('charts').replaceChildren(
    // 並び: 利用者が動けば縮むもの（待ち時間）→ いまの量（案件ごと）→ 流れ（14 日）
    el('div', { class: 'chart' }, el('h3', {}, '利用者の番の待ち時間（判断待ち・マージ待ち）'), waitChart(userWaits(open, now), branch)),
    el('div', { class: 'chart' }, el('h3', {}, '案件ごとのタスク'), projectBars(countByProject(open), projects, branch)),
    el('div', { class: 'chart' }, el('h3', {}, '直近 14 日の起票と完了（タスク ID の日付）'), dayChart(countByDay(paths, 14, now))),
  );

  // ビジュアル（カード・マトリックス・ツリーマップ）
  renderVisuals({ open, files, projects, branch, now });

  // PC の「即時実行」の欄: 依頼中の印・前の依頼の結果・「今すぐ実行」のボタン
  const kickCell = (p) => {
    const id = String(p.agentId || '');
    const pending = (view && view.paths || []).includes(`state/kick/${id}.json`);
    const last = p.lastRequest;
    const btn = ctx && ctx.canWrite && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id) ? el('button', { type: 'button', class: 'mini' }, '今すぐ実行') : null;
    if (btn) btn.addEventListener('click', () => requestKick(id));
    return el('div', {}, btn,
      pending ? el('div', { class: 'sub warn' }, '依頼中（PC が見に行くのを待っている）') : null,
      last ? el('div', { class: 'sub clamp3', title: lastRequestText(last) }, lastRequestText(last)) : null);
  };
  const lastRequestText = (last) => `前の依頼${last.task ? `（${last.task}）` : ''}: ${last.result || ''}${last.handledAt ? `・${ageText(last.handledAt)}` : ''}${last.kept ? '（残して、やり直し待ち）' : ''}`;
  // 判断の欄。理由と即時実行の結果の全文は、「詳細」のダイアログで見る
  const decisionCell = (p) => {
    const decision = DECISION_JA[p.decision] || p.decision || '';
    const last = p.lastRequest;
    const detail = p.reason || last ? el('button', { type: 'button', class: 'mini pc-detail', 'aria-label': `${p.agentId || ''} の判断の詳細` }, '詳細') : null;
    if (detail) detail.addEventListener('click', () => {
      const dlg = $('dialog');
      const close = el('button', { type: 'button' }, '閉じる');
      close.addEventListener('click', () => dlg.close());
      dlg.replaceChildren(
        el('div', { class: 'dlg-head' }, el('h2', {}, `${p.agentId || ''} の判断`), closeX(dlg)),
        el('div', { class: 'dlg-body' },
          el('p', { class: 'sub' }, `${p.pc || ''}・最後の確認 ${p.updatedAt || '—'}`),
          el('h3', {}, `判断: ${decision || '—'}`), el('p', { class: 'pre' }, p.reason || '—'),
          ...(last ? [el('h3', {}, '即時実行'), el('p', { class: 'pre' }, lastRequestText(last))] : [])),
        el('div', { class: 'dlg-actions' }, close));
      if (!dlg.open) dlg.showModal();
    });
    return el('td', { class: 'reason-cell' }, decision, el('div', { class: 'sub clamp3', title: p.reason || '' }, p.reason || ''), detail);
  };

  // PC の利用率（5 時間・週）の欄。値は statusline-usage.ps1 が最後に書いた時点のもの（usage.capturedAt）
  const usageCell = (p, key) => {
    const u = p.usage;
    if (!u) return el('td', { title: 'この PC では利用率を書き出していない（キットの install.ps1 -CaptureUsage）' }, el('span', { class: 'sub' }, '—'));
    const v = usageView(u[key], now);
    // 5 時間のウィンドウは、切れたあと次のウィンドウが始まるまで、ステータスラインの JSON に出ない（キットの古い版では前のウィンドウの値も消える）
    if (!u[key]) return el('td', { title: key === 'fiveHour' ? '最後に書き出した時点の値に 5 時間のウィンドウが無い（ウィンドウが切れたあと、まだ次のウィンドウが始まっていない など）' : '最後に書き出した時点の値に週のウィンドウが無い' }, el('span', { class: 'sub' }, '—'), el('div', { class: 'sub' }, '値なし'));
    // 解除時刻を過ぎたウィンドウは、読み込み時点の値（新しいウィンドウなので 0%）を出す。前のウィンドウの値と解除時刻は小さく添える
    if (v.expired) return el('td', { title: '届いている値のウィンドウは、読み込み時点で解除時刻を過ぎている。新しいウィンドウの値は、PC がステータスラインの値を見回り（kick-poll.ps1）で push するまで届かない。その間は 0% と推定して出す（実際には使っていることがある）' },
      el('span', { class: `usage u-${v.level}` }, v.pct),
      el('div', { class: 'sub warn' }, `推定（ウィンドウの解除後の値がまだ届いていない。前のウィンドウ ${v.prevPct || '?'}・${v.resetsAt} に解除）`),
      u.capturedAt ? el('div', { class: 'sub' }, `値: ${ageText(u.capturedAt)}`) : null);
    return el('td', {},
      el('span', { class: `usage u-${v.level}` }, v.pct || '?'),
      v.resetsAt ? el('div', { class: 'sub' }, `解除 ${v.resetsAt}`) : null,
      u.capturedAt ? el('div', { class: 'sub' }, `値: ${ageText(u.capturedAt)}`) : null);
  };
  // 直近のスリープ（lastSleep）。理由がアイドル（スリープを止める要求が無かった）なら注意の色にする
  const sleepCell = (p) => {
    const v = sleepView(p.lastSleep);
    // いまの状態（スリープ中・スリープの予定。sleepState）を先頭に出す
    const st = sleepStateView(p, now);
    const head = st ? el('div', { class: `sleep-state ss-${st.kind}`, title: st.sub }, el('strong', {}, st.text)) : null;
    if (!v) return el('td', { title: 'この PC では直近のスリープを記録していない（キットの kick-poll.ps1 が lastSleep を書く）' }, head, el('span', { class: 'sub' }, '—'));
    return el('td', { class: v.idle ? 'warn' : '', title: v.reasonNote },
      head,
      head ? el('div', { class: 'sub' }, '直近:') : null,
      `${v.slept} → ${v.woke || '（戻った記録なし）'}`,
      el('div', { class: 'sub' }, [v.length, v.reason].filter(Boolean).join('・')),
      v.wake ? el('div', { class: 'sub' }, `戻し方: ${v.wake}`) : null,
      v.usage ? el('div', { class: 'sub' }, `直前の利用率: ${v.usage}`) : null,
      v.usageNote ? el('div', { class: 'sub warn' }, v.usageNote) : null);
  };
  // 次の復帰（上限の解除）: 復帰タスクの次の実行、無ければセッションの記録の上限の解除。どちらも無ければ「なし」
  // 次の復帰: PC を起こすタスクのうち次に動くもの（nextWake。上限の解除・週次・確認の復帰）。上限の解除待ちは別に添える
  const resumeCell = (p) => {
    const w = nextWakeView(p, now);
    const r = nextResume(p, now);
    const limitLine = r ? el('div', { class: 'sub' }, `上限の解除: ${absText(r.at)}（${r.kind === 'wake' ? '復帰タスク' : 'セッションの記録'}）`) : el('div', { class: 'sub' }, '上限の解除待ちは無い');
    if (w) return el('td', { title: w.task }, `${absText(w.at)}（${ageText(w.at)}）`, el('div', { class: 'sub' }, w.label), limitLine);
    if (!r) return el('td', {}, el('span', { class: 'sub' }, 'なし'), limitLine);
    return el('td', {}, `${absText(r.at)}（${ageText(r.at)}）`, el('div', { class: 'sub' }, r.kind === 'wake' ? '復帰タスク' : 'セッションの記録の上限の解除'));
  };

  // PC
  const pcBody = $('pcs');
  // 名簿にあって、PC の状況を書かないエージェント（クラウドなど）。PC だけの欄は「—」
  const others = agentsWithoutPc(roster, pcs, tasks, cloudWorkText);
  const otherRow = (a) => {
    const none = () => el('td', { title: 'PC の状況を書かないエージェントのため、記録がありません' }, el('span', { class: 'sub' }, '—'));
    const parts = [['作業中', a.doing], ['判断・マージ待ちなど', a.held], ['着手待ち（指名）', a.ready]].filter(([, l]) => l.length);
    return el('tr', { class: 'agent-only' },
      el('td', {}, signal(a.doing.length ? 'green' : 'off', a.doing.length ? '緑（作業中のタスクを担当している）' : '消灯（担当して作業中のタスクが無い）')),
      el('td', {}, agentLink(a.id, roster, branch, files), el('div', { class: 'sub' }, [a.pc, a.tool].filter(Boolean).join(' ・ '))),
      none(), none(),
      a.lastAt ? el('td', { title: '進行中のタスクの担当・ログと、クラウドの作業の実行の印から' }, ageText(a.lastAt), el('div', { class: 'sub' }, `${a.lastAt}（タスクなどの記録）`))
        : el('td', { title: '進行中のタスクに、このエージェントの記録がありません（完了したタスクは見ません）' }, el('span', { class: 'sub' }, '記録なし')),
      none(),
      el('td', { class: 'reason-cell' }, ...(parts.length ? parts.map(([name, l]) => el('div', { title: l.map((t) => t.title || t.id).join('\n') }, `${name} ${l.length} 件`)) : ['担当・指名のタスクなし'])),
      none(), none(), none(), none(), none());
  };
  if (pcs.length === 0 && others.length === 0) {
    pcBody.replaceChildren(el('p', { class: 'note' }, 'PC の状況はまだありません（自動起動 kick.ps1 を有効にした PC が state/pcs/ に書きます）'));
  } else {
    const rows = pcs.sort((a, b) => String(a.agentId).localeCompare(String(b.agentId))).map((p) => {
      const s = p.sessions || {};
      const stale = Date.now() - Date.parse(p.updatedAt) > 3 * 3600 * 1000;
      const file = files.pcs.find((f) => f === `state/pcs/${p.agentId}.json`);
      const sess = p.sessions ? el('div', { class: 'sessions' },
        ...[['working', '動いている'], ['waiting-input', '入力待ち'], ['limit', '上限'], ['empty', '指示なし'], ['stale', '古い']]
          .map(([k, ja]) => el('span', { class: `pill s-${k}` + ((s[k] ?? 0) ? '' : ' zero') }, `${ja} ${s[k] ?? 0}`))) : '—';
      return el('tr', {},
        el('td', {}, signal(pcSignal(p, now))),
        el('td', {}, agentLink(p.agentId || '', roster, branch, files), el('div', { class: 'sub' }, p.pc || '', file ? ' ・ ' : '', file ? link(blobUrl(branch, file), 'JSON') : null)),
        usageCell(p, 'fiveHour'),
        usageCell(p, 'sevenDay'),
        el('td', { class: stale ? 'warn' : '' }, ageText(p.updatedAt), el('div', { class: 'sub' }, p.updatedAt || '')),
        sleepCell(p),
        decisionCell(p),
        el('td', {}, sess),
        resumeCell(p),
        el('td', {}, p.weeklyNextAt ? `${ageText(p.weeklyNextAt)}（${p.weeklyNextAt}）` : '—'),
        el('td', {}, p.lastLaunchedAt ? `${ageText(p.lastLaunchedAt)}（${p.lastKind || ''}）` : '—'),
        el('td', { class: 'kick-cell' }, kickCell(p)),
      );
    });
    pcBody.replaceChildren(el('table', {},
      el('thead', {}, el('tr', {}, ...['信号', 'エージェント / PC', '5 時間の利用', '週の利用', '最後の確認', 'スリープ（いま・直近）', '判断', 'セッション', '次の復帰', '次の週次の起動', '前に起こした', '即時実行'].map((h) => el('th', {}, h)))),
      el('tbody', {}, ...rows, ...others.map(otherRow))), limitBlock({ pcs, roster, now }));
  }

  // タスク
  const taskBody = $('tasks');
  const allPrUrls = [];
  if (open.length === 0) taskBody.replaceChildren(el('p', { class: 'note' }, '進行中・待ちのタスクはありません'));
  else {
    const table = el('table', {},
      // 列の順: 目で追う順（信号 → いまの状態 → 優先 → 何のタスクか → 誰が → どこまで → PR → 操作）。案件・段階・ID はタスクの欄の 2 行目にまとめた。
      // 行は 2〜3 行の高さに抑え（現在地は 2 行で切る）、全文と PR のすべては「詳細」のダイアログで見る
      el('thead', {}, el('tr', {}, ...['信号', '状態', '優先', 'タスク', '担当', '現在地', '未マージの PR / MR', '操作'].map((h) => el('th', {}, h)))),
      el('tbody', {}, ...open.map((t) => {
        const p = projects.get(t.project);
        const prs = findPullRequests(t.refsText, p ? p.repos : []);
        allPrUrls.push(...prs.map((x) => x.url));
        const c = compactPrs(prs, prStateOf);
        const who = t.claimedBy || t.assignee;
        const detail = el('button', { type: 'button', class: 'mini', title: '現在地の全文と、PR / MR のすべてを見る' }, '詳細');
        detail.addEventListener('click', () => openTaskDetail(t, prs, p, branch));
        const progress = [t.progress, t.next ? '次: ' + t.next : ''].filter(Boolean).join('\n');
        return el('tr', { class: 'st-' + t.status },
          el('td', {}, signal(taskSignal(t, now))),
          el('td', {}, phaseBadge(t), stageBar(t, prs.length > 0)),
          el('td', { class: 'pr-' + t.priority }, PRIORITY_JA[t.priority] || t.priority),
          el('td', { class: 'task-cell' }, el('div', { class: 'clamp', title: t.title || t.id }, link(blobUrl(branch, t.path), t.title || t.id)),
            el('div', { class: 'sub' }, link(p ? blobUrl(branch, p.path) : '', t.project), ` ・ ${t.stage || ''} ・ ${t.id}`)),
          el('td', {}, agentLink(who, roster, branch, files), el('div', { class: 'sub' }, t.heartbeatAt ? '印 ' + ageText(t.heartbeatAt) : '')),
          el('td', { class: 'progress-cell' }, progress ? el('div', { class: 'clamp', title: progress }, t.progress, t.next ? el('div', { class: 'sub' }, '次: ' + t.next) : null) : el('span', { class: 'sub' }, '—')),
          el('td', {}, c.shown.length ? el('ul', { class: 'prs' }, ...c.shown.map((x) => el('li', {}, link(x.url, x.label), parsePrUrl(x.url) ? mergeButton(t, x) : null))) : el('span', { class: 'sub' }, prs.length ? 'なし' : '—'),
            (c.rest || c.done) ? el('div', { class: 'sub' }, [c.rest ? `ほか ${c.rest} 件` : '', c.done ? `マージ済み・閉じた ${c.done} 件` : ''].filter(Boolean).join('・')) : null),
          el('td', {}, el('div', { class: 'ops' }, detail, ctx.canWrite ? editButton(t) : null, ctx.canWrite ? copyButton(t, () => ctx.texts.get(t.path)) : null)));
      })),
    );
    const more = foldExtra('tasks', [...table.tBodies[0].rows], TASK_LIMIT, (i) => ['waiting', 'blocked'].includes(open[i].status) || open[i].questions.some((q) => !q.answer));
    taskBody.replaceChildren(...[table, more].filter(Boolean));
    loadTaskPrStates(allPrUrls);
  }

  // 並べ替え
  renderBoard(open);

  // マージ待ちのタスクの PR がすべてマージ済み・閉じたか（GitHub の画面でマージしたとき）。読み終えて変われば描き直す
  checkReviewPrs(tasks, projects);

  // マージの流れ（マージ待ちの PR を、案件を横断して優先度の順に 1 件ずつ: レビュー → 承認 → マージ → 次へ）
  renderMergeFlow({ tasks, projects, branch });

  // 未マージの PR（節を開いたときだけ読む）
  renderOpenPrs({ tasks, projects });

  // 完了（節を開いたときだけ読む）
  renderDone({ files, projects, branch });

  // 案件とリポジトリ
  const pj = [...projects.values()].sort((a, b) => a.id.localeCompare(b.id));
  $('projects').replaceChildren(pj.length ? el('table', {},
    el('thead', {}, el('tr', {}, ...['案件', '進行中・待ち', '完了', 'リポジトリ・アカウント'].map((h) => el('th', {}, h)))),
    el('tbody', {}, ...pj.map((p) => {
      const mine = open.filter((t) => t.project === p.id);
      const done = files.archived.filter((x) => x.startsWith(`projects/${p.id}/archive/`)).length;
      return el('tr', {},
        el('td', {}, link(blobUrl(branch, p.path), p.id), el('div', { class: 'sub' }, p.title)),
        el('td', {}, String(mine.length), el('div', { class: 'sub' }, OPEN.filter((s) => mine.some((t) => t.status === s)).map((s) => `${STATUS_JA[s]} ${mine.filter((t) => t.status === s).length}`).join('・'))),
        el('td', {}, String(done)),
        el('td', {}, repoLinks(p)));
    }))) : el('p', { class: 'note' }, '案件がありません'));

  // 受付と、手が空いた時の定義
  const ib = $('inbox');
  const inboxRows = inbox.items.map((i) => el('li', {}, i.urgent ? el('span', { class: 'badge st-blocked' }, '緊急') : null, i.solo ? el('span', { class: 'badge pr-solo-badge' }, '単独') : null, i.urgent || i.solo ? ' ' : null, i.heading));
  const inboxMore = foldExtra('inbox', inboxRows, INBOX_LIMIT, (i) => inbox.items[i].urgent);
  ib.replaceChildren(...[
    el('h3', {}, `受付の未整理 ${inbox.items.length} 件`),
    inbox.items.length ? el('ul', { class: 'inbox-items' }, ...inboxRows) : el('p', { class: 'note' }, 'ありません'),
    inboxMore,
    el('h3', {}, `手が空いた時に実行するタスク ${inbox.idle.length} 件`),
    inbox.idle.length ? el('ul', {}, ...inbox.idle.map((d) => {
      const p = projects.get(d.project);
      return el('li', {}, link(p ? blobUrl(branch, p.path) : '', d.project), `: ${d.title}`,
        el('span', { class: 'sub' }, `（${d.stage === 'implement' ? '実装まで' : '提案だけ'}・${d.interval || '毎日'}・最終実施 ${d.last || 'なし'}）`));
    })) : el('p', { class: 'note' }, 'ありません'),
    files.inbox ? el('p', {}, link(blobUrl(branch, files.inbox), 'inbox.md を GitHub で開く')) : null,
  ].filter(Boolean));
  $('main').hidden = false;
}

// ---- 「最近の完了」の節: 終わったものを日ごとに見る・探す・詳細から戻す・追記・コピーして起票（節を開いたときだけ読む） ----
// 完了（archive/）は、まとめて読んで完了の新しい順に並べる。アーカイブ（archived/）は、選んだときだけ足す（20261224-dashboard-done-section-review）

const DONE_PAGE = 20;            // 1 回に出す数（「さらに表示」で増やす。読み込みのたびに戻す。API は使わない）
let doneShown = DONE_PAGE;
const DONE_REST = 60;            // まとめ読み（GraphQL）が使えないときに、1 件ずつ読む数の上限
let doneSkipped = 0;             // 上限のため読まなかった数
const doneFilter = { q: '', project: '', aged: false };   // 絞り込み（このページを開いている間だけ覚える）

function renderDone({ files, projects, branch }) {
  const box = $('done');
  const fold = box.closest('details');
  const aged = files.aged || [];
  $('doneCount').textContent = `（${files.archived.length} 件${aged.length ? `・アーカイブ ${aged.length} 件` : ''}）`;
  const list = el('div', {});
  const paths = () => [...files.archived, ...(doneFilter.aged ? aged : [])];
  const failed = (e) => list.replaceChildren(el('p', { class: 'status error' }, `読み込めませんでした（${e.status || e.message}）。「再読み込み」からやり直してください`));
  const drawList = () => {
    const rows = filterDone(paths().map((p) => archivedCache && archivedCache.get(p)).filter(Boolean), doneFilter);
    if (!rows.length) { list.replaceChildren(el('p', { class: 'note' }, doneFilter.q || doneFilter.project ? '当てはまるタスクはありません' : '完了したタスクはありません')); return; }
    const body = groupByDay(rows).flatMap((g) => {
      const shown = g.rows.filter((t) => rows.indexOf(t) < doneShown);
      return shown.length ? [el('tr', { class: 'day' }, el('th', { colspan: '3', scope: 'colgroup' }, `${g.label} ${g.rows.length} 件`)), ...shown.map((t) => doneRow(t, projects, branch))] : [];
    });
    const rest = rows.length - doneShown;
    const more = rest > 0 ? el('button', { type: 'button', class: 'mini' }, `さらに表示（あと ${rest} 件）`) : null;
    if (more) more.addEventListener('click', () => { doneShown += DONE_PAGE; drawList(); });
    list.replaceChildren(el('div', { class: 'scroll' }, el('table', { class: 'done-table' },
      el('thead', {}, el('tr', {}, ...['タスク', '成果（PR / MR）', ''].map((h) => el('th', {}, h)))), el('tbody', {}, ...body))), ...(more ? [el('p', {}, more)] : []),
      ...(doneSkipped ? [el('p', { class: 'note' }, `まとめ読みが使えないため、起票の新しいものから読みました。残り ${doneSkipped} 件は「再読み込み」で続きを読みます`)] : []));
  };
  const readAll = () => {
    const missing = paths().filter((p) => !archivedTexts.has(p)).sort(byIdDesc);
    if (!missing.length) { doneSkipped = 0; drawList(); return; }
    const note = el('p', { class: 'note' }, `読み込み中…（0 / ${missing.length} 件）`);
    list.replaceChildren(note);
    readArchived(missing, (n) => { note.textContent = `読み込み中…（${n} / ${missing.length} 件）`; }, DONE_REST).then((n) => { doneSkipped = n; drawList(); }, failed);
  };
  const draw = () => {
    const q = el('input', { type: 'search', placeholder: '件名・ID・成果物で探す', 'aria-label': '完了したタスクを探す', value: doneFilter.q });
    q.addEventListener('input', () => { doneFilter.q = q.value; doneShown = DONE_PAGE; drawList(); });
    const ids = [...new Set([...files.archived, ...aged].map((p) => p.split('/')[1]))].sort();
    const pj = el('select', { 'aria-label': '案件' }, el('option', { value: '' }, 'すべての案件'), ...ids.map((x) => el('option', { value: x }, x)));
    pj.value = doneFilter.project;
    pj.addEventListener('change', () => { doneFilter.project = pj.value; doneShown = DONE_PAGE; drawList(); });
    const old = el('input', { type: 'checkbox' });
    old.checked = doneFilter.aged;
    old.addEventListener('change', () => { doneFilter.aged = old.checked; doneShown = DONE_PAGE; readAll(); });
    box.replaceChildren(el('div', { class: 'done-filter' }, q, pj, aged.length ? el('label', { class: 'check' }, old, ` アーカイブ（古い ${aged.length} 件）も含める`) : null), list);
    readAll();
  };
  if (fold.open) draw();
  else box.replaceChildren(el('p', { class: 'note' }, '開くと、最近終わったタスクを日ごとに表示します'));
  fold.ontoggle = () => { if (fold.open && ctx) draw(); };
}

const byIdDesc = (a, b) => b.split('/').pop().localeCompare(a.split('/').pop());

function doneRow(t, projects, branch) {
  const pj = projects.get(t.project);
  const prs = findPullRequests(t.refsText, pj ? pj.repos : []);
  const detail = el('button', { type: 'button', class: 'mini' }, '詳細');
  detail.addEventListener('click', () => openDoneDetail(t, prs, branch));
  const mark = t.status === 'dropped' ? '取りやめ' : t.aged ? 'アーカイブ' : '';
  const ms = doneTime(t);
  return el('tr', {},
    el('td', {}, mark ? el('span', { class: `badge st-${t.status}` }, mark) : null, mark ? ' ' : null, link(blobUrl(branch, t.path), t.title || t.id),
      el('div', { class: 'sub' }, `${t.project}${ms ? `・${new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}`)),
    el('td', {}, prs.length ? el('ul', { class: 'prs' }, ...prs.slice(0, 2).map((x) => el('li', {}, link(x.url, x.label))), prs.length > 2 ? el('li', { class: 'sub' }, `ほか ${prs.length - 2} 件`) : null) : el('span', { class: 'sub' }, '—')),
    el('td', {}, detail));
}

// 詳細: 成果物・未確認の全文と、戻す・追記・コピーして起票
function openDoneDetail(t, prs, branch) {
  const text = archivedTexts.get(t.path);
  if (text == null) return;
  const dlg = $('dialog');
  const part = (name) => section(text, name).replace(/<!--[\s\S]*?-->/g, '').trim();
  const block = (title, body) => (body ? [el('h3', {}, title), el('p', { class: 'pre' }, ...linkify(body))] : []);
  const close = el('button', { type: 'button' }, '閉じる');
  close.addEventListener('click', () => dlg.close());
  dlg.replaceChildren(
    el('div', { class: 'dlg-head' }, el('h2', {}, t.title || t.id), closeX(dlg)),
    el('div', { class: 'dlg-body' },
      el('p', { class: 'sub' }, link(blobUrl(branch, t.path), t.path), t.updated ? ` ・ ${new Date(t.updated).toLocaleString()}` : ''),
      ...block('成果物', part('成果物') || '（記載なし）'),
      ...block('未確認・推測', part('未確認・推測'))),
    el('div', { class: 'dlg-actions' }, close, ...(ctx.canWrite ? [copyButton(t, () => archivedTexts.get(t.path)), addendumButton(t), reopenButton(t)] : [])));
  if (!dlg.open) dlg.showModal();
}

function reopenButton(t) {
  const b = el('button', { type: 'button', class: 'mini primary', title: 'archive/ から tasks/ に戻し、担当を空にする' }, '戻す');
  b.addEventListener('click', () => openReopen(t));
  return b;
}

function addendumButton(t) {
  const b = el('button', { type: 'button', class: 'mini', title: '依頼（原文）の下に、日付つきで追記する（archive/ のまま）' }, '追記');
  b.addEventListener('click', () => openAddendum(t));
  return b;
}

// コピーして起票（完了か否かによらない）。getText は元のタスクの本文を返す
function copyButton(t, getText) {
  const b = el('button', { type: 'button', class: 'mini', title: '依頼（原文）を写して、新しいタスクを作る' }, 'コピーして起票');
  b.addEventListener('click', () => {
    if (!ctx || !ctx.canWrite || busy || !newRequestForm) return;
    const text = getText();
    if (text == null) { setStatus('元のタスクの本文が読めていません。「再読み込み」からやり直してください', 'error'); return; }
    newRequestForm.prefill(copyRequest(text, { id: t.id, path: t.path }));
    openNewRequest();
  });
  return b;
}

// 戻す: archive/<ID>.md を消し、tasks/<ID>.md を作る（1 コミット）
function openReopen(t) {
  if (!ctx || !ctx.canWrite || busy) return;
  const text = archivedTexts.get(t.path);
  if (text == null) return;
  const to = tasksPathOf(t.path);
  const dlg = $('dialog');
  const status = el('select', { name: 'status' }, ...['ready', 'draft'].map((s) => el('option', { value: s }, `${STATUS_JA[s] || s}（${s}）`)));
  const prev = lastClaimer(text);
  const assignee = el('input', { name: 'assignee', value: t.assignee || 'any', spellcheck: 'false', list: 'agentIdsReopen' });
  const agents = el('datalist', { id: 'agentIdsReopen' }, ...['any', 'claude', 'copilot', ...(view.roster || []).map((r) => r.id)].map((v) => el('option', { value: v })));
  const addendum = el('textarea', { name: 'addendum', rows: '5', placeholder: '（任意）やり直す理由・追加の依頼。「依頼（原文）」の下に日付つきで足す', spellcheck: 'false' });
  const note = el('input', { name: 'log', placeholder: '（任意）ログに残すメモ', spellcheck: 'false' });
  const row = (label, input, sub) => el('label', { class: 'field' }, el('span', {}, label), input, sub ? el('span', { class: 'sub' }, sub) : null);
  const msg = el('p', { class: 'status', role: 'status' });
  const next = el('button', { type: 'button', class: 'primary' }, '差分を表示');
  const cancel = el('button', { type: 'button' }, 'キャンセル');
  cancel.addEventListener('click', () => dlg.close());
  next.addEventListener('click', () => {
    try {
      if (ctx.blobs.has(to)) throw new Error(`${to} がすでにあります。「再読み込み」で確認してください`);
      const after = reopenTask(text, { status: status.value, assignee: assignee.value, addendum: addendum.value, log: note.value, who: WHO() });
      confirmAndSend(`戻すの確認: ${t.id}`, [
        { path: t.path, before: text, after: '', remove: true },
        { path: to, before: '', after },
      ], commitMessage(ctx.login, '戻す', [t.id]), { back: () => openReopen(t) });
    } catch (e) { msg.className = 'status error'; msg.textContent = e.message; }
  });
  dlg.replaceChildren(
    el('h2', {}, `戻す: ${t.title || t.id}`),
    el('div', { class: 'dlg-body' },
      el('p', { class: 'sub' }, link(blobUrl(ctx.branch, t.path), t.path), ` → ${to}`),
      agents,
      el('div', { class: 'fields' },
        row('戻す先の状態', status, '着手待ち（ready）にすると、自動起動・next の候補に入る。下書き（draft）は候補に入らない'),
        row('割り当て（assignee）', assignee, prev ? `前に担当したのは ${prev}。同じエージェントに戻すなら、その ID を書く` : 'any・エージェントの ID・道具の名前')),
      el('label', { class: 'field' }, el('span', {}, '依頼への追記'), addendum),
      el('h3', {}, 'ログ'), note),
    msg, el('div', { class: 'dlg-actions' }, cancel, next));
  if (!dlg.open) dlg.showModal();
}

// 追記（archive/ のまま）
function openAddendum(t) {
  if (!ctx || !ctx.canWrite || busy) return;
  const text = archivedTexts.get(t.path);
  if (text == null) return;
  const dlg = $('dialog');
  const addendum = el('textarea', { name: 'addendum', rows: '6', placeholder: '「依頼（原文）」の下に日付つきで足す', spellcheck: 'false' });
  const msg = el('p', { class: 'status', role: 'status' });
  const next = el('button', { type: 'button', class: 'primary' }, '差分を表示');
  const cancel = el('button', { type: 'button' }, 'キャンセル');
  cancel.addEventListener('click', () => dlg.close());
  next.addEventListener('click', () => {
    try {
      const after = addendumOnly(text, addendum.value, { who: WHO() });
      confirmAndSend(`追記の確認: ${t.id}`, [{ path: t.path, before: text, after }], commitMessage(ctx.login, '追記', [t.id]), { back: () => openAddendum(t) });
    } catch (e) { msg.className = 'status error'; msg.textContent = e.message; }
  });
  dlg.replaceChildren(
    el('h2', {}, `追記: ${t.title || t.id}`),
    el('div', { class: 'dlg-body' },
      el('p', { class: 'sub' }, link(blobUrl(ctx.branch, t.path), t.path), '（完了のまま。やり直してほしいときは「戻す」で一緒に書けます）'),
      el('label', { class: 'field' }, el('span', {}, '追記'), addendum)),
    msg, el('div', { class: 'dlg-actions' }, cancel, next));
  if (!dlg.open) dlg.showModal();
}

// ログから、最後に担当したエージェント（claim の行）を拾う。ダッシュボードの書き込みは除く
function lastClaimer(text) {
  const ids = [...String(text).matchAll(/^- \S+ \[([^\]]+)\] claim/gm)].map((m) => m[1]).filter((x) => !x.startsWith('dashboard:'));
  return ids.length ? ids[ids.length - 1] : '';
}

// ---- 依頼の登録（受付への追記、またはタスクファイルの作成。どちらも 1 コミット） ----

// 入力欄は読み込みのたびに 1 つ作り、ダイアログを閉じても入力を残す（送れたら空にする）
let newRequestForm = null;

function openNewRequest() {
  if (!ctx || !ctx.canWrite || busy || !newRequestForm) return;
  const dlg = $('dialog');
  dlg.replaceChildren(el('h2', {}, '依頼の登録'), newRequestForm.node);
  if (!dlg.open) dlg.showModal();
  newRequestForm.focus();
}

function buildNewRequestForm(roster) {
  const f = {
    dest: el('select', { name: 'dest' },
      el('option', { value: 'inbox' }, '受付（inbox.md）に追記する。エージェントが次の機会にタスクへ起こす'),
      el('option', { value: 'task' }, 'タスクファイルを直接作る（status: ready ですぐ一覧に出る）')),
    project: el('select', { name: 'project' }, el('option', { value: '' }, '（選ぶ）'), ...ctx.projectIds.map((p) => el('option', { value: p }, p))),
    title: el('input', { name: 'title', placeholder: '何をしてほしいか（1 行）', spellcheck: 'false' }),
    slug: el('input', { name: 'slug', placeholder: '英数字の短い名前（例 ui-audit）', spellcheck: 'false', autocomplete: 'off' }),
    stage: el('select', { name: 'stage' }, ...STAGES.map((s) => el('option', { value: s }, { propose: '提案だけ（propose）', implement: '実装・PR まで（implement）', merge: 'マージまで（merge）' }[s]))),
    priority: el('select', { name: 'priority' }, ...PRIORITIES.map((p) => el('option', { value: p }, `${PRIORITY_JA[p]}（${p}）`))),
    assignee: el('input', { name: 'assignee', value: 'any', spellcheck: 'false', list: 'agentIds' }),
    body: el('textarea', { name: 'body', rows: '6', placeholder: 'やってほしいこと・完了の条件・やらないこと・参考の場所（自由に。タスクファイルでは「依頼（原文）」に入る）', spellcheck: 'false' }),
  };
  f.priority.value = 'normal';
  const newOpt = el('option', { value: '新規' }, '新規（受付だけ。本文にリポジトリの場所を書く）');
  f.project.append(newOpt);
  const agents = el('datalist', { id: 'agentIds' }, ...['any', 'claude', 'copilot', ...roster.map((r) => r.id)].map((v) => el('option', { value: v })));
  const row = (label, input, sub) => el('label', { class: 'field' }, el('span', {}, label), input, sub ? el('span', { class: 'sub' }, sub) : null);
  const slugRow = row('短い名前（タスク ID の後半）', f.slug, 'タスクファイルを直接作るときだけ使う。小文字の英数字とハイフン');
  const sync = () => {
    const task = f.dest.value === 'task';
    slugRow.hidden = !task;
    newOpt.disabled = task;
    if (task && f.project.value === '新規') f.project.value = '';
  };
  f.dest.addEventListener('change', sync);
  sync();
  const msg = el('p', { class: 'status', role: 'status' });
  const next = el('button', { type: 'button', class: 'primary' }, '差分を表示');
  const cancel = el('button', { type: 'button' }, '閉じる（入力は残す）');
  cancel.addEventListener('click', () => $('dialog').close());
  const form = {
    node: el('div', { class: 'dlg-body new-request' },
      el('p', { class: 'note' }, '依頼を指令リポジトリに書きます。送信する前に差分を見せます。緊急（urgent）は、作業中のエージェントが中断して先に行います（AGENTS.md 7.2）。単独（solo）は、作業中のタスクの区切りのあと高より先に行い、その着手中は同じアカウントでほかのセッションを動かしません（7.3）。'),
      agents,
      el('div', { class: 'fields' },
        row('書く先', f.dest), row('案件', f.project), row('件名', f.title), slugRow,
        row('段階', f.stage), row('優先度', f.priority), row('担当（assignee）', f.assignee, 'any・エージェントの ID・道具の名前')),
      el('label', { class: 'field' }, el('span', {}, '本文'), f.body),
      msg, el('div', { class: 'dlg-actions' }, cancel, next)),
    focus: () => (f.project.value ? f.title : f.project).focus(),
    reset: () => { f.title.value = ''; f.slug.value = ''; f.body.value = ''; msg.textContent = ''; },
    // コピーして起票: 入力欄を元のタスクの値で埋める（書く先はタスクファイル。短い名前は空にして選ばせる）
    prefill: (v) => {
      f.dest.value = 'task'; sync();
      if (ctx.projectIds.includes(v.project)) f.project.value = v.project;
      f.title.value = v.title; f.slug.value = ''; f.stage.value = v.stage; f.priority.value = v.priority;
      f.assignee.value = 'any'; f.body.value = v.body; msg.textContent = '';
    },
  };
  next.addEventListener('click', () => submitNewRequest(f, msg, form).catch((e) => { msg.className = 'status error'; msg.textContent = e.message || String(e); }));
  return form;
}

async function submitNewRequest(f, msg, form) {
  const opts = { back: openNewRequest, onSent: form.reset };
  if (!ctx || !ctx.canWrite || busy) return;
  msg.className = 'status'; msg.textContent = '';
  const v = { project: f.project.value, title: f.title.value, stage: f.stage.value, priority: f.priority.value, assignee: f.assignee.value, body: f.body.value };
  if (f.dest.value === 'inbox') {
    if (!ctx.inboxPath) throw new Error('指令リポジトリに inbox.md がありません');
    const entry = inboxEntry(v);
    const after = appendToInbox(ctx.inboxText, entry);
    // inbox.md はクラウドの起票・エージェントの整理で頻繁に変わる。競合したら、最新の inbox.md の末尾に同じ件を足し直す
    const rebuild = async () => {
      const latest = await refreshFile(ctx.inboxPath);
      ctx.inboxText = latest;
      return [{ path: ctx.inboxPath, before: latest, after: appendToInbox(latest, entry) }];
    };
    confirmAndSend(`受付への追記の確認: ${v.project}`, [{ path: ctx.inboxPath, before: ctx.inboxText, after }],
      commitMessage(ctx.login, `受付に追記 ${v.project}: ${v.title}`.slice(0, 100)), { ...opts, rebuild });
    return;
  }
  const slug = normalizeSlug(f.slug.value);
  if (!slug) throw new Error('短い名前（英数字）を入れてください');
  f.slug.value = slug;
  const prefix = `projects/${v.project}/`;
  const ids = ctx.taskPaths.filter((p) => p.startsWith(prefix)).map((p) => p.split('/').pop().replace(/\.md$/, ''));
  const id = newTaskId(slug, ids);
  const tpl = (await gh(ctx.token, `${REPO()}/contents/templates/task.md?ref=${ctx.head.sha}`, { raw: true })).body;
  const text = renderTask(tpl, { ...v, id, source: 'direct', request: v.body, now: isoLocal(), agent: WHO() });
  confirmAndSend(`タスクの作成の確認: ${id}`, [{ path: `${prefix}tasks/${id}.md`, before: '', after: text }], commitMessage(ctx.login, '起票', [id]), opts);
}

// ---- ビジュアル（見栄えのための部品。データはいまの一覧だけ。外部のライブラリは使わず DOM と SVG） ----

function renderVisuals({ open, files, projects, branch, now }) {
  const rows = projectSummary(open, files.archived, [...projects.keys()]);
  const projLink = (id, cls) => { const p = projects.get(id); return link(p ? blobUrl(branch, p.path) : '', id, cls); };
  $('visuals').replaceChildren(
    el('div', { class: 'viz-block' }, el('h3', {}, 'カード（案件ごと）'), projectCards(rows, projLink, now)),
    el('div', { class: 'viz-block' }, el('h3', {}, 'マトリックス（案件 × 状態・優先度）'), taskMatrix(open, rows, projLink)),
    el('div', { class: 'viz-block' }, el('h3', {}, 'ツリーマップ（案件の大きさ = タスクの数。中は状態と完了）'), treemap(rows)),
    el('div', { class: 'viz-block' }, el('h3', {}, 'ガントチャート（起票から今・完了まで）'), ganttBlock({ open, files, branch, now })),
    el('div', { class: 'viz-block' }, el('h3', {}, `リボンチャート（直近 ${RIBBON_DAYS} 日の起票の累計。日ごとに多い案件が上）`), ribbonChart(files, now)),
    el('div', { class: 'viz-block' }, el('h3', {}, `GitHub の芝（組織 ${CONFIG.org} とメンバー。直近 1 年）`), contribBlock()),
  );
}

// ---- ガントチャート ----

const GANTT_PERIODS = [1, 3, 7, 14, 30];   // 期間の選択肢（日）。1 = 今日だけ（3 時間ごとの目盛り）
const GANTT_DEFAULT = 14;
const GANTT_LIMIT = 20;           // 最初に出す行の数（新しい順）。「すべて表示」で残りを開く（ブラウザに覚える）
const GANTT_ARCHIVE_MAX = 40;    // 完了を読むのは、ID の日付がウィンドウの始まりより期間ぶん前までのものを、新しい順にこの数まで
let archivedCache = null;        // 読んだ完了のタスク（パス → タスク。読み込みのたびに消す）
let archivedTexts = new Map();   // 読んだ完了のタスクの本文（パス → 本文。戻す・追記に使う）

// 完了のタスク（archive/）を、読んだ時点のコミットで読む（まだ読んでいないものだけ）
// まず GraphQL で 40 件ずつまとめて読み、使えない・読めないものだけを REST で 1 件ずつ読む。onProgress(読めた数)
// restLimit: REST で読む数の上限（何百件も続けて呼ばない）。paths の前から読み、読まなかった数を返す
const BLOB_BATCH = 40;
const blobTexts = new Map();       // blob の sha → 本文。sha が同じなら中身も同じなので、再読み込みをまたいで使う（トークンを削除したら消す）
async function readArchived(paths, onProgress = () => {}, restLimit = Infinity) {
  const at = ctx;   // 読んでいる間に再読み込みされたら、古い結果を新しい状態に混ぜない
  const keep = (p, text) => { archivedTexts.set(p, text); (archivedCache ||= new Map()).set(p, parseTask(p, text)); };
  const all = paths.filter((p) => !archivedTexts.has(p));
  const batches = [];
  for (const p of all) { const x = blobTexts.get(ctx.blobs.get(p)); if (x != null) keep(p, x); }
  const known = all.filter((p) => !archivedTexts.has(p) && /^[0-9a-f]{40,64}$/.test(ctx.blobs.get(p) || ''));
  for (let i = 0; i < known.length; i += BLOB_BATCH) batches.push(known.slice(i, i + BLOB_BATCH));
  let n = 0;
  await mapLimit(batches, 3, async (ps) => {
    const oids = ps.map((p) => at.blobs.get(p));
    let texts;
    try { texts = blobsResult(((await gh(at.token, '/graphql', { method: 'POST', body: { query: blobsQuery(oids), variables: { o: CONFIG.owner, r: CONFIG.repo } } })).body.data || {}).repository, oids); }
    catch { return; }   // 下の REST で読む
    if (ctx !== at) return;
    ps.forEach((p, i) => { if (texts[i] != null) { keep(p, texts[i]); blobTexts.set(oids[i], texts[i]); n++; } });
    onProgress(n);
  });
  if (ctx !== at) return 0;
  const left = all.filter((p) => !archivedTexts.has(p));
  const missing = left.slice(0, restLimit);
  const texts = await mapLimit(missing, 6, (p) => gh(ctx.token, `${REPO()}/contents/${p.split('/').map(encodeURIComponent).join('/')}?ref=${at.head.sha}`, { raw: true }).then((r) => { onProgress(++n); return r.body; }));
  if (ctx !== at) return 0;
  archivedCache ||= new Map();
  missing.forEach((p, i) => { keep(p, texts[i]); if (at.blobs.get(p)) blobTexts.set(at.blobs.get(p), texts[i]); });
  return left.length - missing.length;
}

const ganttDays = () => { const d = Number(prefs.get('ganttDays')); return GANTT_PERIODS.includes(d) ? d : GANTT_DEFAULT; };

function ganttBlock({ open, files, branch, now }) {
  const box = el('div', {});
  const draw = () => {
    const days = ganttDays();
    const win = dayWindow(days, now);
    const allRows = ganttRows([...open, ...(archivedCache ? archivedCache.values() : [])], win.from, win.to);
    const showAll = !!prefs.get('ganttAll');
    const rows = showAll ? allRows : allRows.slice(0, GANTT_LIMIT);
    const LABEL = 220, W = 960, ROW = 22, TOP = 20;
    const X = (f) => LABEL + f * (W - LABEL - 8);
    const H = TOP + rows.length * ROW + 4;
    const ticks = timeTicks(win.from, win.to, days).map((tk) => {
      const x = X(tk.f);
      return svg('g', {}, svg('line', { x1: x.toFixed(1), y1: TOP - 4, x2: x.toFixed(1), y2: H, class: 'grid' }),
        tk.label ? svg('text', { x: (x + 2).toFixed(1), y: 12, class: 'axis' }, tk.label) : null);
    });
    const bars = rows.map((r, i) => {
      const y = TOP + i * ROW;
      const x0 = X(r.x0), x1 = Math.max(X(r.x1), X(r.x0) + 4);
      const tip = `${r.project} / ${r.title || r.id}（${r.done ? (r.status === 'dropped' ? '取りやめ' : '完了') : STATUS_JA[r.status] || r.status}）\n${new Date(r.start).toLocaleString()} 〜 ${r.done ? new Date(r.end).toLocaleString() : '今'}`;
      return svg('g', { class: 'gantt-row' },
        svg('title', {}, tip),
        svg('rect', { x: 0, y, width: W, height: ROW, class: 'gantt-hit' }),
        svg('text', { x: 4, y: y + 15, class: 'gantt-label' }, truncate(`${r.project} / ${r.title || r.id}`, 30)),
        svg('rect', { x: x0.toFixed(1), y: y + 5, width: (x1 - x0).toFixed(1), height: ROW - 10, rx: 3, class: r.done ? 'seg done gantt-bar' : `seg st-${r.status} gantt-bar` }),
        r.clipped ? svg('text', { x: (x0 + 2).toFixed(1), y: y + 15, class: 'gantt-clip' }, '‹') : null,
        r.hb != null ? svg('circle', { cx: X(r.hb).toFixed(1), cy: y + ROW / 2, r: 3, class: 'gantt-hb' }, svg('title', {}, '最後の印（heartbeat）')) : null);
    });
    const nowX = X(1);
    const chart = rows.length
      ? svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'gantt', role: 'img', 'aria-label': `ガントチャート: ${allRows.length} 件のうち ${rows.length} 件` }, ...ticks, ...bars,
        svg('line', { x1: nowX, y1: TOP - 4, x2: nowX, y2: H, class: 'gantt-now' }))
      : el('p', { class: 'note' }, `${periodLabel(days)}に掛かるタスクはありません`);
    const legend = el('div', { class: 'legend' }, ...OPEN_STATUSES.map((s) => el('span', {}, el('i', { class: `key st-${s}` }), STATUS_JA[s])),
      el('span', {}, el('i', { class: 'key done' }), '完了'), el('span', {}, el('i', { class: 'key hb' }), '最後の印'));
    // 完了は、まだ読んでいないものだけを、押したときに読む（期間を延ばすと、足りない分だけを読む）
    const missing = archivedCandidates(files.archived, win, days).filter((p) => !(archivedCache && archivedCache.has(p)));
    let more = null;
    if (missing.length) {
      more = el('button', { type: 'button', class: 'mini gantt-more' }, `完了したタスクも読む（${missing.length} 件。API を ${missing.length} 回）`);
      more.addEventListener('click', async () => {
        more.disabled = true; more.textContent = '読み込み中…';
        try {
          await readArchived(missing);
          draw();
        } catch (e) { more.disabled = false; more.textContent = `読み込めませんでした（${e.status || e.message}）。もう一度`; }
      });
    }
    // 期間の切り替え（ブラウザに覚える）
    const period = el('span', { class: 'gantt-period', role: 'group', 'aria-label': '期間' }, ...GANTT_PERIODS.map((d) => {
      const b = el('button', { type: 'button', class: 'mini' + (d === days ? ' primary' : ''), 'aria-pressed': d === days ? 'true' : 'false' }, d === 1 ? '今日' : `${d} 日`);
      b.addEventListener('click', () => { if (d !== days) { prefs.set('ganttDays', d); draw(); } });
      return b;
    }));
    let toggle = null;
    if (allRows.length > GANTT_LIMIT) {
      toggle = el('button', { type: 'button', class: 'mini gantt-toggle' }, showAll ? `新しい ${GANTT_LIMIT} 件だけにする` : `すべて表示（残り ${allRows.length - GANTT_LIMIT} 件）`);
      toggle.addEventListener('click', () => { prefs.set('ganttAll', !showAll); draw(); });
    }
    const count = el('span', { class: 'sub' }, allRows.length > GANTT_LIMIT ? `${allRows.length} 件のうち${showAll ? 'すべて' : `新しい ${rows.length} 件`}（進行中・待ちが先）` : `${allRows.length} 件`);
    box.replaceChildren(...[
      el('div', { class: 'gantt-tools' }, el('span', { class: 'sub' }, `期間: ${periodLabel(days)}`), period),
      legend, more ? el('p', {}, more) : null, el('div', { class: 'scroll' }, chart),
      el('p', { class: 'gantt-foot' }, count, toggle ? ' ' : null, toggle)].filter(Boolean));
  };
  draw();
  return box;
}

const periodLabel = (days) => (days === 1 ? '今日' : `直近 ${days} 日`);

// 完了（archive）のうち、ID の日付がウィンドウの始まりより期間ぶん前以降のものを、新しい順に
function archivedCandidates(paths, win, days) {
  const from = new Date(win.from - days * 24 * 3600 * 1000);
  const min = `${from.getFullYear()}${String(from.getMonth() + 1).padStart(2, '0')}${String(from.getDate()).padStart(2, '0')}`;
  return paths.filter((p) => { const m = /\/archive\/(\d{8})-/.exec(p); return m && m[1] >= min; })
    .sort((a, b) => b.split('/').pop().localeCompare(a.split('/').pop())).slice(0, GANTT_ARCHIVE_MAX);
}

const truncate = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

// ---- リボンチャート ----

const RIBBON_DAYS = 14;
const RIBBON_TOP = 7;            // 名前を出す案件の数。ほかは「その他」にまとめる
// 案件の色（dataviz の既定の分類の色。明暗それぞれ検査済み）。色は案件の名前の順で決め、順位では変えない
const RIBBON_SLOTS = 7;

function ribbonChart(files, now) {
  const win = dayWindow(RIBBON_DAYS, now);
  const raw = createdSeries([...files.tasks, ...files.archived], win.days);
  if (!raw.projects.length) return el('p', { class: 'note' }, `直近 ${RIBBON_DAYS} 日の起票はありません`);
  // 上位 RIBBON_TOP 件のほかは「その他」
  const named = raw.projects.slice(0, RIBBON_TOP);
  const values = Object.fromEntries(named.map((p) => [p, raw.values[p]]));
  const rest = raw.projects.slice(RIBBON_TOP);
  if (rest.length) values['その他'] = win.days.map((_, i) => rest.reduce((a, p) => a + raw.values[p][i], 0));
  const series = { projects: [...named, ...(rest.length ? ['その他'] : [])], days: win.days, values };
  const colorOf = new Map([...named].sort().map((p, i) => [p, `cat-${(i % RIBBON_SLOTS) + 1}`]));
  colorOf.set('その他', 'cat-other');
  const lay = ribbonLayout(cumulative(series));
  const W = 960, H = 260, TOP = 8, BOTTOM = 22, LEFT = 4, RIGHT = 120;
  const n = win.days.length;
  const colW = (W - LEFT - RIGHT) / n;
  const barW = Math.min(colW * 0.42, 28);
  const cx = (i) => LEFT + colW * i + colW / 2;
  const Y = (f) => TOP + f * (H - TOP - BOTTOM);
  const parts = [];
  // 帯（隣の期間の同じ案件を結ぶ）。帯を先に、棒を上に描く
  for (let i = 0; i < n - 1; i++) {
    const a = lay.columns[i], b = lay.columns[i + 1];
    for (const sa of a.segs) {
      const sb = b.segs.find((s) => s.project === sa.project);
      if (!sb) continue;
      const x0 = cx(i) + barW / 2, x1 = cx(i + 1) - barW / 2, xm = (x0 + x1) / 2;
      const d = `M${x0.toFixed(1)},${Y(sa.y0).toFixed(1)} C${xm.toFixed(1)},${Y(sa.y0).toFixed(1)} ${xm.toFixed(1)},${Y(sb.y0).toFixed(1)} ${x1.toFixed(1)},${Y(sb.y0).toFixed(1)}`
        + ` L${x1.toFixed(1)},${Y(sb.y1).toFixed(1)} C${xm.toFixed(1)},${Y(sb.y1).toFixed(1)} ${xm.toFixed(1)},${Y(sa.y1).toFixed(1)} ${x0.toFixed(1)},${Y(sa.y1).toFixed(1)} Z`;
      parts.push(svg('path', { d, class: `ribbon ${colorOf.get(sa.project)}` }, svg('title', {}, `${sa.project}: 累計 ${dayLabel(win.days[i])} ${sa.value} 件 → ${dayLabel(win.days[i + 1])} ${sb.value} 件`)));
    }
  }
  lay.columns.forEach((c, i) => {
    for (const s of c.segs) {
      const y0 = Y(s.y0) + 1, y1 = Y(s.y1) - 1;
      parts.push(svg('rect', { x: (cx(i) - barW / 2).toFixed(1), y: y0.toFixed(1), width: barW.toFixed(1), height: Math.max(y1 - y0, 1).toFixed(1), rx: 2, class: `ribbon-bar ${colorOf.get(s.project)}` },
        svg('title', {}, `${dayLabel(win.days[i])} ${s.project}: 累計 ${s.value} 件（${s.rank + 1} 位）`)));
    }
    if (i % 2 === (n - 1) % 2) parts.push(svg('text', { x: cx(i).toFixed(1), y: H - 6, class: 'axis', 'text-anchor': 'middle' }, dayLabel(win.days[i])));
  });
  // 直接のラベル: 最後に値のある期間の右に、案件の名前（色だけに頼らない）
  for (const p of series.projects) {
    let last = -1;
    for (let i = n - 1; i >= 0; i--) if (lay.columns[i].segs.some((s) => s.project === p)) { last = i; break; }
    if (last !== n - 1) continue;
    const s = lay.columns[last].segs.find((x) => x.project === p);
    if (Y(s.y1) - Y(s.y0) < 10) continue;
    parts.push(svg('text', { x: (cx(last) + barW / 2 + 4).toFixed(1), y: ((Y(s.y0) + Y(s.y1)) / 2 + 4).toFixed(1), class: 'ribbon-label' }, truncate(p, 16)));
  }
  const legend = el('div', { class: 'legend' }, ...series.projects.map((p) => el('span', {}, el('i', { class: `key ${colorOf.get(p)}` }), p)));
  return el('div', {}, legend, el('div', { class: 'scroll' }, svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'ribbon-chart', role: 'img', 'aria-label': `直近 ${RIBBON_DAYS} 日の案件ごとの起票: ` + series.projects.map((p) => `${p} ${series.values[p].reduce((a, b) => a + b, 0)} 件`).join('、') }, ...parts)));
}

const dayLabel = (d) => `${Number(d.slice(4, 6))}/${Number(d.slice(6))}`;

// ---- GitHub の芝（GraphQL の contributionsCollection） ----
// 行: 組織（メンバーごとの organizationID で絞った貢献の合計）と、メンバーそれぞれ（すべての貢献）。
// API は 3 回（メンバーの一覧・組織の ID・メンバーの貢献をまとめて）。ビジュアルの節を開いたときだけ読む

let contribCache = null;     // { rows } または { error }
let contribLoading = null;
let contribStale = false;

function contribBlock() {
  const box = el('div', { class: 'contrib' }, el('p', { class: 'note' }, 'ビジュアルの節を開くと読みます'));
  const details = document.querySelector('details[data-fold=visuals]');
  const start = () => {
    if (contribCache) drawContrib(box);
    else box.replaceChildren(el('p', { class: 'note' }, '読み込み中…'));
    if (contribCache && !contribStale) return;
    contribLoading ||= fetchContributions().then((r) => { contribCache = r; }, (e) => { contribCache = { error: e }; }).finally(() => { contribLoading = null; contribStale = false; });
    contribLoading.then(() => drawContrib(box));
  };
  if (details && details.open) start();
  else if (details) details.addEventListener('toggle', function once() { if (details.open) { details.removeEventListener('toggle', once); start(); } });
  return box;
}

async function fetchContributions() {
  const token = ctx.token;
  const members = ((await gh(token, `/orgs/${CONFIG.org}/members?per_page=100`)).body || []).map((m) => m.login).filter((l) => /^[A-Za-z0-9-]{1,39}$/.test(l)).sort();
  const gql = async (query, variables) => {
    const r = (await gh(token, '/graphql', { method: 'POST', body: { query, variables } })).body;
    if (r.errors && r.errors.length) throw Object.assign(new Error(r.errors.map((e) => e.message).join(' / ')), { status: 'graphql' });
    return r.data;
  };
  const orgId = (await gql('query($o:String!){organization(login:$o){id}}', { o: CONFIG.org })).organization.id;
  const cal = 'contributionCalendar{totalContributions weeks{contributionDays{date contributionCount}}}';
  const vars = Object.fromEntries(members.map((m, i) => [`l${i}`, m]));
  const query = `query($oid:ID!${members.map((_, i) => `,$l${i}:String!`).join('')}){${members.map((_, i) => `u${i}:user(login:$l${i}){login all:contributionsCollection{${cal}} org:contributionsCollection(organizationID:$oid){${cal}}}`).join(' ')}}`;
  const data = members.length ? await gql(query, { oid: orgId, ...vars }) : {};
  const users = members.map((_, i) => data[`u${i}`]).filter(Boolean);
  const orgDays = sumDays(users.map((u) => calendarDays(u.org.contributionCalendar.weeks)));
  return {
    rows: [
      { name: CONFIG.org, url: `https://github.com/${CONFIG.org}`, note: `メンバー ${users.length} 人の組織内の貢献の合計`, days: orgDays, total: users.reduce((a, u) => a + u.org.contributionCalendar.totalContributions, 0) },
      ...users.map((u) => ({ name: u.login, url: `https://github.com/${u.login}`, note: 'すべての貢献', days: calendarDays(u.all.contributionCalendar.weeks), total: u.all.contributionCalendar.totalContributions })),
    ],
  };
}

function drawContrib(box) {
  if (!contribCache) return;
  if (contribCache.error) {
    const e = contribCache.error;
    box.replaceChildren(el('p', { class: 'status error' }, `読み込めませんでした（${[e.status, e.message || String(e)].filter(Boolean).join(': ')}）。トークンに組織の Members: Read-only があるか確認してください。fine-grained のトークンでは、ほかの人の非公開の貢献は数えられないことがあります`));
    return;
  }
  const C = 11, G = 2, LEFT = 0, TOP = 14;
  const rows = contribCache.rows.map((r) => {
    const cells = gridCells(r.days);
    const cols = cells.length ? cells[cells.length - 1].col + 1 : 0;
    const W = LEFT + cols * (C + G), H = TOP + 7 * (C + G);
    const months = [];
    let last = '';
    for (const c of cells) {
      const m = c.date.slice(5, 7);
      if (c.row === 0 && m !== last && c.col < cols - 2) { months.push(svg('text', { x: LEFT + c.col * (C + G), y: 10, class: 'axis' }, `${Number(m)}月`)); last = m; }
    }
    const rects = cells.map((c) => svg('rect', { x: LEFT + c.col * (C + G), y: TOP + c.row * (C + G), width: C, height: C, rx: 2, class: `cg cg-${c.level}` }, svg('title', {}, `${c.date}: ${c.count} 件`)));
    return el('div', { class: 'contrib-row' },
      el('div', { class: 'contrib-head' }, link(r.url, r.name, 'contrib-name'), el('span', { class: 'sub' }, ` ${r.total} 件（${r.note}）`)),
      el('div', { class: 'scroll' }, svg('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: 'contrib-svg', role: 'img', 'aria-label': `${r.name}: 直近 1 年に ${r.total} 件` }, ...months, ...rects)));
  });
  const legend = el('div', { class: 'legend' }, '少ない', ...[0, 1, 2, 3, 4].map((l) => el('i', { class: `key cg-${l}` })), '多い（濃さは行ごとの四分位）');
  box.replaceChildren(legend, ...rows);
}

// 案件ごとのカード: 進行中・待ちの数を大きく、完了・高以上・最終更新、状態の細い帯
function projectCards(rows, projLink, now) {
  const shown = rows.filter((r) => r.total > 0);
  if (!shown.length) return el('p', { class: 'note' }, 'タスクがありません');
  return el('div', { class: 'pcards' }, ...shown.map((r) => {
    const W = 100;
    let x = 0;
    const segs = [];
    for (const s of [...OPEN_STATUSES, 'done']) {
      const n = s === 'done' ? r.done : r.counts[s];
      if (!n) continue;
      const w = (n / r.total) * W;
      segs.push(svg('rect', { x: x.toFixed(2), y: 0, width: w.toFixed(2), height: 6, class: s === 'done' ? 'seg done' : `seg st-${s}` }, svg('title', {}, `${s === 'done' ? '完了' : STATUS_JA[s]} ${n} 件`)));
      x += w;
    }
    return el('div', { class: 'pcard' + (r.counts.blocked ? ' alert' : '') },
      el('div', { class: 'pcard-head' }, projLink(r.project, 'pcard-name'), r.high ? el('span', { class: 'badge pr-high-badge' }, `高以上 ${r.high}`) : null),
      el('div', { class: 'pcard-num' }, String(r.open), el('span', { class: 'sub' }, ' 件 進行中・待ち')),
      svg('svg', { viewBox: `0 0 ${W} 6`, preserveAspectRatio: 'none', class: 'pcard-bar', role: 'img', 'aria-label': `${r.project}: ` + [...OPEN_STATUSES.filter((s) => r.counts[s]).map((s) => `${STATUS_JA[s]} ${r.counts[s]}`), r.done ? `完了 ${r.done}` : ''].filter(Boolean).join('、') }, ...segs),
      el('div', { class: 'sub' }, `完了 ${r.done} 件`, r.latest ? ` ・ 更新 ${ageText(r.latest, now)}` : ''));
  }));
}

// マトリックス: 行 = 案件、列 = 状態と優先度。セルの濃さ = 件数
function taskMatrix(open, rows, projLink) {
  const ids = rows.filter((r) => r.open > 0).map((r) => r.project);
  if (!ids.length) return el('p', { class: 'note' }, '進行中・待ちのタスクはありません');
  const byStatus = matrix(open, ids, OPEN_STATUSES, (t) => [t.project, t.status]);
  const byPriority = matrix(open, ids, PRIORITIES, (t) => [t.project, PRIORITIES.includes(t.priority) ? t.priority : 'normal']);
  const cell = (v, max, cls) => {
    const td = el('td', { class: `mx-cell ${cls}` + (v ? '' : ' zero') }, v ? String(v) : '·');
    td.style.setProperty('--a', String(shade(v, max)));
    return td;
  };
  const cols = [...byStatus.cols.map((c) => ({ label: STATUS_JA[c], cls: `mx-st st-${c}` })), ...byPriority.cols.map((c) => ({ label: PRIORITY_JA[c], cls: `mx-pr pr-${c}` }))];
  return el('div', { class: 'scroll' }, el('table', { class: 'matrix' },
    el('thead', {},
      el('tr', {}, el('th', { rowspan: '2' }, '案件'), el('th', { colspan: String(OPEN_STATUSES.length), class: 'mx-group' }, '状態'), el('th', { colspan: String(PRIORITIES.length), class: 'mx-group' }, '優先度'), el('th', { rowspan: '2' }, '計')),
      el('tr', {}, ...cols.map((c) => el('th', { class: c.cls }, c.label)))),
    el('tbody', {}, ...ids.map((id, i) => el('tr', {},
      el('th', { scope: 'row' }, projLink(id)),
      ...byStatus.cells[i].map((v) => cell(v, byStatus.max, 'mx-st')),
      ...byPriority.cells[i].map((v, j) => cell(v, byPriority.max, `mx-pr pr-${PRIORITIES[j]}`)),
      el('td', { class: 'mx-total' }, String(byStatus.rowTotal[i]))))),
    el('tfoot', {}, el('tr', {}, el('th', {}, '計'),
      ...byStatus.colTotal.map((v) => el('td', { class: 'mx-total' }, String(v))),
      ...byPriority.colTotal.map((v) => el('td', { class: 'mx-total' }, String(v))),
      el('td', { class: 'mx-total' }, String(byStatus.total))))));
}

// ツリーマップ: 案件の大きさ = タスクの数（進行中・待ち + 完了）。中を状態と完了で分ける
function treemap(rows) {
  // 画面の幅に合わせて描く（縮めて表示すると、スマートフォンで文字が読めないほど小さくなるため）
  const W = Math.round(Math.min(960, Math.max(300, (document.documentElement.clientWidth || 960) - 32)));
  const H = W < 600 ? Math.round(W * 0.9) : 360, HEAD = 18;
  const outer = squarify(rows.map((r) => ({ key: r.project, value: r.total })), 0, 0, W, H);
  if (!outer.length) return el('p', { class: 'note' }, 'タスクがありません');
  const byId = new Map(rows.map((r) => [r.project, r]));
  const g = [];
  for (const o of outer) {
    const r = byId.get(o.key);
    const pad = 2;
    const showHead = o.h > HEAD * 2 && o.w > 48;
    const ix = o.x + pad, iy = o.y + pad + (showHead ? HEAD : 0), iw = Math.max(o.w - pad * 2, 0), ih = Math.max(o.h - pad * 2 - (showHead ? HEAD : 0), 0);
    const inner = squarify([...OPEN_STATUSES.map((s) => ({ key: s, value: r.counts[s] })), { key: 'done', value: r.done }], ix, iy, iw, ih);
    const tip = `${r.project}: 全 ${r.total} 件（` + [...OPEN_STATUSES.filter((s) => r.counts[s]).map((s) => `${STATUS_JA[s]} ${r.counts[s]}`), r.done ? `完了 ${r.done}` : ''].filter(Boolean).join('・') + '）';
    g.push(svg('g', { class: 'tm-node' },
      svg('title', {}, tip),
      svg('rect', { x: o.x.toFixed(1), y: o.y.toFixed(1), width: o.w.toFixed(1), height: o.h.toFixed(1), class: 'tm-outer' }),
      ...inner.map((i) => svg('rect', { x: (i.x + 0.5).toFixed(1), y: (i.y + 0.5).toFixed(1), width: Math.max(i.w - 1, 0).toFixed(1), height: Math.max(i.h - 1, 0).toFixed(1), class: i.key === 'done' ? 'tm-cell seg done' : `tm-cell seg st-${i.key}` })),
      showHead ? svg('text', { x: (o.x + 6).toFixed(1), y: (o.y + 14).toFixed(1), class: 'tm-label' }, `${r.project}（${r.total}）`) : null));
  }
  const legend = el('div', { class: 'legend' }, ...OPEN_STATUSES.map((s) => el('span', {}, el('i', { class: `key st-${s}` }), STATUS_JA[s])), el('span', {}, el('i', { class: 'key done' }), '完了'));
  return el('div', {}, legend, svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'treemap', role: 'img', 'aria-label': `案件ごとのタスクの数: ${rows.filter((r) => r.total).map((r) => `${r.project} ${r.total}`).join('、')}` }, ...g));
}

// ---- 未マージの PR / MR ----
// 案件の「リポジトリ」の表・進行中のタスクに書かれた PR・作成者での検索から GitHub のリポジトリを決め、リポジトリごとに API を 1 回読む。
// GitLab の MR と、トークンで読めないリポジトリは、PC の見回りが集めた state/prs/<ID>.json で補う（まとめ方は prs.js）。
// 節を開いたときだけ読み、読み込みのたびに読み直す。マージは「状態・マージ」の画面で

let openPrsCache = null;     // { lists: [{ full, projects, prs: [...] | null（読めない）, status, canPush, login }], searchFailed: [login…] }
let openPrsLoading = null;
let openPrsStale = false;

const taskPrUrls = (t, projects) => findPullRequests(t.refsText, (projects.get(t.project) || {}).repos || []).map((x) => x.url);

function renderOpenPrs({ tasks, projects }) {
  const box = $('openPrs');
  const details = document.querySelector('details[data-fold=prs]');
  const start = () => {
    if (openPrsCache) drawOpenPrs(box, tasks, projects);
    else box.replaceChildren(el('p', { class: 'note' }, '読み込み中…'));
    if (openPrsCache && !openPrsStale) return;
    openPrsLoading ||= fetchOpenPrs(tasks, projects).then((r) => { openPrsCache = r; openPrsStale = false; }).finally(() => { openPrsLoading = null; });
    openPrsLoading.then(() => { if (box.isConnected) drawOpenPrs(box, tasks, projects); }, (e) => box.replaceChildren(el('p', { class: 'status error' }, `読み込めませんでした（${e.message || e}）`)));
  };
  if (details && details.open) start();
  else {
    box.replaceChildren(el('p', { class: 'note' }, '節を開くと読みます'));
    if (details) details.addEventListener('toggle', function once() { if (details.open) { details.removeEventListener('toggle', once); start(); } });
  }
}

async function fetchOpenPrs(tasks, projects) {
  const accounts = [{ token: ctx.token, login: ctx.login }, ...altAccounts()];
  const searchFailed = [];
  // 作成者での検索: 表に無いリポジトリの PR も見つける
  const found = (await Promise.all(accounts.map(async (a) => {
    try {
      const q = encodeURIComponent(`is:pr is:open archived:false author:${a.login}`);
      return ((await gh(a.token, `/search/issues?q=${q}&per_page=100`)).body.items || []).map((x) => x.html_url);
    } catch { searchFailed.push(a.login); return []; }
  }))).flat();
  const repos = addReposFromUrls(githubRepos([...projects.values()]), [...found, ...tasks.flatMap((t) => taskPrUrls(t, projects))]);
  const lists = await mapLimit(repos, 4, async (r) => {
    // 1 つのリポジトリで失敗しても、ほかは出す
    try {
      const res = await ghAny(`/repos/${r.owner}/${encodeURIComponent(r.repo)}/pulls?state=open&per_page=100&sort=updated&direction=desc`);
      // 開いている PR があるリポジトリだけ、アカウントの書き込みの権限も読む（無ければ、ここからはマージできない）
      const acc = res.body && res.body.length ? await repoAccess(r.owner, r.repo) : {};
      return { ...r, prs: res.body, status: res.status, canPush: acc.canPush, login: acc.login };
    } catch (e) { return { ...r, prs: null, status: e.status || '通信の失敗' }; }
  });
  return { lists, searchFailed };
}

function gitlabRepos(projects) {
  const map = new Map();
  for (const p of projects.values()) for (const r of p.repos || []) {
    if (String(r.host).toLowerCase() !== 'gitlab.com' || !r.repo) continue;
    if (!map.has(r.repo)) map.set(r.repo, { full: r.repo, projects: [] });
    if (!map.get(r.repo).projects.includes(p.id)) map.get(r.repo).projects.push(p.id);
  }
  return [...map.values()];
}

function drawOpenPrs(box, tasks, projects) {
  const prsOf = (t) => taskPrUrls(t, projects);
  const { rows, unread } = openPrRows({
    lists: openPrsCache.lists, pcs: (view && view.pcPrs) || [], gitlabRepos: gitlabRepos(projects),
    taskUrls: tasks.filter((t) => t.status === 'review').flatMap(prsOf).filter((u) => !['merged', 'closed'].includes(prStateOf(u))),
  });
  const blocked = rows.filter((r) => r.canPush === false);
  const all = authorPrsUrl(ctx.login);
  const head = el('p', { class: 'sub' }, `開いている PR / MR が ${rows.length} 件（再読み込みはヘッダーの「再読み込み」）。別の端末・アカウントでまとめて開く: `, link(all, `${ctx.login} の PR の一覧`), ' ', qrButton(all, `${ctx.login} の開いている PR の一覧`, true));
  const pushNote = blocked.length ? el('p', { class: 'sub warn-text' }, `書き込めないリポジトリの PR が ${blocked.length} 件あります（アカウントの権限）。「トークン」の「別アカウントのトークン」に、書き込めるアカウントのトークンを足すと、ここからマージできます。足さないときは「QR」をスマートフォンで読み取って GitHub で開いてください`) : null;
  const table = rows.length ? el('div', { class: 'scroll' }, el('table', { class: 'open-prs' },
    el('thead', {}, el('tr', {}, ...['リポジトリ', 'PR / MR', '作成', 'ブランチ', '更新', 'タスク', '操作'].map((h) => el('th', {}, h)))),
    el('tbody', {}, ...rows.map((r) => {
      const t = taskForPr(tasks, r.url, prsOf);
      const x = { url: r.url, label: r.label };
      const github = r.host === 'github.com';
      const btn = github ? el('button', { type: 'button', class: 'mini', 'aria-label': `${x.label} の状態を見る` }, '状態・マージ') : null;
      if (btn) btn.addEventListener('click', () => openMerge(t, x));
      const from = r.source === 'pc' ? `${r.agentId || 'PC'} の記録（${ageText(r.checkedAt) || '時刻不明'}）` : r.source === 'task' ? 'タスクの記載（状態は未確認）' : '';
      return el('tr', {},
        el('td', {}, link(`https://${r.host}/${r.full}`, r.full), el('div', { class: 'sub' }, r.projects.length ? r.projects.join('・') : '案件の表に無い')),
        el('td', { class: 'pr-title-cell' }, el('div', { class: 'clamp', title: r.title }, link(r.url, `${github ? '#' : '!'}${r.number} ${r.title}`)), r.draft ? el('span', { class: 'badge st-draft' }, '下書き') : null, from ? el('div', { class: 'sub' }, from) : null),
        el('td', {}, r.author ? link(/^[A-Za-z0-9._-]+$/.test(r.author) ? `https://${r.host}/${r.author}` : '', r.author) : ''),
        el('td', { class: 'sub' }, r.base || r.head ? `${r.base || '?'} ← ${r.head || '?'}` : ''),
        el('td', {}, ageText(r.updatedAt)),
        el('td', {}, t ? link(blobUrl(view.branch, t.path), t.id) : el('span', { class: 'sub' }, '—')),
        el('td', {}, el('span', { class: 'pr-actions' }, btn, prPageButtons(x, true)),
          r.canPush === false ? el('div', { class: 'sub warn-text' }, `${r.login} は書き込めない`) : null,
          r.canPush && r.login !== ctx.login ? el('div', { class: 'sub' }, `${r.login} でマージ`) : null));
    })))) : el('p', { class: 'note' }, '開いている PR / MR はありません');
  const note = unread.length ? el('p', { class: 'sub warn-text' }, `読めないリポジトリ（ここに PR / MR があっても出ません）: ${unread.map((r) => `${r.full}${r.status ? `（${r.status}）` : ''}`).join('、')}。GitLab と、トークンの対象外のリポジトリは、PC の見回りの記録（state/prs/）が届くと出ます`) : null;
  const searchNote = openPrsCache.searchFailed.length ? el('p', { class: 'sub warn-text' }, `作成者での検索に失敗しました（${openPrsCache.searchFailed.join('、')}）。案件の表・タスクに無いリポジトリの PR は、出ていないことがあります`) : null;
  const more = rows.length ? foldExtra('prs', [...table.querySelectorAll('tbody tr')], PR_LIMIT) : null;
  box.replaceChildren(...[head, pushNote, table, more, note, searchNote].filter(Boolean));
}

function editButton(t) {
  const unanswered = t.questions.filter((q) => !q.answer).length;
  const b = el('button', { type: 'button', class: 'mini' + (unanswered ? ' primary' : '') }, unanswered ? `回答する（${unanswered}）` : '編集');
  b.addEventListener('click', () => openEditor(t));
  return b;
}

// ---- 流れ（段の帯）とマージの流れ ----

// タスクの段の帯（起票 → 実装 → レビュー → マージ → 完了）。今いる段を強く、済んだ段を薄く塗る
function stageBar(t, hasPr) {
  const ph = taskPhase(t, runningTaskIds((view && view.pcs) || []));
  const st = taskStage(t, ph, hasPr);
  return el('ol', { class: 'flowbar mini-flow', 'aria-label': `段: ${TASK_STAGES[st.index]}${st.tag ? `（${st.tag}）` : ''}` },
    ...TASK_STAGES.map((name, i) => el('li', {
      class: i < st.index ? 'done' : i === st.index ? 'current' + (st.tag ? ' tagged' : '') : 'todo',
      title: `${name}: ${stageHint(i)}${i === st.index && st.tag ? `（いまは${st.tag}）` : ''}`,
    }, name)));
}

// このタブで進めたマージの流れ（PR の URL → { reviewed, approved, merged, label, mergedAt, taskId, logged, after }）。タブを閉じると消える。
// after = マージのあとの案内（「次へ」の段）を、まだ見せている
const FLOW_KEY = 'loop-control-dashboard.mergeflow';
function flowProgress() { try { return JSON.parse(sessionStorage.getItem(FLOW_KEY) || '{}') || {}; } catch { return {}; } }
function setFlowProgress(url, patch) {
  const all = flowProgress();
  all[url] = { ...(all[url] || {}), ...patch };
  try { sessionStorage.setItem(FLOW_KEY, JSON.stringify(all)); } catch { }
}
let flowSelected = '';                // 利用者が選んだ PR（無ければ順番待ちの先頭）
const flowVerdicts = new Map();       // PR の URL → readPullVerdict の結果（承認の段で読んだもの。読み込みのたびに消す）

// PR の状態・検査・アカウントの書き込みの権限を読み、マージしてよいかを判定する（マージの流れの「承認」の段。openMerge と同じ読み方）
async function readPullVerdict(x) {
  const pr = parsePrUrl(x.url);
  const api = `/repos/${pr.owner}/${pr.repo}`;
  const { token, login, canPush } = await repoAccess(pr.owner, pr.repo);
  const info = (await gh(token, `${api}/pulls/${pr.number}`)).body;
  let checks = null;
  if (!info.merged && info.head && info.head.sha) {
    const sha = info.head.sha;
    const [runs, status] = await Promise.all([
      gh(token, `${api}/commits/${sha}/check-runs?per_page=100`, { allow404: true }).then((r) => (r.body ? r.body.check_runs : null)),
      gh(token, `${api}/commits/${sha}/status`, { allow404: true }).then((r) => r.body),
    ]);
    checks = runs || status ? summarizeChecks(runs, status) : null;
  }
  return { info, checks, canPush, verdict: mergeVerdict(info, checks, { canPush, login, repo: `${pr.owner}/${pr.repo}` }) };
}

// マージの流れ: マージ待ち（review）のタスクの PR を、案件を横断して優先度の順に並べ、1 件ずつ レビュー → 承認 → マージ → 次へ と進める。
// マージは openMerge（方法を選んで確認する画面）で行う。マージすると「次へ」の段で、利用者が次にすることと Claude が自動ですることを見せ、
// 利用者がボタンを押してから次の PR に進む（20261224-dashboard-after-merge-guide）
const flowPrsOf = (projects) => (t) => findPullRequests(t.refsText, (projects.get(t.project) || {}).repos || []).filter((x) => parsePrUrl(x.url));
function flowQueue({ tasks, projects }) {
  const states = new Map([...prStateCache].filter(([, v]) => typeof v === 'string'));
  const keep = new Set(Object.values(flowProgress()).filter((p) => p.merged && p.taskId).map((p) => p.taskId));
  return mergeQueue(tasks, flowPrsOf(projects), states, keep);
}
const clearAfterMerge = () => { for (const [u, p] of Object.entries(flowProgress())) if (p.after) setFlowProgress(u, { after: false }); };
// 案内の 2 行（マージの画面と「次へ」の段で同じものを出す）
function afterMergeLines(p, queue) {
  const siblings = p.taskId ? queue.filter((q) => q.task.id === p.taskId).map((q) => q.label) : [];
  const g = afterMergeGuide({ logged: p.logged, siblings, rest: queue.length });
  return { g, siblings, node: el('dl', { class: 'after-merge' }, el('dt', {}, 'あなたの操作'), el('dd', {}, el('strong', {}, g.yours)), el('dt', {}, 'Claude が自動で行うこと'), el('dd', {}, g.claude)) };
}
// マージしたあとのタスクの一覧（このタブでマージしたものと、GitHub の画面などでマージされて Claude の確認を待つもの）
function mergedTaskList({ tasks, branch }) {
  const running = runningTaskIds(view ? view.pcs : []);
  const rows = new Map();
  for (const t of tasks) if (taskPhase(t, running) === 'merged') rows.set(t.id, { t, labels: [] });
  for (const p of Object.values(flowProgress())) {
    if (!p.merged) continue;
    const key = p.taskId || p.label;
    if (!rows.has(key)) rows.set(key, { t: tasks.find((t) => t.id === p.taskId), id: p.taskId, labels: [] });
    rows.get(key).labels.push(p.label);
  }
  if (!rows.size) return null;
  const items = [...rows.values()].map(({ t, id, labels }) => {
    // 一覧（tasks/）に無いものは、完了して archive/ に移ったもの
    const s = t ? afterMergeStatus(taskPhase(t, running)) : id ? afterMergeStatus('done') : { label: 'マージ済み', note: '関係するタスクはありません', action: false };
    return el('li', { class: s.action ? 'action' : '' }, el('strong', {}, s.label), ' ', t ? link(blobUrl(branch, t.path), t.title || t.id) : id || '',
      labels.length ? el('span', { class: 'sub' }, `（${labels.join('、')}）`) : null, el('span', { class: 'sub' }, ` ${s.note}`));
  });
  // 利用者の対応が要るものは、後ろでも出す
  const more = foldExtra('merged', items, LIST_LIMIT, (i) => items[i].classList.contains('action'));
  return el('div', {}, el('h3', {}, 'マージしたあとのタスク'), el('ul', { class: 'merged-tasks' }, ...items), more);
}
function renderMergeFlow({ tasks, projects, branch }) {
  const box = $('mergeFlow');
  if (!box || !tasks || !ctx) return;
  const queue = flowQueue({ tasks, projects });
  const prog = flowProgress();
  const mergedList = mergedTaskList({ tasks, branch });
  const after = Object.values(prog).filter((p) => p.merged && p.after).sort((a, b) => String(b.mergedAt || '').localeCompare(String(a.mergedAt || '')))[0];
  if (after) {
    const { g, siblings, node } = afterMergeLines(after, queue);
    const go = el('button', { type: 'button', class: 'primary' }, g.finished ? '案内を閉じる' : siblings.length ? '同じタスクの次の PR へ' : '次の PR へ');
    go.addEventListener('click', () => {
      const next = queue.find((q) => q.task.id === after.taskId) || queue[0];
      clearAfterMerge();
      flowSelected = next ? next.url : '';
      if (view) renderMergeFlow(view);
    });
    const t = tasks.find((x) => x.id === after.taskId);
    // 自動起動を待たずに続きを頼む（既存の「このタスクを実行」と同じ依頼）。同じタスクの PR が残っている間は出さない
    const kick = t && t.claimedBy && ctx.canWrite && !siblings.length && after.logged === 'ok' ? el('button', { type: 'button' }, 'Claude に続きをすぐ頼む') : null;
    if (kick) kick.addEventListener('click', () => requestKick(t.claimedBy, t.id));
    box.replaceChildren(...[
      el('ol', { class: 'flowbar big-flow', 'aria-label': `マージの流れ: ${MERGE_STEPS[3]}` }, ...MERGE_STEPS.map((name, i) => el('li', { class: i < 3 ? 'done' : 'current' }, `${i + 1}. ${name}`))),
      el('div', { class: 'flow-body', role: 'status' }, el('p', {}, el('strong', {}, `${after.label} をマージしました`)), node, el('div', { class: 'ops' }, go, kick)),
      mergedList].filter(Boolean));
    return;
  }
  if (!queue.length) {
    box.replaceChildren(...[el('p', { class: 'note' }, 'マージ待ちの PR はありません。マージ待ち（review）のタスクの成果物・現在地に書かれた GitHub の PR を、案件を横断して優先度の順に 1 件ずつ並べます'), mergedList].filter(Boolean));
    return;
  }
  const cur = currentItem(queue, flowSelected);
  const p = prog[cur.url] || {};
  const step = mergeStep(p);
  const rerender = () => { if (view) renderMergeFlow(view); };
  const steps = el('ol', { class: 'flowbar big-flow', 'aria-label': `マージの流れ: ${MERGE_STEPS[step]}` },
    ...MERGE_STEPS.map((name, i) => el('li', { class: i < step ? 'done' : i === step ? 'current' : 'todo' }, `${i + 1}. ${name}`)));
  const t = cur.task;
  const head = el('div', { class: 'flow-head' },
    el('div', {}, el('strong', {}, link(cur.url, cur.label)), ' ', el('span', { class: 'sub' }, `（${queue.indexOf(cur) + 1} / ${queue.length} 件目）`)),
    el('div', { class: 'sub clamp', title: t.title || t.id }, el('span', { class: 'pr-' + t.priority }, PRIORITY_JA[t.priority] || t.priority), '・', t.project, '・', link(blobUrl(branch, t.path), t.title || t.id)));
  const body = el('div', { class: 'flow-body' });
  const skip = el('button', { type: 'button', class: 'mini' }, 'スキップ');
  skip.disabled = queue.length < 2;
  skip.addEventListener('click', () => { const i = queue.indexOf(cur); flowSelected = queue[(i + 1) % queue.length].url; rerender(); });
  if (step === 0) {
    const diff = el('a', { href: `${cur.url}/files`, class: 'btn-link' }, '差分を GitHub で開く');
    const ok = el('button', { type: 'button', class: 'primary' }, '確認済み（承認へ）');
    ok.addEventListener('click', () => { setFlowProgress(cur.url, { reviewed: true, label: cur.label }); rerender(); });
    body.append(el('p', {}, 'PR の変更（差分）を確認します。確認したら「確認済み」を押します'), el('div', { class: 'ops' }, diff, ok, skip));
  } else if (step === 1) {
    const v = flowVerdicts.get(cur.url);
    const read = el('button', { type: 'button' }, v ? '再読み込み' : '検査とマージできるかを読む');
    read.addEventListener('click', async () => {
      if (busy) return;
      read.disabled = true; read.textContent = '読み込み中…';
      try { flowVerdicts.set(cur.url, await readPullVerdict(cur)); }
      catch (e) { flowVerdicts.set(cur.url, { error: e.status ? `読めません（${e.status}）。トークンの対象リポジトリと Pull requests の権限を確認してください` : (e.message || String(e)) }); }
      rerender();
    });
    const back = el('button', { type: 'button', class: 'mini' }, 'レビューに戻る');
    back.addEventListener('click', () => { setFlowProgress(cur.url, { reviewed: false }); rerender(); });
    body.append(el('p', {}, '検査の結果・マージできるか・書き込みの権限を読みます。問題が無ければ「承認する」でマージの段に進みます'));
    if (v && v.error) body.append(el('p', { class: 'status error' }, v.error));
    else if (v) {
      if (v.info && v.info.merged) { prStateCache.set(cur.url, 'merged'); setFlowProgress(cur.url, { merged: true, label: cur.label, mergedAt: new Date().toISOString(), taskId: t.id, logged: 'unlogged', after: true }); queueMicrotask(rerender); }
      const CHECK_JA = { success: '成功', failure: '失敗あり', pending: '終わっていない', none: '検査なし（または読めない）' };
      body.append(el('p', { class: 'sub' }, `検査: ${v.checks ? CHECK_JA[v.checks.state] : CHECK_JA.none}・マージできるか: ${v.info.mergeable === true ? 'できる' : v.info.mergeable === false ? 'できない' : '計算中'}（${v.info.mergeable_state || '?'}）`),
        el('p', { class: 'status' + (v.verdict.ok ? ' ok' : ' error') }, v.verdict.ok ? 'マージできます' : v.verdict.reasons.join(' / ')));
    }
    const approve = el('button', { type: 'button', class: 'primary' }, '承認する（マージへ）');
    approve.disabled = !(v && v.verdict && v.verdict.ok);
    approve.addEventListener('click', () => { setFlowProgress(cur.url, { approved: true }); rerender(); });
    body.append(el('div', { class: 'ops' }, read, approve, back, skip));
  } else {
    const go = el('button', { type: 'button', class: 'primary' }, 'マージする（方法を選んで確認する）');
    go.addEventListener('click', () => openMerge(t, cur));
    const back = el('button', { type: 'button', class: 'mini' }, '承認に戻る');
    back.addEventListener('click', () => { setFlowProgress(cur.url, { approved: false }); rerender(); });
    body.append(el('p', {}, 'マージの画面で方法を選んで「マージする」を押します。マージすると、ここに次の手順が出ます（タスクのログにも残します）'),
      el('div', { class: 'ops' }, go, back, skip));
  }
  const queued = queue.map((q, i) => {
    const qp = prog[q.url] || {};
    const b = el('button', { type: 'button', class: 'mini' + (q === cur ? ' primary' : '') }, `${i + 1}. ${q.label}`);
    b.addEventListener('click', () => { flowSelected = q.url; rerender(); });
    return el('li', {}, b, ' ', el('span', { class: 'sub' }, `${MERGE_STEPS[mergeStep(qp)]}・${q.task.project}・${PRIORITY_JA[q.task.priority] || q.task.priority}`));
  });
  const more = foldExtra('queue', queued, LIST_LIMIT, (i) => queue[i] === cur);   // いま進めている PR は出したままにする
  const list = el('ol', { class: 'flow-queue' }, ...queued);
  box.replaceChildren(...[steps, head, body, el('h3', {}, '順番待ち（優先度 → 順 → 古い順）'), list, more, mergedList].filter(Boolean));
}

// 利用者の番の待ち時間（長い順に 10 件）。7 日以上は警告の色
function waitChart(rows, branch) {
  if (!rows.length) return el('p', { class: 'note' }, '判断待ち・マージ待ちのタスクはありません');
  const top = rows.slice(0, 10);
  const max = Math.max(...top.map((r) => r.days), 1);
  return el('div', { class: 'wait-bars' }, ...top.map((r) => el('div', { class: 'wait-row' + (r.days >= 7 ? ' long' : '') },
    el('span', { class: 'wait-name' }, link(blobUrl(branch, r.task.path), r.task.title || r.task.id)),
    el('span', { class: 'wait-bar' }, el('i', { class: `w${Math.min(10, Math.max(1, Math.round((r.days / max) * 10)))}` })),
    el('span', { class: 'wait-days' }, `${r.days < 1 ? '1 日未満' : `${Math.floor(r.days)} 日`}・${r.task.status === 'review' ? 'マージ待ち' : '判断待ち'}`))));
}

// ---- PR のマージ（GitHub の PR だけ） ----

// タスクの詳細: 現在地・次の一手の全文と、PR / MR のすべて（状態つき。マージ済みも）。表の行を短くした分をここで見る
function openTaskDetail(t, prs, p, branch) {
  const dlg = $('dialog');
  const stateJa = { open: '未マージ', merged: 'マージ済み', closed: '閉じた' };
  const close = el('button', { type: 'button' }, '閉じる');
  close.addEventListener('click', () => dlg.close());
  dlg.replaceChildren(
    el('div', { class: 'dlg-head' }, el('h2', {}, t.title || t.id), closeX(dlg)),
    el('div', { class: 'dlg-body' },
      el('p', { class: 'sub' }, link(blobUrl(branch, t.path), t.path), ` ・ ${PRIORITY_JA[t.priority] || t.priority || ''} ・ ${t.stage || ''}`),
      el('h3', {}, '現在地'), el('p', { class: 'pre' }, t.progress || '—'),
      el('h3', {}, '次の一手'), el('p', { class: 'pre' }, t.next || '—'),
      el('h3', {}, `PR / MR（${prs.length}）`),
      prs.length ? el('ul', { class: 'prs' }, ...prs.map((x) => el('li', {}, link(x.url, x.label), ' ',
        el('span', { class: 'sub' }, stateJa[prStateOf(x.url)] || (parsePrUrl(x.url) ? '状態を読んでいない' : '')),
        parsePrUrl(x.url) && !['merged', 'closed'].includes(prStateOf(x.url)) ? mergeButton(t, x) : null))) : el('p', { class: 'sub' }, 'なし')),
    el('div', { class: 'dlg-actions' }, close));
  if (!dlg.open) dlg.showModal();
}

function mergeButton(t, x) {
  const b = el('button', { type: 'button', class: 'mini', title: `${x.label} の状態を見て、マージする`, 'aria-label': `${x.label} の状態を見る` }, '状態・マージ');
  b.addEventListener('click', () => openMerge(t, x));
  return el('span', { class: 'pr-actions' }, b, prPageButtons(x, true));
}

// PR のページを GitHub で開くボタンと、URL をコピーボタン（このページのトークンのアカウントでマージできないとき、
// 別の端末・別のアカウントで開くため）。compact は表の中の小さな形
function prPageButtons(x, compact = false) {
  const open = el('a', { href: x.url, class: 'btn-link' + (compact ? ' mini' : ''), title: `${x.label} を GitHub で開く（新しいタブ）` }, compact ? '開く' : 'GitHub で開く');
  const copy = el('button', { type: 'button', class: compact ? 'mini' : '', title: `${x.label} の URL をコピー（別の端末で開くため）` }, compact ? 'URL' : 'URL をコピー');
  copy.addEventListener('click', async () => {
    const label = copy.textContent;
    let ok = false;
    try { await navigator.clipboard.writeText(x.url); ok = true; } catch { }
    if (!ok) {
      // クリップボードが使えない環境（http・権限なし）では、URL を選んだ状態で見せる
      window.prompt('URL をコピーしてください', x.url);
      return;
    }
    copy.textContent = 'コピーしました';
    setTimeout(() => { copy.textContent = label; }, 1500);
  });
  return el('span', { class: 'pr-page' }, open, copy, qrButton(x.url, x.label, compact));
}

// スマートフォンなど別の端末で開くための QR コード。ほかのダイアログ（マージの画面）の上にも出せるよう、専用の dialog に出す
function qrButton(url, label, compact = false) {
  const b = el('button', { type: 'button', class: compact ? 'mini' : '', title: `${label} の QR コードを表示（スマートフォンで開くため）`, 'aria-label': `${label} の QR コードを表示` }, compact ? 'QR' : 'QR コード');
  b.addEventListener('click', () => {
    const dlg = $('qrDialog');
    let code;
    try {
      const { d, size } = qrPath(qrMatrix(url));
      code = svg('svg', { viewBox: `0 0 ${size} ${size}`, class: 'qr', role: 'img', 'aria-label': `${label} の QR コード` }, svg('rect', { width: size, height: size, class: 'qr-bg' }), svg('path', { d, class: 'qr-fg' }));
    } catch (e) { code = el('p', { class: 'status error' }, e.message); }
    dlg.replaceChildren(el('div', { class: 'dlg-head' }, el('h2', {}, label), closeX(dlg)), code,
      el('p', { class: 'sub' }, link(url, url)));
    if (!dlg.open) dlg.showModal();
  });
  return b;
}

// PR の状態・検査を読み、確認のあとマージする。マージしたら、タスクのログに 1 行（1 コミット）
async function openMerge(t, x) {
  if (!ctx || busy) return;
  const pr = parsePrUrl(x.url);
  if (!pr) return;
  const dlg = $('dialog');
  const msg = el('p', { class: 'status', role: 'status' }, '読み込み中…');
  const cancel = el('button', { type: 'button' }, '閉じる');
  cancel.addEventListener('click', () => dlg.close());
  dlg.replaceChildren(el('div', { class: 'dlg-head' }, el('h2', {}, `PR: ${x.label}`), closeX(dlg)), msg, el('div', { class: 'dlg-actions' }, cancel));
  if (!dlg.open) dlg.showModal();
  const api = `/repos/${pr.owner}/${pr.repo}`;
  let info;
  let checks = null;
  let canPush;   // 使うアカウントに、このリポジトリへの書き込みの権限があるか（読めなければ undefined）
  let token = ctx.token;
  let login = ctx.login;
  try {
    ({ token, login, canPush } = await repoAccess(pr.owner, pr.repo));
    info = (await gh(token, `${api}/pulls/${pr.number}`)).body;
    if (!info.merged && info.head && info.head.sha) {
      const sha = info.head.sha;
      const [runs, status] = await Promise.all([
        gh(token, `${api}/commits/${sha}/check-runs?per_page=100`, { allow404: true }).then((r) => (r.body ? r.body.check_runs : null)),
        gh(token, `${api}/commits/${sha}/status`, { allow404: true }).then((r) => r.body),
      ]);
      checks = runs || status ? summarizeChecks(runs, status) : null;
    }
  } catch (e) {
    msg.className = 'status error';
    msg.textContent = e.status === 404 || e.status === 403
      ? `${pr.owner}/${pr.repo} の PR を読めません（${e.status}）。トークンの対象リポジトリに ${pr.owner}/${pr.repo} を入れ、Pull requests の権限を付けてください`
      : (e.message || String(e));
    dlg.replaceChildren(el('div', { class: 'dlg-head' }, el('h2', {}, `PR: ${x.label}`), closeX(dlg)), msg, el('div', { class: 'dlg-actions' }, cancel, prPageButtons(x)));
    return;
  }
  const v = mergeVerdict(info, checks, { canPush, login, repo: `${pr.owner}/${pr.repo}` });
  const CHECK_JA = { success: '成功', failure: '失敗あり', pending: '終わっていない', none: '検査なし（または読めない）' };
  const facts = el('dl', { class: 'facts' },
    el('dt', {}, '件名'), el('dd', {}, link(x.url, info.title || x.label)),
    el('dt', {}, 'アカウント'), el('dd', {}, `${login}${canPush === false ? '（このリポジトリに書き込めない）' : ''}`),
    el('dt', {}, '状態'), el('dd', {}, info.merged ? `マージ済み（${info.merged_at || ''}）` : info.state === 'open' ? (info.draft ? '開いている（下書き）' : '開いている') : '閉じている'),
    el('dt', {}, 'ブランチ'), el('dd', {}, `${info.base ? info.base.ref : '?'} ← ${info.head ? info.head.ref : '?'}`),
    el('dt', {}, 'マージできるか'), el('dd', {}, `${info.mergeable === true ? 'できる' : info.mergeable === false ? 'できない' : '計算中'}（${info.mergeable_state || '?'}）`),
    el('dt', {}, '検査'), el('dd', {}, checks ? `${CHECK_JA[checks.state]}（成功 ${checks.success}・失敗 ${checks.failure}・途中 ${checks.pending}）` : CHECK_JA.none),
    el('dt', {}, '変更'), el('dd', {}, `${info.changed_files ?? '?'} ファイル・+${info.additions ?? '?'} / -${info.deletions ?? '?'}・コミット ${info.commits ?? '?'}`));
  msg.className = 'status' + (v.ok ? '' : ' error');
  msg.textContent = v.ok ? 'マージできます。方法を選んで「マージする」を押すと、すぐにマージします（取り消せません）' : v.reasons.join(' / ');
  const method = el('select', { name: 'method' }, ...MERGE_METHODS.map((m) => el('option', { value: m }, { merge: 'マージコミット（merge）', squash: 'まとめる（squash）', rebase: '付け替え（rebase）' }[m])));
  const go = el('button', { type: 'button', class: 'primary' }, 'マージする');
  go.disabled = !v.ok;
  go.addEventListener('click', async () => {
    if (busy) return;
    busy = true; go.disabled = true; cancel.disabled = true;
    msg.className = 'status'; msg.textContent = 'マージ中…';
    let merged;
    try {
      // head の sha を付ける: 見た後に push が入っていたら、GitHub が断る（409）
      merged = (await gh(token, `${api}/pulls/${pr.number}/merge`, { method: 'PUT', body: { sha: info.head.sha, merge_method: method.value } })).body;
    } catch (e) {
      busy = false; cancel.disabled = false;
      msg.className = 'status error';
      msg.textContent = e.status === 409 ? '見た後に PR の内容が変わりました。閉じて開き直してください'
        : e.status === 405 ? `マージできませんでした（405${e.detail ? `: ${e.detail}` : ''}）`
          : e.status === 403 || e.status === 404
            ? (canPush === false
              ? `マージできません（${e.status}）。${login} は ${pr.owner}/${pr.repo} に書き込めません（アカウントの権限。トークンでは足せません）。「GitHub で開く」から、書き込めるアカウントでマージしてください`
              : `マージできません（${e.status}）。${login} のアカウントには書き込みの権限がありますが、トークンで断られました。トークンの対象リポジトリに ${pr.owner}/${pr.repo} を入れ、Contents: Read and write を付けてください（組織の承認待ちのトークンも断られます）`)
            : (e.message || String(e));
      return;
    }
    // タスクのログに残す（書き込みの権限があるときだけ）
    let logNote = '';
    let logged = t ? 'unlogged' : 'notask';
    if (!t) logNote = '関係するタスクが無いので、タスクのログには書いていません';
    else if (ctx.canWrite) {
      const before = ctx.texts.get(t.path);
      // 利用者の番（マージ待ち・判断待ち）なら、作業中（doing）に戻す。残りの PR の確かめと完了はエージェントが行う
      const after = applyTaskEdits(before, { log: `PR ${x.url} をマージ（${method.value}、${String(merged.sha || '').slice(0, 7)}${login === ctx.login ? '' : `、${login} のアカウント`}）`, handBack: true }, { who: WHO() }).text;
      try { await commitChanges([{ path: t.path, content: after }], commitMessage(ctx.login, 'PR のマージを記録', [t.id])); logNote = 'タスクのログに記録しました'; logged = 'ok'; }
      catch (e) { logNote = `タスクのログには書けませんでした（${e.message}）`; }
    } else logNote = '書き込みの権限が無いので、タスクのログには書いていません';
    busy = false; cancel.disabled = false;
    prStateCache.set(x.url, 'merged');
    clearAfterMerge();
    setFlowProgress(x.url, { merged: true, label: x.label, mergedAt: new Date().toISOString(), taskId: t ? t.id : '', logged, after: true });
    msg.className = 'status ok';
    msg.textContent = `マージしました（${String(merged.sha || '').slice(0, 7)}）。${logNote}`;
    go.remove();
    method.remove();
    // 次の手順を、この画面にも出す。閉じると「マージの流れ」の「次へ」の段に移る
    if (view) dlg.querySelector('.dlg-body').replaceChildren(afterMergeLines(flowProgress()[x.url] || { label: x.label, taskId: t ? t.id : '', logged }, flowQueue(view)).node);
    cancel.textContent = '閉じて次の手順へ';
    cancel.classList.add('primary');
    cancel.addEventListener('click', () => {
      const fold = document.querySelector('details[data-fold="flow"]');
      if (fold) { fold.open = true; fold.scrollIntoView({ block: 'start' }); }
    });
    openPrsCache = null;   // 未マージの PR の一覧も読み直す
    load(ctx.token).catch(showError);
  });
  dlg.replaceChildren(el('div', { class: 'dlg-head' }, el('h2', {}, `PR: ${x.label}`), closeX(dlg)), el('div', { class: 'dlg-body' }, facts,
    el('p', { class: 'sub' }, t
      ? `タスク ${t.id} から。マージすると、タスクがマージ待ち・判断待ちなら作業中（doing）に戻し、エージェントが残りを確認して完了にします（このページは finish をしません）`
      : '関係するタスクが見つかりません（タスクの成果物に、この PR の URL が書かれていない）。マージしてもタスクのログには残りません')),
  msg, el('div', { class: 'dlg-actions' }, cancel, info.merged || info.state !== 'open' ? null : method, info.merged || info.state !== 'open' ? null : go, prPageButtons(x)));
}

function showError(e) {
  let msg = e.message || String(e);
  if (e.status === 401) msg = 'トークンが無効か、期限が切れています（401）。作り直して入れ直してください';
  else if (e.status === 404 || e.status === 403) msg = `${CONFIG.owner}/${CONFIG.repo} を読めません（${e.status}）。トークンの対象リポジトリと Contents の権限を確認してください`;
  setStatus(msg, 'error');
  $('main').hidden = true;
  $('newRequestBtn').hidden = true;
  $('tokenBox').open = true;
}

// 折りたためる節の開閉を、このブラウザに保存する
function restoreFolds() {
  const folds = prefs.get('folds') || {};
  for (const d of document.querySelectorAll('details.fold[data-fold]')) {
    const k = d.dataset.fold;
    if (typeof folds[k] === 'boolean') d.open = folds[k];
    d.addEventListener('toggle', () => prefs.set('folds', { ...(prefs.get('folds') || {}), [k]: d.open }));
  }
}

// ---- 見ている位置と画面の状態（viewstate.js） ----
const VIEW_KEY = 'loop-control-dashboard.view';   // ブラウザの再読み込みをまたぐ分（このタブの中だけ）
const sectionRects = () => [...$('main').children].filter((x) => x.id !== 'pauseBar').map((x, i) => {
  const r = x.getBoundingClientRect();
  return { key: x.dataset.fold || x.querySelector('[id]')?.id || String(i), top: r.top, bottom: r.bottom };
});
const currentAnchor = () => pickAnchor(sectionRects(), window.scrollY, document.querySelector('.topbar').offsetHeight);
// 横や中でスクロールする欄の位置
const INNER_SCROLL = '.scroll, #pcs';
const innerScrolls = () => [...$('main').querySelectorAll(INNER_SCROLL)].map((x) => [x.scrollLeft, x.scrollTop]);
function restoreInner(list) {
  [...$('main').querySelectorAll(INNER_SCROLL)].forEach((x, i) => { if (list[i]) [x.scrollLeft, x.scrollTop] = list[i]; });
}
// 描き直しのあと、覚えた位置に戻す。後から届く内容（PR の状態など）で高さが変わる間も合わせ直し、利用者が触ったらやめる
let stopHolding = () => {};
function holdPosition(anchor, inner = []) {
  stopHolding();
  if ($('main').hidden) return;
  const apply = () => {
    const d = anchorDelta(anchor, sectionRects(), window.scrollY);
    if (d) window.scrollBy({ top: d, behavior: 'instant' });
  };
  const events = ['pointerdown', 'keydown', 'wheel', 'touchstart'];
  const observer = new ResizeObserver(apply);
  const timer = setTimeout(() => stopHolding(), 8000);
  stopHolding = () => {
    observer.disconnect();
    clearTimeout(timer);
    for (const type of events) window.removeEventListener(type, stopHolding, { capture: true });
    stopHolding = () => {};
  };
  for (const type of events) window.addEventListener(type, stopHolding, { capture: true, passive: true });
  restoreInner(inner);
  apply();
  observer.observe($('main'));
}
function saveViewState() {
  if ($('main').hidden) return;
  try {
    sessionStorage.setItem(VIEW_KEY, JSON.stringify({ anchor: currentAnchor(), inner: innerScrolls(), expanded: [...expanded], flowSelected, doneShown, doneFilter }));
  } catch { }
}
// 保存した状態を読み、描く前に画面の状態を戻す。位置は、最初の読み込みのあとに戻す
function restoreViewState() {
  try {
    const s = JSON.parse(sessionStorage.getItem(VIEW_KEY) || 'null');
    if (!s) return null;
    for (const k of s.expanded || []) expanded.add(k);
    flowSelected = String(s.flowSelected || '');
    if (s.doneShown > 0) doneShown = s.doneShown;
    Object.assign(doneFilter, s.doneFilter || {});
    return s;
  } catch { return null; }
}

// 読み直し（手動・自動とも）。重ねて走らせない。見ている位置と開閉は保つ
let loading = false;
// 読み込みの間（失敗を含めて終わるまで）、「適用」を押せなくし、読み込み中であることをボタンに出す
function setLoading(on) {
  const b = $('tokenApply');
  if (on) setLoading.focused = document.activeElement === b;   // 無効にするとフォーカスが外れるので、終わったら戻す
  loading = on;
  b.disabled = on;
  b.textContent = on ? '読み込み中…' : APPLY_LABEL;
  $('tokenForm').setAttribute('aria-busy', String(on));
  if (!on && setLoading.focused && $('tokenBox').open && document.activeElement === document.body) b.focus();
}
const APPLY_LABEL = $('tokenApply').textContent;
let lastLoaded = 0;
let lastActivity = 0;
async function reloadAll(token, { auto = false, restore = null } = {}) {
  if (loading) return false;
  setLoading(true);
  try {
    await load(token, { keepVerdicts: auto, restore });
    return true;
  } catch (e) {
    // 表示できていて、通信の失敗などなら、内容は消さずに知らせるだけにする（認証・権限の失敗は、入力に戻す）
    if (!$('main').hidden && ![401, 403, 404, 'org'].includes(e.status)) setStatus(`再読み込みできませんでした（${e.message || e}）。前に読んだ内容を表示しています`, 'error');
    else showError(e);
    return false;
  } finally {
    setLoading(false);
    lastLoaded = Date.now();   // 失敗しても、次の試みは間隔を空ける
  }
}
const autoReloadMinutes = () => { const m = Number(prefs.get('autoReloadMinutes') ?? 5); return AUTO_RELOAD_MINUTES.includes(m) ? m : 5; };
// 自動の読み直し。15 秒ごとに見て、間隔が過ぎていて、利用者の入力・操作を邪魔しないときだけ読み直す
function setupAutoReload() {
  const pick = $('autoReload');
  pick.value = String(autoReloadMinutes());
  pick.addEventListener('change', () => { prefs.set('autoReloadMinutes', Number(pick.value)); });
  for (const type of ['pointerdown', 'keydown', 'wheel', 'touchstart']) {
    window.addEventListener(type, () => { lastActivity = Date.now(); }, { capture: true, passive: true });
  }
  const tick = () => {
    const t = mainToken();
    const a = document.activeElement;
    const editing = !!a && a !== pick && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName));
    const hold = autoReloadHold({
      minutes: autoReloadMinutes(), loaded: !!ctx && !!t, loading, busy, hidden: document.hidden,
      dialogOpen: !!document.querySelector('dialog[open]'), menuOpen: $('tokenBox').open,
      editing, dragging: !!document.querySelector('.dragging'), selecting: selecting(),
      now: Date.now(), lastActivity, lastLoaded,
    });
    if (!hold) reloadAll(t, { auto: true });
  };
  setInterval(tick, 15 * 1000);
  // タブが表に戻ったとき、間隔が過ぎていればすぐ読む（操作の直後の見送りは同じ）
  document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
}

// 読んで覚えた内容を捨てる（トークンを変えた・消したとき）
function forgetLoaded() {
  archivedCache = null; archivedTexts = new Map(); contribCache = null; openPrsCache = null;
  prStateCache = new Map(); prStatePrev.clear(); flowVerdicts.clear();
}
function init() {
  $('repoName').replaceChildren(link(`https://github.com/${CONFIG.owner}/${CONFIG.repo}`, `${CONFIG.owner}/${CONFIG.repo}`));
  $('orgName').replaceChildren(link(`https://github.com/${CONFIG.org}`, CONFIG.org));
  // トークンの画面は「×」か Esc で閉じる（入力した文字は残る）。狭い画面では見出しの「トークン」が隠れて閉じられないため
  const closeToken = () => { $('tokenBox').open = false; $('tokenBox').querySelector('summary').focus(); };
  $('tokenClose').addEventListener('click', closeToken);
  $('tokenBox').addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && $('tokenBox').open) { ev.preventDefault(); closeToken(); } });
  $('tokenForm').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const tokens = cleanTokens([...$('tokenList').querySelectorAll('.token-input')].map((x) => x.value));
    if (!tokens.length) { setStatus('トークンを入れてください', 'error'); return; }
    if (loading) { setStatus('読み込み中です。終わってから、もう一度「適用」を押してください', 'error'); return; }
    memoryTokens = tokens;
    const saved = saveTokens(storageOf('localStorage'), storageOf('sessionStorage'), tokens);
    // 主のアカウントが変わることがあるので、前のアカウントで読んだものは持ち越さない
    forgetLoaded();
    fillTokenRows();
    if (!await reloadAll(tokens[0])) return;
    $('tokenBox').open = false;
    if (!saved) setStatus('このブラウザにはトークンを保存できません。このページを開いている間だけ使います', 'error');
  });
  $('tokenAdd').addEventListener('click', () => {
    const row = tokenRow();
    $('tokenList').append(row);
    labelTokenRows();
    row.querySelector('.token-input').focus();
  });
  $('reload').addEventListener('click', () => { const t = mainToken(); if (t) reloadAll(t); else setStatus('トークンを入れてください'); });
  setupAutoReload();
  setupSelectionExit();
  $('forget').addEventListener('click', () => {
    clearTokens(storageOf('localStorage'), storageOf('sessionStorage'));
    memoryTokens = []; ctx = null; blobTexts.clear(); stopHolding(); forgetLoaded();
    try { sessionStorage.removeItem(VIEW_KEY); } catch { }
    fillTokenRows();
    if ($('dialog').open) $('dialog').close();
    $('main').hidden = true; $('newRequestBtn').hidden = true; setStatus('トークンを削除しました');
  });
  $('newRequestBtn').addEventListener('click', openNewRequest);
  restoreFolds();
  // 位置は、内容を読んでから自分で戻す（ブラウザの復元は、内容が無い時点で行われて効かない）
  history.scrollRestoration = 'manual';
  const restore = restoreViewState();
  window.addEventListener('pagehide', saveViewState);
  fillTokenRows();
  const t = mainToken();
  if (t) reloadAll(t, { restore });
  else { setStatus('トークンを入れてください（右上の「トークン」）'); $('tokenBox').open = true; }
}
init();
