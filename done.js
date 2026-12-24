// 「最近の完了」の計算（絞り込み・日ごとのまとまり・まとめ読みの問い合わせ）。DOM を使わない（試験できるように）

// 完了した時刻（ミリ秒）。完了のときに書く updated を使い、無ければ created。どちらも読めなければ 0（最後に並べる）
export function doneTime(t) {
  for (const v of [t.updated, t.created]) { const n = Date.parse(v || ''); if (Number.isFinite(n)) return n; }
  return 0;
}

// 完了したタスクの絞り込みと並べ替え（完了の新しい順）。q は空白区切りで、すべてを含むもの（ID・件名・案件・成果物と現在地。大文字と小文字・全角と半角を区別しない）
const norm = (s) => String(s || '').normalize('NFKC').toLowerCase();
export function filterDone(rows, { q = '', project = '' } = {}) {
  const words = norm(q).split(/\s+/).filter(Boolean);
  return rows.filter((t) => {
    if (project && t.project !== project) return false;
    if (!words.length) return true;
    const hay = norm([t.id, t.title, t.project, t.refsText].join('\n'));
    return words.every((w) => hay.includes(w));
  }).sort((a, b) => doneTime(b) - doneTime(a) || String(b.id).localeCompare(String(a.id)));
}

// 日ごとのまとまり（表示する端末の日付）。rows は filterDone の並びのまま。[{ day: 'yyyy-mm-dd' | '', label, rows }]
export function groupByDay(rows, now = Date.now()) {
  const key = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const today = key(now);
  const y = new Date(now); y.setDate(y.getDate() - 1);
  const yesterday = key(y.getTime());
  const out = [];
  for (const t of rows) {
    const ms = doneTime(t);
    const day = ms ? key(ms) : '';
    if (!out.length || out[out.length - 1].day !== day) out.push({ day, label: !day ? '日付なし' : day === today ? `今日（${day}）` : day === yesterday ? `昨日（${day}）` : day, rows: [] });
    out[out.length - 1].rows.push(t);
  }
  return out;
}

// 複数のファイルの本文を、GraphQL の 1 回の問い合わせで読む（REST は 1 件 1 回）。oids は blob の sha。変な値は投げる
export function blobsQuery(oids) {
  for (const o of oids) if (!/^[0-9a-f]{40,64}$/.test(o)) throw new Error('blob の値が正しくない');
  return `query($o:String!,$r:String!){repository(owner:$o,name:$r){${oids.map((o, i) => `b${i}:object(oid:"${o}"){... on Blob{text isTruncated}}`).join(' ')}}}`;
}
// 問い合わせの結果を、oids の順の本文の配列にする。読めない・途中で切れたものは null（呼ぶ側が REST で読み直す）
export function blobsResult(repository, oids) {
  return oids.map((_, i) => { const b = repository && repository[`b${i}`]; return b && typeof b.text === 'string' && !b.isTruncated ? b.text : null; });
}
