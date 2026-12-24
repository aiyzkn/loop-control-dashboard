// 再読み込み（ボタン・自動・ブラウザ）をまたいで、見ている位置を保つ。
// 位置は「画面の上端に掛かっている区画と、その区画の上端の位置」で覚える（上の区画の高さが変わっても、見ている所がずれない）。

// sections = [{ key, top, bottom }]（top・bottom は画面の上端からの位置。上から順）、offset = 固定の上の帯の高さ
export function pickAnchor(sections, scrollY, offset = 0) {
  const s = sections.find((x) => x.bottom > offset + 1);
  return s && scrollY > 0 ? { key: s.key, top: s.top, y: scrollY } : { key: '', top: 0, y: scrollY };
}

// 覚えた位置に戻すためのスクロール量（今の位置からの差）。区画が無くなっていたら、覚えた scrollY に戻す
export function anchorDelta(anchor, sections, scrollY) {
  const s = anchor.key && sections.find((x) => x.key === anchor.key);
  return Math.round(s ? s.top - anchor.top : anchor.y - scrollY);
}
