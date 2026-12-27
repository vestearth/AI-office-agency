import { test } from 'node:test';
import assert from 'node:assert/strict';
import { windowKind, settle, claudeQuota, codexQuotaLine, grokQuota } from './quota';

const NOW = new Date('2026-01-05T10:30:00Z');
const FIVE = 1767625200; // 2026-01-05T15:00:00Z
const WEEK = 1768000000; // 2026-01-09T23:06:40Z

const snapshot = (over: Record<string, unknown> = {}) => ({
  version: 1, at: '2026-01-05T10:00:00Z',
  five_hour: { used_percentage: 68, resets_at: FIVE },
  seven_day: { used_percentage: 41, resets_at: WEEK },
  ...over,
});

const codexLine = (rateLimits: unknown, over: Record<string, unknown> = {}) => JSON.stringify({
  timestamp: '2026-01-05T10:00:00.000Z', type: 'event_msg',
  payload: { type: 'token_count', info: {}, rate_limits: rateLimits, ...over },
});

test('windowKind names a window by its length', () => {
  assert.deepEqual([300, 10080, 60, null].map(windowKind), ['five_hour', 'weekly', 'other', 'other']);
});

test('claude: no snapshot file means not set up', () => {
  const q = claudeQuota(undefined, NOW);
  assert.equal(q.state, 'not_set_up');
  assert.deepEqual(q.windows, []);
});

test('claude: both windows with reset times', () => {
  const q = claudeQuota(snapshot(), NOW);
  assert.equal(q.state, 'ok');
  assert.equal(q.readAt, '2026-01-05T10:00:00Z');
  assert.equal(q.detail, null);
  assert.deepEqual(q.windows, [
    { kind: 'five_hour', minutes: 300, usedPercent: 68, resetsAt: new Date(FIVE * 1000).toISOString(), reset: false },
    { kind: 'weekly', minutes: 10080, usedPercent: 41, resetsAt: new Date(WEEK * 1000).toISOString(), reset: false },
  ]);
});

test('claude: a missing window is left out', () => {
  const q = claudeQuota(snapshot({ five_hour: null }), NOW);
  assert.equal(q.state, 'ok');
  assert.deepEqual(q.windows.map(w => w.kind), ['weekly']);
  const none = claudeQuota(snapshot({ five_hour: null, seven_day: null }), NOW);
  assert.equal(none.state, 'ok');
  assert.deepEqual(none.windows, []);
});

test('claude: a window whose reset time has passed shows as reset with no percentage', () => {
  const q = claudeQuota(snapshot(), new Date('2026-01-05T16:00:00Z'));
  assert.deepEqual(q.windows[0], { kind: 'five_hour', minutes: 300, usedPercent: null, resetsAt: new Date(FIVE * 1000).toISOString(), reset: true });
  assert.equal(q.windows[1].reset, false);
});

test('claude: an unknown version is unreadable', () => {
  for (const bad of [snapshot({ version: 2 }), null, 'text', 5, [], {}, snapshot({ at: 7 })]) {
    assert.equal(claudeQuota(bad, NOW).state, 'unreadable');
  }
});

test('claude: a bad percentage drops the window and a bad reset time keeps it', () => {
  const q = claudeQuota(snapshot({ five_hour: { used_percentage: -3, resets_at: FIVE }, seven_day: { used_percentage: 12.5, resets_at: 'x' } }), NOW);
  assert.deepEqual(q.windows, [{ kind: 'weekly', minutes: 10080, usedPercent: 12.5, resetsAt: null, reset: false }]);
});

test('settle leaves a window without a reset time alone', () => {
  const w = { kind: 'weekly' as const, minutes: 10080, usedPercent: 50, resetsAt: null, reset: false };
  assert.deepEqual(settle(w, NOW), w);
});

test('codex: names windows by their length, not their position', () => {
  const r = codexQuotaLine(codexLine({
    primary: { used_percent: 42.5, window_minutes: 10080, resets_at: FIVE },
    secondary: { used_percent: 35, window_minutes: 300, resets_at: WEEK },
    plan_type: 'plus',
  }));
  assert.ok(r);
  assert.equal(r.at, '2026-01-05T10:00:00.000Z');
  assert.equal(r.quota.state, 'ok');
  assert.equal(r.quota.plan, 'plus');
  assert.equal(r.quota.readAt, r.at);
  assert.deepEqual(r.quota.windows.map(w => [w.kind, w.usedPercent]), [['weekly', 42.5], ['five_hour', 35]]);
  assert.equal(r.quota.windows[0].resetsAt, new Date(FIVE * 1000).toISOString());
});

