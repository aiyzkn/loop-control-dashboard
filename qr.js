// QR コード（モデル 2）の生成。依存なし。バイトモード・誤り訂正レベル M・型番 1〜10（UTF-8 で 213 バイトまで。PR の URL には足りる）。
// 画面には、文字列から作った行列を SVG の path で描く（外部の画像の API に URL を送らない）

// 型番ごとの [ブロックあたりの誤り訂正の語数, [ブロック数, データの語数]...]（レベル M）
const BLOCKS = [
  [10, [1, 16]], [16, [1, 28]], [26, [1, 44]], [18, [2, 32]], [24, [2, 43]],
  [16, [4, 27]], [18, [4, 31]], [22, [2, 38], [2, 39]], [22, [3, 36], [2, 37]], [26, [4, 43], [1, 44]],
];
// 位置合わせパターンの中心の座標
const ALIGN = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];

// GF(256)（原始多項式 0x11d）
const EXP = new Array(510);
const LOG = new Array(256);
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = EXP[i + 255] = x; LOG[x] = i; x <<= 1; if (x & 256) x ^= 0x11d; }
const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

function errorWords(data, n) {
  let gen = [1];
  for (let i = 0; i < n; i++) {
    const next = new Array(gen.length + 1).fill(0);
    gen.forEach((g, k) => { next[k] ^= g; next[k + 1] ^= mul(g, EXP[i]); });
    gen = next;
  }
  const rem = [...data, ...new Array(n).fill(0)];
  for (let i = 0; i < data.length; i++) {
    const f = rem[i];
    if (f) gen.forEach((g, k) => { rem[i + k] ^= mul(g, f); });
  }
  return rem.slice(data.length);
}

const dataWords = (v) => BLOCKS[v - 1].slice(1).reduce((n, [c, d]) => n + c * d, 0);

function codewords(bytes, v) {
  const bits = [];
  const put = (value, n) => { for (let i = n - 1; i >= 0; i--) bits.push((value >> i) & 1); };
  put(4, 4);
  put(bytes.length, v < 10 ? 8 : 16);
  for (const b of bytes) put(b, 8);
  const total = dataWords(v) * 8;
  put(0, Math.min(4, total - bits.length));
  while (bits.length % 8) bits.push(0);
  const words = [];
  for (let i = 0; i < bits.length; i += 8) words.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  for (let pad = 0xec; words.length < total / 8; pad ^= 0xec ^ 0x11) words.push(pad);
  // ブロックに分けて、データ・誤り訂正の順に 1 語ずつ交互に並べる
  const [ec, ...groups] = BLOCKS[v - 1];
  const blocks = [];
  let at = 0;
  for (const [count, len] of groups) for (let i = 0; i < count; i++) { blocks.push(words.slice(at, at + len)); at += len; }
  const errs = blocks.map((b) => errorWords(b, ec));
  const out = [];
  for (let i = 0; i < Math.max(...blocks.map((b) => b.length)); i++) for (const b of blocks) if (i < b.length) out.push(b[i]);
  for (let i = 0; i < ec; i++) for (const e of errs) out.push(e[i]);
  return out;
}

