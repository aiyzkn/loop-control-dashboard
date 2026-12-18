// node --test test/  （Node.js 18 以上。依存なし）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsePause } from '../parse.js';
import { PAUSE_PATH, pauseUntil, pauseFile } from '../edit.js';

test('一時停止: 場所はキットの pause.ps1 と同じ', () => {
  assert.equal(PAUSE_PATH, 'state/pause.json');
});

test('一時停止: 期限は日数か、日付の終わり（翌日 0:00）。過去・範囲外は受け付けない', () => {
  const now = new Date(2026, 11, 18, 10, 0, 0);
  assert.equal(pauseUntil({ days: 3, now }).getTime(), new Date(2026, 11, 21, 10, 0, 0).getTime());
  assert.equal(pauseUntil({ days: '0.5', now }).getTime(), new Date(2026, 11, 18, 22, 0, 0).getTime());
  assert.equal(pauseUntil({ date: '2026-12-25', now }).getTime(), new Date(2026, 11, 26, 0, 0, 0).getTime());
  assert.throws(() => pauseUntil({ date: '2026-12-17', now }));
  assert.throws(() => pauseUntil({ date: '12/25', now }));
  assert.throws(() => pauseUntil({ days: 0, now }));
  assert.throws(() => pauseUntil({ days: 400, now }));
});

test('一時停止: 中身はキットと同じ形（until・by・reason・setAt）', () => {
  const j = JSON.parse(pauseFile({ until: new Date(2026, 11, 26, 0, 0, 0), by: 'dashboard:me', reason: '別の作業\n2 行目', now: 'T' }));
  assert.deepEqual(Object.keys(j), ['until', 'by', 'reason', 'setAt']);
  assert.match(j.until, /^2026-12-26T00:00:00[+-]\d{2}:\d{2}$/);
  assert.equal(j.by, 'dashboard:me');
  assert.ok(!j.reason.includes('\n'), '理由は 1 行にする');
  assert.throws(() => pauseFile({ until: 'x', by: 'a' }));
});

test('一時停止: 状態の読み方（先の期限・期限切れ・期限なし・無い）', () => {
  const now = Date.parse('2026-12-18T10:00:00+09:00');
  assert.equal(parsePause('', now).active, false);
  const a = parsePause('{"until":"2026-12-20T00:00:00+09:00","by":"dashboard:me","reason":"r"}', now);
  assert.equal(a.active, true); assert.equal(a.expired, false); assert.equal(a.reason, 'r');
  const e = parsePause('{"until":"2026-12-18T09:00:00+09:00"}', now);
  assert.equal(e.active, false); assert.equal(e.expired, true);
  assert.equal(parsePause('{"until":""}', now).indefinite, true);
  assert.equal(parsePause('{"until":""}', now).active, true, '期限が空なら解除まで止める（キットと同じ）');
  assert.equal(parsePause('壊れた', now).active, true);
});
