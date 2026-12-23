// 未マージの PR / MR の一覧の材料をまとめる（画面に依存しない）。集める元は 4 つ:
//   案件の「リポジトリ」の表 / 進行中のタスクに書かれた PR・MR / 作成者での検索 / PC の見回りが gh・glab で集めた state/prs/<ID>.json
import { parsePrUrl } from './edit.js';

const MR = /^https:\/\/gitlab\.com\/([A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)+)\/-\/merge_requests\/(\d{1,9})$/;

// PR / MR の URL を分解する。github.com・gitlab.com 以外と、形の違うものは null（一覧のリンクに使うので、ここで絞る）
export function parseAnyPr(url) {
  const pr = parsePrUrl(url);
  if (pr) return { host: 'github.com', full: `${pr.owner}/${pr.repo}`, number: Number(pr.number), label: `${pr.repo}#${Number(pr.number)}` };
  const m = MR.exec(String(url || ''));
  return m ? { host: 'gitlab.com', full: m[1], number: Number(m[2]), label: `${m[1].split('/').pop()}!${Number(m[2])}` } : null;
}

// 表のリポジトリ（githubRepos の結果）に、PR の URL から分かったリポジトリを足す。読むリポジトリの一覧になる
export function addReposFromUrls(repos, urls) {
  const map = new Map(repos.map((r) => [r.full.toLowerCase(), r]));
  for (const u of urls) {
    const pr = parsePrUrl(u);
    if (!pr) continue;
    const full = `${pr.owner}/${pr.repo}`;
    if (!map.has(full.toLowerCase())) map.set(full.toLowerCase(), { owner: pr.owner, repo: pr.repo, full, projects: [], extra: true });
  }
  return [...map.values()].sort((a, b) => a.full.localeCompare(b.full));
}

// PC の見回りのファイルを読む。壊れたもの・形の違うものは捨てる
export function parsePcPrs(text) {
  let o;
  try { o = JSON.parse(text); } catch { return null; }
  if (!o || typeof o !== 'object' || !Array.isArray(o.items)) return null;
  const str = (x) => (typeof x === 'string' ? x : '');
  return {
    agentId: str(o.agentId), updatedAt: str(o.updatedAt),
    read: (Array.isArray(o.read) ? o.read : []).map((x) => str(x).toLowerCase()),   // 読めたリポジトリ（<ホスト>/<パス>）
    items: o.items.filter((x) => x && parseAnyPr(x.url)).map((x) => ({
      url: x.url, title: str(x.title), author: str(x.author), base: str(x.base), head: str(x.head), draft: x.draft === true, updatedAt: str(x.updatedAt),
    })),
  };
}

// 一覧の行と、読めなかったリポジトリ。
//   lists: ブラウザーで読んだリポジトリ [{ full, projects, prs: [GitHub の PR…] | null, status, canPush, login }]
//   pcs: parsePcPrs の結果 / taskUrls: マージ待ちのタスクに書かれた PR・MR / gitlabRepos: 表にある GitLab のリポジトリ [{ full, projects }]
// ブラウザーで読めたリポジトリはその結果だけを使い（いちばん新しい）、読めないものを PC の一覧、それも無いものをタスクの記載で補う
export function openPrRows({ lists = [], pcs = [], taskUrls = [], gitlabRepos = [] } = {}) {
  const rows = new Map();
  const key = (host, full) => `${host}/${full}`.toLowerCase();
  const known = new Map([...gitlabRepos.map((r) => [key('gitlab.com', r.full), r]), ...lists.map((r) => [key('github.com', r.full), r])]);
  const covered = new Set(lists.filter((r) => r.prs).map((r) => key('github.com', r.full)));
  const add = (url, extra) => {
    const p = parseAnyPr(url);
    if (!p || rows.has(url.toLowerCase())) return;
    const r = known.get(key(p.host, p.full)) || {};
    rows.set(url.toLowerCase(), { url, ...p, projects: r.projects || [], canPush: r.canPush, login: r.login, title: '', author: '', base: '', head: '', draft: false, updatedAt: '', ...extra });
  };
  for (const r of lists) for (const p of r.prs || []) {
    add(`https://github.com/${r.full}/pull/${Number(p.number)}`, {
      source: 'api', title: p.title || '', author: (p.user && p.user.login) || '', draft: !!p.draft,
      base: (p.base && p.base.ref) || '', head: (p.head && p.head.ref) || '', updatedAt: p.updated_at || '',
    });
  }
  // 同じリポジトリを複数の PC が読んでいたら、新しいファイルを使う
  for (const f of [...pcs].sort((a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0))) {
    const mine = new Set();
    for (const it of f.items) {
      const p = parseAnyPr(it.url);
      const k = key(p.host, p.full);
      if (covered.has(k)) continue;
      mine.add(k);
      add(it.url, { ...it, source: 'pc', agentId: f.agentId, checkedAt: f.updatedAt });
    }
    for (const k of [...f.read, ...mine]) covered.add(k);
  }
  for (const u of taskUrls) {
    const p = parseAnyPr(u);
    if (p && !covered.has(key(p.host, p.full))) add(u, { source: 'task' });
  }
  const unread = [...known].filter(([k]) => !covered.has(k)).map(([k, r]) => ({ full: k.startsWith('gitlab.com/') ? `gitlab.com/${r.full}` : r.full, status: r.status }));
  return { rows: [...rows.values()].sort((a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0)), unread };
}

// GitHub の画面で、その作成者の開いている PR を全部並べる URL（スマートフォンで 1 回読み取れば、続けてマージできる）
export function authorPrsUrl(login) {
  return `https://github.com/pulls?q=${encodeURIComponent(`is:open is:pr archived:false author:${login}`)}`;
}
