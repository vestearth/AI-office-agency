import type { QuotaWindow, QuotaWindowKind, ToolQuota } from '@shared/usage';

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** A percentage may be fractional or above 100; anything missing, negative or not finite is not a reading. */
function percent(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null;
}

/** Unix seconds to an ISO time; anything that is not a positive finite number is no reset time. */
function unixSecondsToIso(v: unknown): string | null {
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) return null;
  const d = new Date(v * 1000);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

const quota = (over: Partial<ToolQuota>): ToolQuota => ({ state: 'ok', plan: null, readAt: null, windows: [], detail: null, ...over });

export function windowKind(minutes: number | null): QuotaWindowKind {
  if (minutes === 300) return 'five_hour';
  if (minutes === 10080) return 'weekly';
  return 'other';
}

/** A window whose reset time has passed has no current reading: show it as reset. */
export function settle(w: QuotaWindow, now: Date): QuotaWindow {
  if (w.resetsAt === null) return w;
  const at = Date.parse(w.resetsAt);
  if (Number.isNaN(at) || at > now.getTime()) return w;
  return { ...w, usedPercent: null, reset: true };
}

function claudeWindow(raw: unknown, kind: QuotaWindowKind, minutes: number, now: Date): QuotaWindow | null {
  if (!isRecord(raw)) return null;
  const usedPercent = percent(raw.used_percentage);
  if (usedPercent === null) return null;
  return settle({ kind, minutes, usedPercent, resetsAt: unixSecondsToIso(raw.resets_at), reset: false }, now);
}

export function claudeQuota(snapshot: unknown, now: Date): ToolQuota {
  if (snapshot === undefined) return quota({ state: 'not_set_up' });
  if (!isRecord(snapshot) || snapshot.version !== 1 || typeof snapshot.at !== 'string') return quota({ state: 'unreadable' });
  const windows = [
    claudeWindow(snapshot.five_hour, 'five_hour', 300, now),
    claudeWindow(snapshot.seven_day, 'weekly', 10080, now),
  ].filter((w): w is QuotaWindow => w !== null);
  return quota({ readAt: snapshot.at, windows });
}

function codexWindow(raw: unknown): QuotaWindow | null {
  if (!isRecord(raw)) return null;
  const usedPercent = percent(raw.used_percent);
  if (usedPercent === null) return null;
  const m = raw.window_minutes;
  const minutes = typeof m === 'number' && Number.isFinite(m) && m > 0 ? m : null;
  return { kind: windowKind(minutes), minutes, usedPercent, resetsAt: unixSecondsToIso(raw.resets_at), reset: false };
}

/** One Codex log line; null unless it is a token_count event that carries a quota reading. Not settled here. */
export function codexQuotaLine(line: string): { at: string; quota: ToolQuota } | null {
  if (!line.includes('token_count')) return null;
  let obj: unknown;
  try { obj = JSON.parse(line); } catch { return null; }
  if (!isRecord(obj) || obj.type !== 'event_msg' || typeof obj.timestamp !== 'string') return null;
  const payload = obj.payload;
  if (!isRecord(payload) || payload.type !== 'token_count' || !isRecord(payload.rate_limits)) return null;
  const rl = payload.rate_limits;
  const windows = [codexWindow(rl.primary), codexWindow(rl.secondary)].filter((w): w is QuotaWindow => w !== null);
  const plan = typeof rl.plan_type === 'string' && rl.plan_type !== '' ? rl.plan_type : null;
  return { at: obj.timestamp, quota: quota({ plan, readAt: obj.timestamp, windows }) };
}

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const DAY_MS = 86_400_000;

/** "December 29, 11:46": local time of this machine, no year. More than a day before now means next year. */
function grokReset(text: string, now: Date): string | null {
  const m = /^Next reset:\s*([A-Za-z]+)\s+(\d{1,2}),\s*(\d{1,2}):(\d{2})\s*$/m.exec(text);
  if (!m) return null;
  const month = MONTHS.indexOf(m[1].toLowerCase());
  const day = Number(m[2]), hour = Number(m[3]), minute = Number(m[4]);
  if (month < 0 || hour > 23 || minute > 59) return null;
  const build = (year: number): Date | null => {
    const d = new Date(year, month, day, hour, minute);
    return d.getMonth() === month && d.getDate() === day ? d : null;
  };
  let d = build(now.getFullYear());
  if (d && d.getTime() < now.getTime() - DAY_MS) d = build(now.getFullYear() + 1);
  return d ? d.toISOString() : null;
}

export function grokQuota(result: { ok: boolean; text: string }, now: Date): ToolQuota {
  const text = typeof result.text === 'string' ? result.text : '';
  const weekly = /^Weekly limit:\s*(\d+(?:\.\d+)?)\s*%/m.exec(text);
  if (!result.ok || !weekly) return quota({ state: 'unreadable', detail: text.trim().slice(0, 200) });
  const plan = /^Plan:[ \t]*(.+?)[ \t]*$/m.exec(text)?.[1] ?? null;
  const window = settle({ kind: 'weekly', minutes: 10080, usedPercent: Number(weekly[1]), resetsAt: grokReset(text, now), reset: false }, now);
  return quota({ plan, readAt: now.toISOString(), windows: [window] });
}
