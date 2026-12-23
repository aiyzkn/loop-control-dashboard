import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAnyPr, addReposFromUrls, parsePcPrs, openPrRows, authorPrsUrl } from '../prs.js';
import { pickFiles } from '../parse.js';

const pull = (number, updated_at, extra = {}) => ({ number, title: `件名 ${number}`, updated_at, user: { login: 'bot' }, base: { ref: 'main' }, head: { ref: 'x' }, ...extra });
const pc = (o) => parsePcPrs(JSON.stringify({ agentId: 'pc1', updatedAt: '2026-12-23T10:00:00+09:00', read: [], items: [], ...o }));

test('PR / MR の URL の分解: github.com・gitlab.com だけ', () => {
  assert.deepEqual(parseAnyPr('https://github.com/o/r/pull/3'), { host: 'github.com', full: 'o/r', number: 3, label: 'r#3' });
  assert.deepEqual(parseAnyPr('https://gitlab.com/g/sub/r/-/merge_requests/12'), { host: 'gitlab.com', full: 'g/sub/r', number: 12, label: 'r!12' });
  for (const u of ['https://example.com/o/r/pull/3', 'javascript:alert(1)', 'https://gitlab.com/g/r/-/merge_requests/1?x', '', null]) assert.equal(parseAnyPr(u), null);
});

test('読むリポジトリ: 表に無いものを PR の URL から足し、重ねない', () => {
  const r = addReposFromUrls([{ owner: 'O', repo: 'R', full: 'O/R', projects: ['p'] }], ['https://github.com/o/r/pull/1', 'https://github.com/a/new/pull/2', 'https://github.com/a/new/pull/3', 'https://gitlab.com/g/r/-/merge_requests/1']);
  assert.deepEqual(r.map((x) => [x.full, x.projects]), [['a/new', []], ['O/R', ['p']]]);
});

test('一覧: ブラウザーで読めたリポジトリは PC の古い記録を使わない（マージ済みが残らない）', () => {
  const { rows, unread } = openPrRows({
    lists: [{ full: 'o/r', projects: ['p'], prs: [pull(2, '2026-12-23T01:00:00Z')], canPush: true, login: 'me' }],
    pcs: [pc({ read: ['github.com/o/r'], items: [{ url: 'https://github.com/o/r/pull/1' }, { url: 'https://github.com/o/r/pull/2' }] })],
  });
  assert.deepEqual(rows.map((r) => [r.label, r.source, r.canPush, r.projects]), [['r#2', 'api', true, ['p']]]);
  assert.deepEqual(unread, []);
});

test('一覧: 読めない GitHub のリポジトリと GitLab の MR を、PC の記録で補う', () => {
  const { rows, unread } = openPrRows({
    lists: [{ full: 'o/private', projects: ['p'], prs: null, status: 404 }],
    gitlabRepos: [{ full: 'g/r', projects: ['v'] }, { full: 'g/none', projects: ['v'] }],
    pcs: [pc({ read: ['github.com/o/private', 'gitlab.com/g/r'], items: [
      { url: 'https://github.com/o/private/pull/5', title: 'a', updatedAt: '2026-12-22T00:00:00Z' },
      { url: 'https://gitlab.com/g/r/-/merge_requests/7', title: 'b', draft: true, updatedAt: '2026-12-23T00:00:00Z' }] })],
  });
  assert.deepEqual(rows.map((r) => [r.label, r.source, r.projects, r.draft]), [['r!7', 'pc', ['v'], true], ['private#5', 'pc', ['p'], false]]);
  assert.deepEqual(unread, [{ full: 'gitlab.com/g/none', status: undefined }]);
});

test('一覧: 複数の PC が同じリポジトリを読んでいたら、新しい記録だけを使う', () => {
  const { rows } = openPrRows({ pcs: [
    pc({ agentId: 'old', updatedAt: '2026-12-20T00:00:00+09:00', read: ['gitlab.com/g/r'], items: [{ url: 'https://gitlab.com/g/r/-/merge_requests/1' }] }),
    pc({ agentId: 'new', updatedAt: '2026-12-23T00:00:00+09:00', read: ['gitlab.com/g/r'], items: [{ url: 'https://gitlab.com/g/r/-/merge_requests/2' }] })] });
  assert.deepEqual(rows.map((r) => [r.label, r.agentId]), [['r!2', 'new']]);
});

test('一覧: タスクの記載は、ほかで読めなかったものだけを補う', () => {
  const { rows } = openPrRows({
    lists: [{ full: 'o/r', projects: [], prs: [] }],
    taskUrls: ['https://github.com/o/r/pull/9', 'https://gitlab.com/g/r/-/merge_requests/4', 'https://gitlab.com/g/r/-/merge_requests/4'],
  });
  assert.deepEqual(rows.map((r) => [r.label, r.source]), [['r!4', 'task']]);
});

test('PC の記録: 壊れたもの・外部の URL は使わない', () => {
  assert.equal(parsePcPrs('{'), null);
  assert.equal(parsePcPrs('{"items":1}'), null);
  assert.deepEqual(pc({ items: [{ url: 'https://evil.example/o/r/pull/1' }, null, { url: 'https://github.com/o/r/pull/1', title: 5 }] }).items.map((x) => [x.url, x.title]), [['https://github.com/o/r/pull/1', '']]);
});

test('ファイルの選び方と、作成者の PR の一覧の URL', () => {
  const f = pickFiles([{ type: 'blob', path: 'state/prs/pc1.json' }, { type: 'blob', path: 'state/pcs/pc1.json' }]);
  assert.deepEqual([f.pcPrs, f.pcs], [['state/prs/pc1.json'], ['state/pcs/pc1.json']]);
  assert.equal(authorPrsUrl('yzknai'), 'https://github.com/pulls?q=is%3Aopen%20is%3Apr%20archived%3Afalse%20author%3Ayzknai');
});
