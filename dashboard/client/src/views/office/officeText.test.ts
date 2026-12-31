import { describe, expect, it } from 'vitest'
import { BACK, EMPTY_COLUMN, LOAD_FAILED, NO_SCENE, HEAD_TOOLS, OPEN_TASK, RETRY, SOURCE_NOTE, TAB_LABEL, generatedLine, groupHead, idleLine, movedLine, restLine, toolLastLine, robotLine, roomOpenLine, roomTitle, toolPlaceLine } from './officeText'

describe('office text', () => {
  it('fixed labels are the designed words', () => {
    expect(TAB_LABEL).toBe('3D Office (ใหม่)')
    expect(BACK).toBe('ดูทั้งออฟฟิศ')
    expect(OPEN_TASK).toBe('เปิดรายละเอียดงาน')
    expect(SOURCE_NOTE).toBe('จากบันทึกล่าสุด ไม่ใช่จอสด')
    expect(RETRY).toBe('ลองใหม่')
    expect(EMPTY_COLUMN).toBe('ไม่มี')
    expect(HEAD_TOOLS).toBe('AI ในออฟฟิศ')
    expect(NO_SCENE.length).toBeGreaterThan(0)
    expect(LOAD_FAILED.length).toBeGreaterThan(0)
  })

  it('room titles: an unfiled room reads ไม่มีโปรเจกต์, others read their name', () => {
    expect(roomTitle({ key: 'TASK', unfiled: true })).toBe('ไม่มีโปรเจกต์')
    expect(roomTitle({ key: 'Alpha', unfiled: false })).toBe('Alpha')
  })

  it('open lines count the open tasks, or say none', () => {
    expect(roomOpenLine(3)).toBe('เปิดอยู่ 3 งาน')
    expect(roomOpenLine(0)).toBe('ไม่มีงานเปิด')
  })

  it('a tool placed in rooms lists each room with its task count', () => {
    const place = { tool: 'claude' as const, rooms: [{ key: 'Alpha', tasks: 2 }, { key: 'Beta', tasks: 1 }], latest: null }
    expect(toolPlaceLine(place, (k) => k)).toBe('Alpha 2 งาน · Beta 1 งาน')
    expect(toolPlaceLine(place, (k) => `[${k}]`)).toBe('[Alpha] 2 งาน · [Beta] 1 งาน')
  })

  it('a tool with no room reads อยู่จุดพัก ไม่มีงานเปิด', () => {
    expect(toolPlaceLine({ tool: 'grok', rooms: [], latest: null }, (k) => k)).toBe('อยู่จุดพัก ไม่มีงานเปิด')
  })

  it('the robot line names the tool, the room, the task and its group', () => {
    const line = robotLine('codex', 'Alpha', 'AL-2', 'work')
    for (const part of ['Codex', 'Alpha', 'AL-2', 'กำลังทำ']) expect(line).toContain(part)
  })

  it('who moved last is shown with its label and the time in the office zone', () => {
    expect(movedLine('claude', '2026-01-05T14:30:00.000Z', 'UTC')).toBe('Claude Code ขยับล่าสุดเมื่อ 5 ม.ค. 14:30')
    expect(movedLine('claude', '2026-01-05T14:30:00.000Z', 'Asia/Bangkok')).toBe('Claude Code ขยับล่าสุดเมื่อ 5 ม.ค. 21:30')
    expect(movedLine('grok', '2026-03-31T20:00:00.000Z', 'Asia/Bangkok')).toBe('Grok Build ขยับล่าสุดเมื่อ 1 เม.ย. 03:00')
  })

  it('a name outside the roster is shown as given', () => {
    expect(movedLine('antigravity', '2026-01-05T14:30:00.000Z', 'UTC')).toBe('antigravity ขยับล่าสุดเมื่อ 5 ม.ค. 14:30')
  })

  it('no mover, no time or an unreadable time reads as no record', () => {
    const none = 'ไม่มีบันทึกว่า AI ตัวไหนขยับ'
    expect(movedLine(null, '2026-01-05T14:30:00.000Z', 'UTC')).toBe(none)
    expect(movedLine('claude', null, 'UTC')).toBe(none)
    expect(movedLine('claude', 'not a time', 'UTC')).toBe(none)
    expect(movedLine('claude', '2026-01-05T14:30:00.000Z', 'Not/AZone')).toBe(none)
  })

  it('the page-only lines compose the shared date and day helpers', () => {
    expect(restLine('grok')).toBe('Grok Build อยู่จุดพัก ไม่มีงานเปิด')
    expect(groupHead('you', 2)).toBe('รอคุณ 2 งาน')
    expect(toolLastLine('AL-3', '2026-01-04T05:00:00.000Z', 'UTC')).toBe('งานล่าสุด AL-3 · 4 ม.ค.')
    expect(idleLine(null)).toBe('ไม่มีบันทึกเวลาของงานนี้')
    expect(idleLine(0)).toBe('มีความเคลื่อนไหววันนี้')
    expect(idleLine(5)).toBe('เงียบมา 5 วัน')
  })

  it('the source line gives the day and the time in the office zone', () => {
    expect(generatedLine('2026-01-04T07:30:00.000Z', 'Asia/Bangkok')).toBe('ข้อมูล ณ 4 ม.ค. 14:30')
    expect(generatedLine('2026-01-31T18:05:00.000Z', 'Asia/Bangkok')).toBe('ข้อมูล ณ 1 ก.พ. 01:05')
  })

  it('a source time that cannot be read is shown as given', () => {
    expect(generatedLine('not a time', 'Asia/Bangkok')).toBe('ข้อมูล ณ not a time')
    expect(generatedLine('2026-01-04T07:30:00.000Z', 'Not/AZone')).toBe('ข้อมูล ณ 2026-01-04T07:30:00.000Z')
  })
})
