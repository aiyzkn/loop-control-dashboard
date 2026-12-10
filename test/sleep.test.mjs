// node --test test/  （直近のスリープ lastSleep の表示。20261206-dashboard-last-sleep）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sleepView } from '../parse.js';

const base = {
  sleptAt: '2026-12-10T16:38:40+09:00', wokeAt: '2026-12-10T18:12:32+09:00', hours: 1.56,
  reason: 'application-api', wake: 'timer', wakeTask: 'ClaudeAutoResumeGlobal-Wake',
  usageBefore: { capturedAt: '2026-12-10T16:30:00+09:00', fiveHour: { usedPercentage: 19.0 }, sevenDay: { usedPercentage: 29.04 } },
};

test('sleepView は記録が無ければ null', () => {
  assert.equal(sleepView(undefined), null);
  assert.equal(sleepView(null), null);
  assert.equal(sleepView({}), null);
  assert.equal(sleepView({ wokeAt: '2026-12-10T18:12:32+09:00' }), null);
});

test('sleepView は時刻・長さ・理由・戻し方・直前の利用率を日本語で返す', () => {
  const v = sleepView(base);
  assert.equal(v.slept, '2026-12-10 16:38');
  assert.equal(v.woke, '2026-12-10 18:12');
  assert.equal(v.length, '1.6 時間');
  assert.equal(v.reason, 'アプリの要求');
  assert.equal(v.idle, false);
  assert.equal(v.wake, 'タイマー（復帰タスク）（ClaudeAutoResumeGlobal-Wake）');
  assert.equal(v.usage, '5 時間 19%・週 29%');
  assert.equal(v.usageNote, '');
});

test('sleepView はアイドルで寝たとき idle にする', () => {
  const v = sleepView({ ...base, reason: 'system-idle', wake: 'user', wakeTask: '' });
  assert.equal(v.idle, true);
  assert.equal(v.reason, 'アイドル');
  assert.match(v.reasonNote, /要確認/);
  assert.equal(v.wake, '人の操作');
});

test('sleepView は 1 時間未満を分で、知らない理由・戻った記録なし・長さなしも崩さない', () => {
  const v = sleepView({ sleptAt: '2026-12-10T16:38:40+09:00', hours: 0.25, reason: 'other' });
  assert.equal(v.length, '15 分');
  assert.equal(v.reason, 'other');
  assert.equal(v.woke, '');
  assert.equal(v.wake, '');
  assert.equal(v.usage, '');
  assert.equal(sleepView({ sleptAt: '2026-12-10T16:38:40+09:00', hours: null }).length, '');
  assert.equal(sleepView({ sleptAt: '2026-12-10T16:38:40+09:00' }).reason, '不明');
});

test('sleepView は寝た後に取った利用率を「寝る前の値ではない」と断る', () => {
  const v = sleepView({ ...base, usageBefore: { ...base.usageBefore, capturedAt: '2026-12-10T19:30:00+09:00' } });
  assert.match(v.usageNote, /寝た後（2026-12-10 19:30）/);
  const w = sleepView({ ...base, usageBefore: { capturedAt: '2026-12-10T16:00:00+09:00', fiveHour: { usedPercentage: 12.5 } } });
  assert.equal(w.usage, '5 時間 12.5%・週 ?');
});
