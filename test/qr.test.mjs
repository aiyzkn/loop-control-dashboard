import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { qrMatrix, qrPath } from '../qr.js';

const digest = (m) => createHash('sha256').update(m.map((r) => r.map(Number).join('')).join('\n')).digest('hex').slice(0, 16);

test('QR: 大きさと、3 つの隅の位置検出パターン', () => {
  for (const [len, v] of [[14, 1], [15, 2], [106, 6], [107, 7], [213, 10]]) {
    const m = qrMatrix('a'.repeat(len));
    const n = 17 + 4 * v;
    assert.equal(m.length, n);
    for (const [r, c] of [[0, 0], [0, n - 7], [n - 7, 0]]) {
      assert.equal(m[r].slice(c, c + 7).every(Boolean), true);
      assert.deepEqual(m[r + 1].slice(c, c + 7), [true, false, false, false, false, false, true]);
    }
    assert.equal(m.flat().includes(null), false);
  }
});

// 期待値は、npm 同梱の qrcode-terminal（独立した実装）と全マスが一致することを確かめた版の行列（型番 1〜10・マスク 0〜7）
test('QR: 確かめた行列から変わっていない', () => {
  const url = 'https://github.com/yzkn/PowerPlatform-PowerApps-PowerAutomate-SimpleToDo/pull/1';
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7].map((mask) => digest(qrMatrix(url, { mask }))), ['1b4607b3f3dd19d0', '0dcd24d8511f3914', 'b1e9fbf997bbbb8a', 'c66bed398253ae2b', '815d31794f3804f6', '5e0c84af4201ba35', 'f1a9e9b2dd39e4b8', '8bcfb6214a23e06c']);
  assert.equal(digest(qrMatrix('b'.repeat(200), { mask: 3 })), 'aacf572772fabd10');
});

test('QR: 長すぎる文字列は断る。日本語はバイト数で数える', () => {
  assert.throws(() => qrMatrix('a'.repeat(214)), /長すぎます/);
  assert.throws(() => qrMatrix('あ'.repeat(72)), /長すぎます/);
  assert.equal(qrMatrix('あ'.repeat(71)).length, 57);
});

test('QR: SVG の path は、余白 4 マスを足す', () => {
  assert.deepEqual(qrPath([[true, false], [false, true]]), { d: 'M4 4h1v1h-1zM5 5h1v1h-1z', size: 10 });
});
