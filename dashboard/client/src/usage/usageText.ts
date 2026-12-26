import type { QuotaState, QuotaWindow, UsageTool } from '../../../shared/usage';
import { formatTokens } from './usageState';

export const TOOL_LABEL: Record<UsageTool, string> = { claude: 'Claude Code', codex: 'Codex', grok: 'Grok Build' };
export const WINDOW_LABEL = { five_hour: '5 ชม.', weekly: 'สัปดาห์' } as const;

/** Whole days when the length divides evenly, otherwise hours with at most one decimal. */
export function windowLabel(w: QuotaWindow): string {
  if (w.kind === 'five_hour' || w.kind === 'weekly') return WINDOW_LABEL[w.kind];
  if (w.minutes === null) return 'ช่วงอื่น';
  if (w.minutes >= 1440 && w.minutes % 1440 === 0) return `${w.minutes / 1440} วัน`;
  return `${String(Math.round((w.minutes / 60) * 10) / 10)} ชม.`;
}

export const QUOTA_STATE: Record<Exclude<QuotaState, 'ok'>, string> = {
  not_set_up: 'ยังไม่ได้เปิดการเก็บโควตา',
  not_installed: 'ไม่พบในเครื่องนี้',
  unreadable: 'อ่านโควตาไม่ได้',
};
/** Only Claude has a collection to turn on; the other tools have simply given no reading yet. */
export function quotaStateText(tool: UsageTool, state: Exclude<QuotaState, 'ok'>): string {
  return state === 'not_set_up' && tool !== 'claude' ? 'ยังไม่มีค่าโควตา' : QUOTA_STATE[state];
}
export const RESET_DONE = 'รีเซ็ตแล้ว รอค่าใหม่';

const MONTH = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];

function zoned(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return { year: part('year'), month: Number(part('month')), day: Number(part('day')), time: `${part('hour')}:${part('minute')}` };
}

/**
 * The time only on the same calendar day (in the office zone) as now, otherwise the date and time.
 * Empty when the time or the zone cannot be read: a throw while drawing would blank the card.
 */
export function resetText(iso: string, now: Date, timeZone: string): string {
  try {
    const at = zoned(new Date(iso), timeZone);
    const today = zoned(now, timeZone);
    if (at.year === today.year && at.month === today.month && at.day === today.day) return `รีเซ็ต ${at.time}`;
    return `รีเซ็ต ${at.day} ${MONTH[at.month - 1]} ${at.time}`;
  } catch {
    return '';
  }
}

export function readAgo(iso: string, now: Date): string {
  const minutes = Math.floor((now.getTime() - new Date(iso).getTime()) / 60_000);
  if (!(minutes >= 1)) return 'อ่านเมื่อครู่';
  if (minutes < 60) return `อ่านเมื่อ ${minutes} นาทีก่อน`;
  return `อ่านเมื่อ ${Math.floor(minutes / 60)} ชม. ก่อน`;
}

export const STALE = 'ค่าเก่า';
export const todayLine = (n: number): string => `วันนี้ ${formatTokens(n)} โทเคน`;
/** filesLeft 0 can mean the file list is still being built, so no count then. */
export const SCAN = (filesLeft: number): string => (filesLeft > 0 ? `กำลังอ่านบันทึกย้อนหลัง เหลือ ${filesLeft} ไฟล์` : 'กำลังอ่านบันทึกย้อนหลัง');
export const EMPTY_RANGE = 'ไม่มีการใช้ในช่วงนี้';
export const COST_NOTE = 'ประมาณจากราคา API ไม่ใช่ยอดเรียกเก็บ';
export const NO_PRICE = 'ไม่มีราคา';
export const PAGE_TITLE = 'การใช้ AI';
export const RANGE_LABEL: Record<7 | 30 | 90, string> = { 7: '7 วัน', 30: '30 วัน', 90: '90 วัน' };
export const CACHE_TOGGLE = 'แสดงส่วนที่อ่านจาก cache';
export const COLUMN = { model: 'รุ่น', input: 'input', cacheRead: 'อ่าน cache', cacheWrite: 'เขียน cache', output: 'output', cost: 'ค่าประมาณ' } as const;
export const LOAD_FAILED = 'โหลดการใช้ AI ไม่ได้';
export const RETRY = 'ลองใหม่';
export const RANGE_GROUP = 'ช่วงเวลา';
export const HOW_TO_ENABLE = 'วิธีเปิด';
export const ENABLE_WHERE = 'dashboard/README.md หัวข้อ "Turn on Claude quota collection"';
export const ENABLE_HINT = `${HOW_TO_ENABLE}: ${ENABLE_WHERE}`;