const MASKS = [
  (r, c) => (r + c) % 2 === 0, (r) => r % 2 === 0, (r, c) => c % 3 === 0, (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0, (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0, (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

// BCH 符号（形式情報・型番情報）
function bch(value, poly) {
  const len = (x) => 32 - Math.clz32(x);
  const shift = len(poly) - 1;
  let d = value << shift;
  while (len(d) >= len(poly)) d ^= poly << (len(d) - len(poly));
  return (value << shift) | d;
}

function build(words, v, mask) {
  const n = 17 + 4 * v;
  const m = Array.from({ length: n }, () => new Array(n).fill(null));   // null = まだ置いていない（データの場所）
  const finder = (r0, c0) => {
    for (let r = -1; r <= 7; r++) for (let c = -1; c <= 7; c++) {
      if (r0 + r < 0 || r0 + r >= n || c0 + c < 0 || c0 + c >= n) continue;
      const ring = Math.max(Math.abs(r - 3), Math.abs(c - 3));
      m[r0 + r][c0 + c] = ring !== 2 && ring !== 4;
    }
  };
  finder(0, 0); finder(0, n - 7); finder(n - 7, 0);
  for (const r of ALIGN[v - 1]) for (const c of ALIGN[v - 1]) {
    if (m[r][c] !== null) continue;
    for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) m[r + y][c + x] = Math.max(Math.abs(y), Math.abs(x)) !== 1;
  }
  for (let i = 8; i < n - 8; i++) { m[6][i] = i % 2 === 0; m[i][6] = i % 2 === 0; }
  // 形式情報（レベル M = 0b00）
  const f = bch(mask, 0x537) ^ 0x5412;
  for (let i = 0; i < 15; i++) {
    const on = ((f >> i) & 1) === 1;
    m[i < 6 ? i : i < 8 ? i + 1 : n - 15 + i][8] = on;
    m[8][i < 8 ? n - 1 - i : i < 9 ? 7 : 14 - i] = on;
  }
  m[n - 8][8] = true;
  if (v >= 7) {
    const info = bch(v, 0x1f25);
    for (let i = 0; i < 18; i++) {
      const on = ((info >> i) & 1) === 1;
      const a = Math.floor(i / 3), b = (i % 3) + n - 11;
      m[a][b] = on; m[b][a] = on;
    }
  }
  // データ: 右下から 2 列ずつ、上下に折り返しながら置く
  let k = 0;
  let up = true;
  for (let right = n - 1; right > 0; right -= 2) {
    if (right === 6) right--;
    for (let i = 0; i < n; i++) {
      const r = up ? n - 1 - i : i;
      for (const c of [right, right - 1]) {
        if (m[r][c] !== null) continue;
        const bit = k < words.length * 8 && ((words[k >> 3] >> (7 - (k & 7))) & 1) === 1;
        k++;
        m[r][c] = bit !== MASKS[mask](r, c);
      }
    }
    up = !up;
  }
  return m;
}

// 読み取りにくさの点数（小さいほどよい）
function penalty(m) {
  const n = m.length;
  let score = 0;
  let dark = 0;
  const lines = [...m, ...m.map((_, c) => m.map((row) => row[c]))];
  for (const line of lines) {
    let run = 1;
    for (let i = 1; i <= n; i++) {
      if (i < n && line[i] === line[i - 1]) run++;
      else { if (run >= 5) score += run - 2; run = 1; }
    }
    const s = line.map((x) => (x ? 1 : 0)).join('');
    for (let i = 0; i + 11 <= n; i++) if (['10111010000', '00001011101'].includes(s.slice(i, i + 11))) score += 40;
  }
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    if (m[r][c]) dark++;
    if (r && c && m[r][c] === m[r - 1][c] && m[r][c] === m[r][c - 1] && m[r][c] === m[r - 1][c - 1]) score += 3;
  }
  return score + Math.floor(Math.abs((dark * 100) / (n * n) - 50) / 5) * 10;
}

// 文字列 → 行列（true = 黒）。余白は含まない。長すぎれば例外
export function qrMatrix(text, { mask } = {}) {
  const bytes = [...new TextEncoder().encode(String(text))];
  let v = 1;
  while (v <= 10 && 4 + (v < 10 ? 8 : 16) + bytes.length * 8 > dataWords(v) * 8) v++;
  if (v > 10) throw new Error('QR コードにするには長すぎます（213 バイトまで）');
  const words = codewords(bytes, v);
  if (mask !== undefined) return build(words, v, mask);
  return MASKS.map((_, i) => build(words, v, i)).map((m) => [penalty(m), m]).reduce((a, b) => (b[0] < a[0] ? b : a))[1];
}

// 行列 → SVG の path の d（余白 quiet マス。viewBox は 0 0 size size）
export function qrPath(matrix, quiet = 4) {
  let d = '';
  matrix.forEach((row, r) => row.forEach((on, c) => { if (on) d += `M${c + quiet} ${r + quiet}h1v1h-1z`; }));
  return { d, size: matrix.length + quiet * 2 };
}