test('codex: a token_count line without rate_limits gives nothing', () => {
  assert.equal(codexQuotaLine(JSON.stringify({ timestamp: 't', type: 'event_msg', payload: { type: 'token_count', info: {} } })), null);
  assert.equal(codexQuotaLine(codexLine(null)), null);
  assert.equal(codexQuotaLine(JSON.stringify({ timestamp: 't', type: 'event_msg', payload: { type: 'other', rate_limits: {} } })), null);
  assert.equal(codexQuotaLine(JSON.stringify({ timestamp: 't', type: 'response_item', payload: { type: 'token_count', rate_limits: {} } })), null);
  assert.equal(codexQuotaLine('not json'), null);
  assert.equal(codexQuotaLine('null'), null);
});

test('codex: a null window is skipped and a missing length is other', () => {
  const r = codexQuotaLine(codexLine({ primary: { used_percent: 10, resets_at: FIVE }, secondary: null }));
  assert.ok(r);
  assert.equal(r.quota.plan, null);
  assert.deepEqual(r.quota.windows.map(w => [w.kind, w.minutes]), [['other', null]]);
});

const GROK = 'Plan: Premium\nWeekly limit: 39%\nNext reset: December 29, 11:46\n';
const GROK_NOW = new Date(2026, 11, 28, 9, 0);

test('grok: plan, weekly percent and reset date', () => {
  const q = grokQuota({ ok: true, text: GROK }, GROK_NOW);
  assert.equal(q.state, 'ok');
  assert.equal(q.plan, 'Premium');
  assert.equal(q.readAt, GROK_NOW.toISOString());
  assert.deepEqual(q.windows, [{ kind: 'weekly', minutes: 10080, usedPercent: 39, resetsAt: new Date(2026, 11, 29, 11, 46).toISOString(), reset: false }]);
});

test('grok: a reset date in January read in late December belongs to next year', () => {
  const q = grokQuota({ ok: true, text: 'Plan: Premium\nWeekly limit: 39%\nNext reset: January 3, 08:05\n' }, GROK_NOW);
  assert.equal(q.windows[0].resetsAt, new Date(2027, 0, 3, 8, 5).toISOString());
});

test('grok: a percentage with no reset line still shows', () => {
  const q = grokQuota({ ok: true, text: 'Plan: Premium\nWeekly limit: 39%\n' }, GROK_NOW);
  assert.equal(q.state, 'ok');
  assert.deepEqual(q.windows, [{ kind: 'weekly', minutes: 10080, usedPercent: 39, resetsAt: null, reset: false }]);
  const bad = grokQuota({ ok: true, text: 'Weekly limit: 39%\nNext reset: Smarch 3, 08:05\n' }, GROK_NOW);
  assert.equal(bad.windows[0].resetsAt, null);
  const impossible = grokQuota({ ok: true, text: 'Weekly limit: 39%\nNext reset: February 31, 08:05\n' }, GROK_NOW);
  assert.equal(impossible.windows[0].resetsAt, null);
  assert.equal(bad.plan, null);
});

test('grok: a sign-in message is unreadable and its text is the detail', () => {
  const q = grokQuota({ ok: true, text: '  Please sign in with grok login.\n' }, GROK_NOW);
  assert.equal(q.state, 'unreadable');
  assert.equal(q.detail, 'Please sign in with grok login.');
  assert.deepEqual(q.windows, []);
});

test('grok: an unknown message is unreadable and keeps at most 200 characters', () => {
  const q = grokQuota({ ok: true, text: 'x'.repeat(500) }, GROK_NOW);
  assert.equal(q.state, 'unreadable');
  assert.equal(q.detail, 'x'.repeat(200));
});

test('grok: a failed command is unreadable', () => {
  const q = grokQuota({ ok: false, text: GROK }, GROK_NOW);
  assert.equal(q.state, 'unreadable');
  assert.equal(q.detail, GROK.trim());
  assert.equal(grokQuota({ ok: false, text: '' }, GROK_NOW).detail, '');
});
