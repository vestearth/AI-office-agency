/**
 * The office's time zone. status.yaml dates (created_at, completed_at, updated_at) are written as
 * local dates, so a bare date means local midnight and days are bucketed by local date; in UTC a run
 * opened after Bangkok midnight was "in the future" until 07:00 and the last bar lagged a day.
 */
const DEFAULT_TZ = 'Asia/Bangkok';
/** True when Intl knows the zone. */
export function isTimeZone(zone: string): boolean {
  try { new Intl.DateTimeFormat('en-US', { timeZone: zone }); return true; } catch { return false; }
}
const formats = (zone: string) => ({
  day: new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }),
  parts: new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }),
});
let currentZone = DEFAULT_TZ;
let { day: dayFormat, parts: partsFormat } = formats(currentZone);

/**
 * Sets the zone used from now on: OFFICE_TZ, else the zone from the settings file, else Asia/Bangkok;
 * a zone Intl does not know is skipped. Returns the zone in use.
 */
export function setOfficeTimeZone(zone: string | null): string {
  currentZone = [process.env.OFFICE_TZ, zone, DEFAULT_TZ].find((z): z is string => !!z && isTimeZone(z)) as string;
  ({ day: dayFormat, parts: partsFormat } = formats(currentZone));
  return currentZone;
}
export function officeTimeZone(): string { return currentZone; }
setOfficeTimeZone(null);
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** Office-local wall clock minus UTC at instant t. */
function tzOffsetMs(t: number): number {
  const p = Object.fromEntries(partsFormat.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(t / 1000) * 1000;
}

/** "YYYY-MM-DD" in the office's time zone. */
export function localDay(t: number): string {
  return dayFormat.format(new Date(t));
}

/**
 * A status.yaml date or timestamp as epoch ms; a bare date is midnight in the office's time zone.
 * A bare date that is not a calendar day is NaN, as on the client.
 */
export function officeMs(value: string | null | undefined): number {
  if (!value) return NaN;
  if (DATE_ONLY.test(value)) {
    const utcMidnight = Date.parse(`${value}T00:00:00Z`);
    // Date.parse refuses 2026-13-01 but rolls 2026-02-30 over to March 2.
    if (!Number.isFinite(utcMidnight) || new Date(utcMidnight).toISOString().slice(0, 10) !== value) return NaN;
    return utcMidnight - tzOffsetMs(utcMidnight);
  }
  return Date.parse(value);
}

/** The local day a date-only or timestamp field falls on. */
export function dayOf(value: string | undefined): string | undefined {
  if (!value) return undefined;
  if (DATE_ONLY.test(value)) return value;
  const t = Date.parse(value);
  return Number.isFinite(t) ? localDay(t) : undefined;
}

/** Whole office calendar days from the day of fromMs to the day of toMs (the same day is 0). */
export function daysBetween(fromMs: number, toMs: number): number {
  return Math.round((Date.parse(`${localDay(toMs)}T00:00:00Z`) - Date.parse(`${localDay(fromMs)}T00:00:00Z`)) / 86400000);
}

/** YYYY-MM-DD plus n calendar days; independent of the machine's own time zone. */
export function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
}

/** The Monday of the week the day falls in (a week runs Monday to Sunday). */
export function mondayOf(day: string): string {
  const weekday = new Date(Date.parse(`${day}T00:00:00Z`)).getUTCDay();
  return addDays(day, -((weekday + 6) % 7));
}
