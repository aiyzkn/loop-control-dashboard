// トークン（複数）の保存と読み出し。1 本目が主（指令リポジトリの読み書き）、2 本目からは PR の読み取りとマージだけ。
// 「適用」で localStorage に 1 つの配列で保存し、次に開いたときは入力なしで表示する。
export const TOKENS_KEY = 'loop-control-dashboard.tokens';
// 以前の版（主と別アカウントを 1 本ずつ）の置き場所
export const LEGACY_KEYS = ['loop-control-dashboard.token', 'loop-control-dashboard.token2'];

// 空欄を除き、同じトークンは 1 つにする（順は保つ）
export const cleanTokens = (list) => [...new Set((Array.isArray(list) ? list : []).map((t) => String(t ?? '').trim()).filter(Boolean))];

const read = (storage, key) => { try { return storage ? storage.getItem(key) || '' : ''; } catch { return ''; } };
const drop = (storage, key) => { try { storage?.removeItem(key); } catch { } };

// 保存済みのトークン。まだ新しい形が無ければ、以前の版の置き場所から読む（保存し直すのは「適用」のときだけ。
// 以前の版で「このブラウザに保存する」を選ばなかったトークンを、黙って localStorage に移さない）
export function loadTokens(local, session) {
  try {
    const saved = cleanTokens(JSON.parse(read(local, TOKENS_KEY) || '[]'));
    if (saved.length) return saved;
  } catch { /* 壊れた値は、無いものとして扱う */ }
  const [main, alt] = LEGACY_KEYS.map((k) => read(session, k) || read(local, k));
  return main ? cleanTokens([main, alt]) : [];
}

// localStorage に保存し、以前の版の置き場所は消す。保存できない環境（プライベートウィンドウなど）では false
export function saveTokens(local, session, list) {
  try { local.setItem(TOKENS_KEY, JSON.stringify(cleanTokens(list))); } catch { return false; }
  for (const k of LEGACY_KEYS) { drop(local, k); drop(session, k); }
  return true;
}

export function clearTokens(local, session) {
  drop(local, TOKENS_KEY);
  for (const k of LEGACY_KEYS) { drop(local, k); drop(session, k); }
}
