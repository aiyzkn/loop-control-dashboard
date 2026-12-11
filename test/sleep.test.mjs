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

test('sleepStateView: スリープ中・予定・予定を過ぎた・起きた後', async () => {
  const { sleepStateView } = await import('../parse.js');
  const now = Date.parse('2026-12-12T10:00:00+09:00');
  assert.equal(sleepStateView({}, now), null);
  const s = sleepStateView({ sleepState: { state: 'sleeping', since: '2026-12-12T09:30:00+09:00', via: 'sleep-prompt' } }, now);
  assert.equal(s.kind, 'sleeping');
  assert.equal(s.text, 'スリープ中（2026-12-12 09:30 から）');
  // 戻った記録（lastSleep.wokeAt）が入った時刻より後なら、もう起きている
  assert.equal(sleepStateView({ sleepState: { state: 'sleeping', since: '2026-12-12T09:30:00+09:00' }, lastSleep: { sleptAt: '2026-12-12T09:30:05+09:00', wokeAt: '2026-12-12T09:55:00+09:00' } }, now), null);
  // 前のスリープの記録（入る前に戻ったもの）なら、まだスリープ中
  assert.equal(sleepStateView({ sleepState: { state: 'sleeping', since: '2026-12-12T09:30:00+09:00' }, lastSleep: { sleptAt: '2026-12-11T21:00:00+09:00', wokeAt: '2026-12-11T23:00:00+09:00' } }, now).kind, 'sleeping');
  assert.equal(sleepStateView({ sleepState: { state: 'pending', plannedAt: '2026-12-12T10:02:00+09:00' } }, now).text, 'スリープの予定 2026-12-12 10:02');
  assert.match(sleepStateView({ sleepState: { state: 'pending', plannedAt: '2026-12-12T09:50:00+09:00' } }, now).text, /予定を過ぎた/);
  assert.match(sleepStateView({ sleepState: { state: 'pending' } }, now).text, /自動ではスリープしない/);
});

test('nextWakeView: 先の時刻だけ。タスク名を日本語にする', async () => {
  const { nextWakeView } = await import('../parse.js');
  const now = Date.parse('2026-12-12T10:00:00+09:00');
  assert.equal(nextWakeView({}, now), null);
  assert.equal(nextWakeView({ nextWake: { at: '2026-12-12T09:00:00+09:00', task: 'AutoLoopKickCheck' } }, now), null);
  const v = nextWakeView({ nextWake: { at: '2026-12-12T15:00:00+09:00', task: 'AutoLoopKickCheck' } }, now);
  assert.equal(v.label, '確認の復帰');
  assert.equal(nextWakeView({ nextWake: { at: '2026-12-12T15:00:00+09:00', task: 'ClaudeAutoResumeGlobal-Wake' } }, now).label, '上限の解除の復帰');
});
