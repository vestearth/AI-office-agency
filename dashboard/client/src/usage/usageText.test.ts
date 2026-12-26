import { describe, expect, it } from 'vitest';
import type { QuotaWindow } from '../../../shared/usage';
import { QUOTA_STATE, quotaStateText, readAgo, resetText, windowLabel, SCAN } from './usageText';

const TZ = 'Asia/Bangkok';
const win = (minutes: number | null): QuotaWindow => ({ kind: 'other', minutes, usedPercent: 10, resetsAt: null, reset: false });

describe('usage text', () => {
  it('reset on the same day shows the time only', () => {
    expect(resetText('2026-12-26T15:30:00+07:00', new Date('2026-12-26T08:00:00+07:00'), TZ)).toBe('รีเซ็ต 15:30');
  });

  it('reset on another day shows the date', () => {
    expect(resetText('2026-12-28T09:05:00+07:00', new Date('2026-12-26T08:00:00+07:00'), TZ)).toBe('รีเซ็ต 28 ธ.ค. 09:05');
  });

  it('reset follows the office zone, not UTC', () => {
    // 2026-12-26T18:30Z is already the 27th in Bangkok.
    expect(resetText('2026-12-26T18:30:00Z', new Date('2026-12-26T01:00:00Z'), TZ)).toBe('รีเซ็ต 27 ธ.ค. 01:30');
    expect(resetText('2026-12-26T18:30:00Z', new Date('2026-12-26T20:00:00Z'), TZ)).toBe('รีเซ็ต 01:30');
  });

  it('a time or a zone that cannot be read gives an empty text instead of throwing', () => {
    const now = new Date('2026-12-26T01:00:00Z');
    expect(resetText('not a time', now, TZ)).toBe('');
    expect(resetText('2026-12-26T18:30:00Z', now, 'No/Such_Zone')).toBe('');
  });

  it('read-ago switches to hours after 59 minutes', () => {
    const now = new Date('2026-12-26T12:00:00Z');
    expect(readAgo('2026-12-26T11:59:30Z', now)).toBe('อ่านเมื่อครู่');
    expect(readAgo('2026-12-26T11:01:00Z', now)).toBe('อ่านเมื่อ 59 นาทีก่อน');
    expect(readAgo('2026-12-26T11:00:00Z', now)).toBe('อ่านเมื่อ 1 ชม. ก่อน');
    expect(readAgo('2026-12-26T08:30:00Z', now)).toBe('อ่านเมื่อ 3 ชม. ก่อน');
    expect(readAgo('2026-12-26T12:05:00Z', now)).toBe('อ่านเมื่อครู่');
  });

  it('an unusual window is named by its length', () => {
    expect(windowLabel(win(1440))).toBe('1 วัน');
    expect(windowLabel(win(4320))).toBe('3 วัน');
    expect(windowLabel(win(180))).toBe('3 ชม.');
    expect(windowLabel(win(90))).toBe('1.5 ชม.');
    expect(windowLabel(win(null))).toBe('ช่วงอื่น');
    expect(windowLabel({ ...win(null), kind: 'five_hour' })).toBe('5 ชม.');
    expect(windowLabel({ ...win(null), kind: 'weekly' })).toBe('สัปดาห์');
  });

  it('only Claude has a collection to turn on; Codex and Grok just have no reading yet', () => {
    expect(quotaStateText('claude', 'not_set_up')).toBe('ยังไม่ได้เปิดการเก็บโควตา');
    expect(quotaStateText('codex', 'not_set_up')).toBe('ยังไม่มีค่าโควตา');
    expect(quotaStateText('grok', 'not_set_up')).toBe('ยังไม่มีค่าโควตา');
    expect(quotaStateText('codex', 'not_installed')).toBe(QUOTA_STATE.not_installed);
    expect(quotaStateText('grok', 'unreadable')).toBe(QUOTA_STATE.unreadable);
  });

  it('scan text omits the count while the file list is still being built', () => {
    expect(SCAN(0)).toBe('กำลังอ่านบันทึกย้อนหลัง');
    expect(SCAN(12)).toBe('กำลังอ่านบันทึกย้อนหลัง เหลือ 12 ไฟล์');
  });
});
