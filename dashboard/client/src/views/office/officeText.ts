// Every Thai string the new office page shows.
import type { HomeGroup } from '../../../../shared/home';
import { USAGE_TOOLS, type UsageTool } from '../../../../shared/usage';
import { GROUP_LABEL, daysText, dateText } from '../../home/homeText';
import { LOAD_FAILED as USAGE_LOAD_FAILED, TOOL_LABEL } from '../../usage/usageText';
import type { ToolPlace } from './officeModel';

export const TAB_LABEL = '3D Office (ใหม่)';
export const BACK = 'ดูทั้งออฟฟิศ';
export const OPEN_TASK = 'เปิดรายละเอียดงาน';
export const SOURCE_NOTE = 'จากบันทึกล่าสุด ไม่ใช่จอสด';
export const NO_SCENE = 'เบราว์เซอร์นี้แสดงภาพ 3 มิติไม่ได้ ดูรายการด้านข้างแทน';
export const LOAD_FAILED = 'โหลดข้อมูลออฟฟิศไม่ได้';
export const RETRY = 'ลองใหม่';
export const EMPTY_COLUMN = 'ไม่มี';
export const LOADING = 'กำลังโหลดข้อมูลออฟฟิศ';
export const PICK_PROMPT = 'เลือกห้องหรือหุ่น AI ทางซ้ายหรือในรายการ เพื่อดูว่ามีงานอะไรอยู่บ้าง';
export const HEAD_TOOLS = 'AI ในออฟฟิศ';
export const HEAD_ROOMS = 'ห้องของแต่ละโปรเจกต์';
export const HEAD_DETAIL = 'ที่เลือกอยู่';
export const ROBOT_TASKS_HEAD = 'งานในห้องนี้ที่ AI ตัวนี้ขยับล่าสุด';
export const USAGE_LOADING = 'กำลังอ่านโควตา';
export const USAGE_FAILED = USAGE_LOAD_FAILED;
export const NO_LAST_TASK = 'ยังไม่มีบันทึกงานล่าสุด';

const NO_RECORD = 'ไม่มีบันทึกว่า AI ตัวไหนขยับ';
const MONTH = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];

export function roomTitle(room: { key: string; unfiled: boolean }): string {
  return room.unfiled ? 'ไม่มีโปรเจกต์' : room.key;
}

export function roomOpenLine(open: number): string {
  return open > 0 ? `เปิดอยู่ ${open} งาน` : 'ไม่มีงานเปิด';
}

export function toolPlaceLine(place: ToolPlace, titleOf: (key: string) => string): string {
  if (place.rooms.length === 0) return 'อยู่จุดพัก ไม่มีงานเปิด';
  return place.rooms.map((r) => `${titleOf(r.key)} ${r.tasks} งาน`).join(' · ');
}

export function robotLine(tool: UsageTool, title: string, shortId: string, group: HomeGroup): string {
  return `${TOOL_LABEL[tool]} อยู่ในห้อง ${title} ขยับงาน ${shortId} ล่าสุด ตอนนี้งานนั้น${GROUP_LABEL[group]}`;
}

/** `5 ม.ค. 14:30` in the given zone; null when the time or the zone cannot be read. */
function momentText(at: string, timeZone: string): string | null {
  try {
    const date = new Date(at);
    if (Number.isNaN(date.getTime())) return null;
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date);
    const part = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
    return `${Number(part('day'))} ${MONTH[Number(part('month')) - 1]} ${part('hour')}:${part('minute')}`;
  } catch {
    return null;
  }
}

/** The absolute date and time in the office zone; no clock, so no "ago". */
export function movedLine(mover: string | null, at: string | null, timeZone: string): string {
  const moment = mover && at ? momentText(at, timeZone) : null;
  if (!mover || moment === null) return NO_RECORD;
  const name = (USAGE_TOOLS as readonly string[]).includes(mover) ? TOOL_LABEL[mover as UsageTool] : mover;
  return `${name} ขยับล่าสุดเมื่อ ${moment}`;
}

export const restLine = (tool: UsageTool): string => `${TOOL_LABEL[tool]} อยู่จุดพัก ไม่มีงานเปิด`;

export const groupHead = (group: HomeGroup, count: number): string => `${GROUP_LABEL[group]} ${count} งาน`;

/** The task a tool moved last, with the day it was moved, read in the office zone. */
export const toolLastLine = (shortId: string, at: string, timeZone: string): string => `งานล่าสุด ${shortId} · ${dateText(at, timeZone)}`;

export function idleLine(days: number | null): string {
  if (days === null) return 'ไม่มีบันทึกเวลาของงานนี้';
  return days === 0 ? 'มีความเคลื่อนไหววันนี้' : `เงียบมา ${daysText(days)}`;
}

/** When the data was loaded: the day and the time in the office zone. */
export const generatedLine = (at: string, timeZone: string): string => `ข้อมูล ณ ${momentText(at, timeZone) ?? at}`;
