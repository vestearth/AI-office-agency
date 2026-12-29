import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type {
  AgentAction,
  ApplyDecisionResponse,
  HomeActionResponse,
  HomeGroup,
  HomeQuestion,
  HomeQuestionKind,
  HomeReasonCode,
  HomeTask,
} from '../../../shared/home'
import { HOME_GROUPS } from '../../../shared/home'
import { WAIT_KINDS } from '../../../shared/waitKinds'
import {
  BUSY_BADGE,
  BUSY_NOTE,
  BUTTON,
  COUNT_LABEL,
  DAYS_LEGEND,
  DAYS_TITLE,
  DIALOG,
  REVIEW_MISSING,
  REVIEW_LOAD_FAILED,
  DECISION_NOT_APPLIED,
  DIALOG_CHANGED,
  DIALOG_CHANGED_TASK,
  CHANGED_WHILE_WAITING,
  quoteRaw,
  EMPTY,
  FRAME_LABEL,
  GROUP_LABEL,
  LOAD,
  PAGE_LABEL,
  MENU_LABEL,
  agentFoot,
  agentMoveText,
  agentSummaryText,
  attentionLine,
  closedHitText,
  confirmText,
  countSub,
  dateText,
  dayCellText,
  daysText,
  idleText,
  rowReachText,
  decisionText,
  dueLine,
  errorText,
  noQuestionsText,
  questionMeta,
  questionText,
  reachLine,
  reachShort,
  searchCountText,
  reasonText,
  resultText,
  waitText,
} from './homeText'

const REASON_CODES: HomeReasonCode[] = [
  'hold', 'operator', 'prod_round', 'check_due', 'reached', 'wait', 'blocked_on', 'review_wait',
  'prod_round_granted', 'answer_recorded', 'answered', 'review_ready', 'grant', 'active', 'quiet',
]

function task(over: Partial<HomeTask> = {}): HomeTask {
  return {
    taskId: 'TASK-AL-012', shortId: 'AL-012', title: 'Alpha thing', project: 'Alpha',
    group: 'you', rule: 1, reason: { code: 'operator' }, idleDays: 3, unreadable: false, busy: false,
    answered: { answer: 'yes', by: 'Dana', at: '2026-12-20T03:00:00Z' },
    hold: { reason: 'waiting for budget', by: 'Dana', at: '2026-12-19T03:00:00Z' },
    checkAfter: { at: '2026-12-28', what: 'look at the rollout', due: false },
    reach: {
      state: 'reached', destination: 'main', repos: ['svc-a'], detail: '', fetchedAt: null,
      sources: { recorded: 2, pulls: 1, named: 0 },
    },
    ...over,
  }
}

function question(over: Partial<HomeQuestion> = {}): HomeQuestion {
  return {
    id: 'TASK-AL-012', kind: 'general', project: 'Alpha', taskIds: ['TASK-AL-012'], waitingDays: 4,
    text: null, detail: null, textFrom: null, grantTargets: [], due: null, alsoWaits: [], ...over,
  }
}

const SYSTEM_WORDS = /[a-z]+_[a-z]+/
const TZ = 'Asia/Bangkok'
const rt = (t: HomeTask): string => reasonText(t, TZ)
const dl = (due: { at: string; what: string }): string => dueLine(due, TZ)
const ct = (kind: Parameters<typeof confirmText>[0], ids: string[], extra: { until?: string; hadDate?: string }): string =>
  confirmText(kind, ids, { ...extra, timeZone: TZ })
const shortOf = (id: string): string => id.replace('TASK-', '')

describe('fixed labels', () => {
  it('names every group once, and every count card', () => {
    for (const g of HOME_GROUPS) {
      expect(GROUP_LABEL[g]).not.toBe('')
      expect(COUNT_LABEL[g]).not.toBe('')
    }
    expect(GROUP_LABEL.close).toBe('เสร็จแล้ว รอปิด')
    expect(COUNT_LABEL.close).toBe('เสร็จ รอปิด')
    expect(COUNT_LABEL.hold).toBe(GROUP_LABEL.hold)
    expect(COUNT_LABEL.quiet).toBe(GROUP_LABEL.quiet)
  })

  it('gives the frame an accessible name for its menu and its count cards', () => {
    expect(FRAME_LABEL.menu).not.toBe('')
    expect(FRAME_LABEL.counts).not.toBe('')
  })

  it('carries the fixed copy verbatim', () => {
    expect(MENU_LABEL.release).toBe('ขึ้น prod')
    expect(MENU_LABEL['all-tasks']).toBe('งานทั้งหมด')
    expect(BUTTON.grant).toBe('ให้สิทธิ์')
    expect(BUTTON.cancel).toBe('ยกเลิก')
    expect(BUSY_NOTE).toBe('มี AI กำลังทำงานนี้อยู่ ตอบได้เมื่อหยุดแล้ว')
    expect(EMPTY.project).toBe('โปรเจกต์นี้ไม่มีงานเปิด')
    expect(LOAD.failed).toBe('โหลดหน้าแรกไม่ได้')
    expect(DAYS_TITLE).toBe('งานเปิดและปิดรายวัน 12 สัปดาห์')
  })
})

describe('reasonText', () => {
  it('every reason code has a sentence, with no system words', () => {
    for (const code of REASON_CODES) {
      const reasons = code === 'wait'
        ? WAIT_KINDS.map((waitKind) => ({ code, waitKind }))
        : [{ code, ref: 'TASK-AL-001', gate: 'stg', waitKind: undefined }]
      for (const reason of reasons) {
        const text = rt(task({ reason }))
        expect(text, code).not.toBe('')
        expect(text, code).not.toMatch(SYSTEM_WORDS)
        expect(text.toLowerCase(), code).not.toContain('gate')
      }
    }
  })

  it('fills the sentences from the task', () => {
    expect(rt(task({ reason: { code: 'hold' } }))).toBe('คุณสั่งพักไว้: waiting for budget (ดูอีกครั้ง 28 ธ.ค.)')
    expect(rt(task({ reason: { code: 'hold' }, checkAfter: undefined }))).toBe('คุณสั่งพักไว้: waiting for budget')
    expect(rt(task({ reason: { code: 'check_due' } }))).toBe('ถึงวันที่นัดไว้แล้ว: look at the rollout')
    expect(rt(task({ reason: { code: 'reached' } }))).toBe('โค้ดถึง main แล้ว รอปิดงาน')
    expect(rt(task({ reason: { code: 'blocked_on', ref: 'TASK-AL-001' } }))).toBe('รอ AL-001 เสร็จก่อน')
    expect(rt(task({ reason: { code: 'wait', waitKind: 'qa' } }))).toBe('รอ QA ตรวจ')
    expect(rt(task({ reason: { code: 'wait', waitKind: 'aws_permission' } }))).toBe('รอสิทธิ์ AWS')
    expect(rt(task({ reason: { code: 'wait', waitKind: 'external' } }))).toBe('รอคนนอกทีม')
    expect(rt(task({ reason: { code: 'wait', waitKind: 'prod_run' } }))).toBe('รอรอบ prod')
    expect(rt(task({ reason: { code: 'wait', waitKind: 'operator_decision' } }))).toBe('รอคนอื่น')
    expect(rt(task({ reason: { code: 'answered' } }))).toBe('คุณตอบแล้ว (20 ธ.ค.) รอคนหยิบไปทำต่อ')
    expect(rt(task({ reason: { code: 'active' }, idleDays: 0 }))).toBe('เคลื่อนไหวล่าสุด วันนี้')
    expect(rt(task({ reason: { code: 'active' }, idleDays: 2 }))).toBe('เคลื่อนไหวล่าสุด 2 วัน')
    expect(rt(task({ reason: { code: 'quiet' }, idleDays: 21 }))).toBe('ไม่มีความเคลื่อนไหว 21 วัน')
  })

  it('writes dates in the timezone it is given', () => {
    const t = task({ reason: { code: 'answered' }, answered: { answer: 'yes', by: 'Dana', at: '2026-12-20T20:00:00Z' } })
    expect(reasonText(t, 'Asia/Bangkok')).toBe('คุณตอบแล้ว (21 ธ.ค.) รอคนหยิบไปทำต่อ')
    expect(reasonText(t, 'UTC')).toBe('คุณตอบแล้ว (20 ธ.ค.) รอคนหยิบไปทำต่อ')
  })

  it('the same instant near midnight is a different date in different zones', () => {
    const t = task({ reason: { code: 'answered' }, answered: { answer: 'yes', by: 'Dana', at: '2026-12-20T20:00:00Z' } })
    expect(reasonText(t, 'Asia/Bangkok')).toContain('(21 ธ.ค.)')
    expect(reasonText(t, 'America/Los_Angeles')).toContain('(20 ธ.ค.)')
  })

  it('the source holds no time zone name', () => {
    const source = readFileSync(fileURLToPath(new URL('./homeText.ts', import.meta.url)), 'utf8')
    expect(source).not.toMatch(/[A-Z][a-z]+\/[A-Z][A-Za-z_]+/)
  })

  it('an unreadable task says so whatever its reason code', () => {
    for (const code of REASON_CODES) {
      expect(rt(task({ unreadable: true, reason: { code } }))).toBe('อ่านไฟล์งานไม่ได้ เปิดงานเต็มเพื่อดู')
    }
  })
})

describe('questions', () => {
  const KINDS: HomeQuestionKind[] = ['grant', 'review', 'check_due', 'general', 'prod_round_no_train']
  const one = [task()]
  const three = [task({ taskId: 'TASK-AL-001', shortId: 'AL-001' }), task({ taskId: 'TASK-AL-002', shortId: 'AL-002' }), task()]

  it('a question with no recorded text never comes back blank', () => {
    for (const kind of KINDS) {
      for (const [ids, tasks] of [[['TASK-AL-012'], one], [['TASK-AL-001', 'TASK-AL-002', 'TASK-AL-012'], three]] as const) {
        for (const id of ['TASK-AL-012', 'prod:Alpha']) {
          const out = questionText(question({ kind, id, taskIds: [...ids] }), tasks)
          expect(out.text.trim(), `${kind} ${id}`).not.toBe('')
          expect(out.recorded).toBe(false)
          expect(out.detail).toBeNull()
          expect(out.text.toLowerCase()).not.toContain('gate')
        }
      }
    }
  })

  it('uses the recorded text and detail exactly when there is one', () => {
    const out = questionText(question({ text: 'Ship it?', detail: 'Only the API' }), one)
    expect(out).toEqual({ text: 'Ship it?', detail: 'Only the API', recorded: true })
  })

  it('composes the fallback sentence for each kind', () => {
    expect(questionText(question({ kind: 'grant', id: 'prod:Alpha', taskIds: ['TASK-AL-001', 'TASK-AL-002', 'TASK-AL-012'] }), three).text)
      .toBe('อนุมัติรอบ prod ของ Alpha ไหม (3 งานรออยู่)')
    expect(questionText(question({ kind: 'grant' }), one).text).toBe('ให้สิทธิ์กับ AL-012 ไหม')
    expect(questionText(question({ kind: 'review' }), one).text).toBe('ผลรีวิวของ AL-012 พร้อมแล้ว จะตัดสินว่าอย่างไร')
    expect(questionText(question({ kind: 'check_due' }), one).text).toBe('ถึงวันที่นัดไว้ของ AL-012 แล้ว จะทำต่อหรือเลื่อน')
    expect(questionText(question({ kind: 'general' }), one).text)
      .toBe('AL-012 รอคำตอบจากคุณ แต่ไม่มีคำถามบันทึกไว้ เปิดงานเพื่อดูรายละเอียด')
    expect(questionText(question({ kind: 'general', taskIds: ['a', 'b'] }), three).text)
      .toBe('2 งานรอคำตอบเดียวกันจากคุณ แต่ไม่มีคำถามบันทึกไว้')
    expect(questionText(question({ kind: 'prod_round_no_train', taskIds: ['a', 'b'] }), three).text)
      .toBe('2 งานของ Alpha รอรอบ prod แต่ยังไม่มีชุดปล่อยที่ขอสิทธิ์ขึ้น prod')
  })

  it('still names the task when its row is missing from the list', () => {
    expect(questionText(question({ kind: 'review', taskIds: ['TASK-AL-099'] }), one).text)
      .toBe('ผลรีวิวของ AL-099 พร้อมแล้ว จะตัดสินว่าอย่างไร')
  })

  it('writes the meta line and the due line', () => {
    expect(questionMeta(question(), one)).toBe('Alpha · AL-012 · รอ 4 วัน')
    expect(questionMeta(question({ taskIds: ['a', 'b'], waitingDays: 0 }), three)).toBe('Alpha · 2 งาน · เริ่มรอวันนี้')
    expect(dl({ at: '2026-12-25', what: 'look again' })).toBe('ถึงวันที่นัดไว้แล้ว (25 ธ.ค.): look again')
  })
})

describe('counts and days', () => {
  it('days read as today or a count', () => {
    expect(daysText(0)).toBe('วันนี้')
    expect(daysText(5)).toBe('5 วัน')
  })

  it('the you card counts questions and says how many tasks', () => {
    expect(countSub('you', 7, 12)).toBe('7 งาน ค้างนานสุด 12 วัน')
    expect(countSub('work', 0, null)).toBe('ไม่มีงาน')
    expect(countSub('work', 3, 4)).toBe('ค้างนานสุด 4 วัน')
    expect(countSub('work', 3, 0)).toBe('ขยับวันนี้ทั้งหมด')
    expect(countSub('you', 2, 0)).toBe('2 งาน ขยับวันนี้ทั้งหมด')
  })

  it('the reach line skips empty sources', () => {
    const reach = task().reach!
    expect(reachLine(reach)).toBe('หลักฐาน: commit ที่บันทึก 2 · PR 1 (ไม่นับ branch ในเครื่องที่ยังไม่ push)')
    expect(reachShort(reach)).toBe('commit 2 · PR 1')
    const all = { ...reach, sources: { recorded: 1, pulls: 2, named: 3 } }
    expect(reachLine(all)).toBe('หลักฐาน: commit ที่บันทึก 1 · PR 2 · commit ที่ระบุรหัสงาน 3 (ไม่นับ branch ในเครื่องที่ยังไม่ push)')
    expect(reachShort(all)).toBe('commit 1 · PR 2 · ระบุรหัสงาน 3')
    const none = { ...reach, sources: { recorded: 0, pulls: 0, named: 0 } }
    expect(reachShort(none)).toBe('')
  })

  it('says what is empty and what is loading', () => {
    expect(noQuestionsText(null, 0)).toBe('ไม่มีอะไรรอคุณ')
    expect(noQuestionsText('work' as HomeGroup, 5)).toBe('ไม่มีอะไรรอคุณ กลุ่มที่มีงานมากที่สุดคือ กำลังทำ (5 งาน)')
    expect(closedHitText('AL-001')).toBe('AL-001 ปิดไปแล้ว เปิดดูในหน้างานทั้งหมด')
    expect(attentionLine(3)).toBe('มีอีก 3 เรื่องในหน้า เรื่องที่ต้องดู')
    expect(agentFoot(4, 9)).toBe('แถบ AI มาจากบันทึกในงาน ไม่ใช่จอสด และมีชื่อ AI ที่ทำอยู่ใน 4 จาก 9 งาน')
    expect(dayCellText('26 ธ.ค.', 2, 1)).toBe('26 ธ.ค. · เปิด 2 ปิด 1')
  })
})

describe('agent moves', () => {
  const ACTIONS: AgentAction[] = [
    'opened', 'closed', 'aborted', 'sent_to_review', 'moved', 'review_recorded', 'knowledge_recorded',
    'gate_passed', 'gate_added', 'gate_updated', 'check_scheduled', 'check_cleared',
    'wait_added', 'wait_removed', 'held', 'released', 'question_set', 'question_cleared', 'updated',
  ]

  it('uses the agreed strip copy', () => {
    const move = (action: AgentAction) => agentMoveText({ at: '', taskId: 'TASK-AL-012', title: 'x', open: true, action })
    expect(move('sent_to_review')).toBe('ส่งเข้ารีวิว')
    expect(move('check_scheduled')).toBe('นัดวันดูอีกครั้ง')
    expect(move('wait_removed')).toBe('เลิกรอ')
    expect(move('updated')).toBe('อัปเดตงาน')
  })

  it('every agent action has a sentence', () => {
    const seen = new Set<string>()
    for (const action of ACTIONS) {
      const text = agentMoveText({ at: '2026-12-26T01:00:00Z', taskId: 'TASK-AL-012', title: 'Alpha thing', open: true, action })
      expect(text, action).not.toBe('')
      expect(text, action).not.toMatch(SYSTEM_WORDS)
      expect(text.toLowerCase(), action).not.toContain('gate')
      expect(text, action).not.toContain('AI')
      seen.add(text)
    }
    expect(seen.size).toBe(ACTIONS.length)
  })
})

describe('confirm and result sentences', () => {
  const END = 'ไม่มีการสั่ง AI และไม่ deploy'

  it('confirm sentences name every task and promise no run', () => {
    const ids = ['AL-001', 'AL-002', 'AL-003']
    const kinds = ['yes', 'not_yet', 'continue', 'later', 'hold', 'release'] as const
    for (const kind of kinds) {
      const text = ct(kind, ids, { until: '2026-12-30', hadDate: '2026-12-28' })
      expect(text, kind).toMatch(new RegExp(`${END}$`))
      for (const id of kind === 'hold' || kind === 'release' ? [ids[0]] : ids) expect(text, kind).toContain(id)
    }
    const yes = ct('yes', ids, {})
    expect(yes).toContain('3 งาน')
    expect(yes).toBe(`จะบันทึกว่าคุณตอบ "ใช่" และเลิกรอคำตอบของคุณใน 3 งาน: AL-001, AL-002, AL-003 ${END}`)
  })

  it('adds the reminder date only when there is one', () => {
    expect(ct('not_yet', ['AL-001'], { until: '2026-12-30' })).toContain('แล้วเตือนอีกครั้งวันที่ 30 ธ.ค.')
    expect(ct('not_yet', ['AL-001'], {})).not.toContain('เตือน')
    expect(ct('hold', ['AL-001'], { until: '2026-12-30' })).toContain('จะพัก AL-001 แล้วเตือนอีกครั้งวันที่ 30 ธ.ค.')
    expect(ct('later', ['AL-001'], { until: '2026-12-30' })).toContain('จะเลื่อนวันที่นัดของ AL-001 เป็น 30 ธ.ค.')
    expect(ct('continue', ['AL-001'], {})).toContain('จะเลิกพักและล้างวันที่นัดของ AL-001')
  })

  it('release says it also clears the date when there is one', () => {
    expect(ct('release', ['AL-001'], { hadDate: '2026-12-28' })).toContain('จะเลิกพัก AL-001 และล้างวันที่นัด 28 ธ.ค.')
    expect(ct('release', ['AL-001'], {})).not.toContain('ล้างวันที่นัด')
  })

  it('a mixed result names what failed and why', () => {
    const response: HomeActionResponse = {
      results: [
        { taskId: 'TASK-AL-001', outcome: 'done', detail: null },
        { taskId: 'TASK-AL-002', outcome: 'busy', detail: null },
        { taskId: 'TASK-AL-003', outcome: 'failed', detail: null },
      ],
    }
    const out = resultText(response, shortOf)
    expect(out.tone).toBe('partial')
    expect(out.text).toContain('1 งาน')
    expect(out.text).toContain('AL-002')
    expect(out.text).toContain('มี AI กำลังทำอยู่')
    expect(out.text).toContain('AL-003')
    expect(out.text).toContain('เขียนไม่สำเร็จ')
    expect(out.text).not.toContain('AL-001')
  })

  it('all done is ok, none done is a problem, refused explains itself', () => {
    const done = (n: number) => Array.from({ length: n }, (_, i) => ({ taskId: `TASK-AL-00${i + 1}`, outcome: 'done' as const, detail: null }))
    expect(resultText({ results: done(2) }, shortOf)).toEqual({ tone: 'ok', text: 'บันทึกแล้ว 2 งาน', raw: null })
    const refused = resultText({ results: [{ taskId: 'TASK-AL-001', outcome: 'refused', detail: null }] }, shortOf)
    expect(refused.tone).toBe('problem')
    expect(refused.text).toContain('บันทึกไปก่อนแล้ว หรือไม่มีอะไรให้เปลี่ยน')
  })

  it('decision sentences cover every outcome', () => {
    const r = (over: Partial<ApplyDecisionResponse>): ApplyDecisionResponse =>
      ({ outcome: 'applied', decision: null, phase: null, gates: [], detail: null, ...over })
    expect(decisionText(r({}), 'AL-001')).toEqual({ tone: 'ok', text: 'บันทึกคำตัดสินและปรับสถานะของ AL-001 แล้ว', raw: null })
    expect(decisionText(r({ outcome: 'busy' }), 'AL-001').text).toBe('บันทึกคำตัดสินแล้ว จะนำไปใช้เมื่อ AI ที่ทำงานนี้อยู่หยุด')
    for (const outcome of ['stale', 'noop', 'failed'] as const) {
      expect(decisionText(r({ outcome }), 'AL-001').text).toContain('บันทึกคำตัดสินแล้ว แต่ยังไม่ได้นำไปใช้')
    }
  })

  it('a blocked decision lists branches and plain names without system words', () => {
    const out = decisionText({ outcome: 'blocked', decision: null, phase: null, gates: ['branch:api', 'stg'], detail: null }, 'AL-001')
    expect(out.tone).toBe('partial')
    expect(out.text).toBe('บันทึกคำตัดสินแล้ว แต่ยังปิดงานไม่ได้ เพราะยังมีด่านที่ไม่ผ่าน: branch api, stg')
  })

  it('error sentences', () => {
    expect(errorText('gone')).toBe('คำถามนี้ไม่อยู่แล้ว (มีคนตอบไปก่อน หรือสถานะของงานเปลี่ยน) กำลังโหลดใหม่')
    expect(errorText('bad_date')).toBe('วันที่ต้องเป็นวันนี้หรือหลังจากนี้')
    expect(errorText('bad_reason')).toBe('เหตุผลต้องมี 1 ถึง 200 ตัวอักษร ในบรรทัดเดียว')
    expect(errorText('network')).toBe('ไม่ได้รับคำตอบจาก server จึงไม่แน่ใจว่าบันทึกแล้วหรือยัง โหลดหน้าใหม่เพื่อดูสถานะล่าสุด')
    expect(errorText('not_allowed')).toBe('บันทึกไม่สำเร็จ')
    expect(errorText('server')).toBe('บันทึกไม่สำเร็จ')
  })
})

describe('copy pinned whole', () => {
  it('constant maps equal the brief', () => {
    expect(GROUP_LABEL).toEqual({ you: 'รอคุณ', work: 'กำลังทำ', other: 'รอคนอื่น', hold: 'คุณสั่งพักไว้', quiet: 'เงียบไปนาน', close: 'เสร็จแล้ว รอปิด' })
    expect(COUNT_LABEL).toEqual({ you: 'เรื่องรอคุณ', work: 'กำลังทำ', other: 'รอคนอื่น', close: 'เสร็จ รอปิด', hold: 'คุณสั่งพักไว้', quiet: 'เงียบไปนาน' })
    expect(FRAME_LABEL).toEqual({ menu: 'เมนูหลัก', counts: 'สรุปงานเปิด', newTab: 'เปิดในแท็บใหม่' })
    expect(MENU_LABEL).toEqual({
      home: 'หน้าแรก', overview: 'ภาพรวม', release: 'ขึ้น prod', more: 'เพิ่มเติม', 'all-tasks': 'งานทั้งหมด',
      attention: 'เรื่องที่ต้องดู', operations: 'สั่งงาน', usage: 'การใช้ AI', knowledge: 'ความรู้', office3d: '3D Office',
    })
    expect(BUTTON).toEqual({
      grant: 'ให้สิทธิ์', review: 'ตัดสินผลรีวิว', yes: 'ใช่', notYet: 'ยังก่อน', continue: 'ทำต่อ', later: 'เลื่อน',
      keepHold: 'พักต่อ', showTasks: 'ดูงาน', hold: 'พัก', release: 'เลิกพัก', openFull: 'เปิดงานเต็ม',
      retry: 'ลองใหม่', confirm: 'ยืนยัน', cancel: 'ยกเลิก', hideDetail: 'ซ่อนรายละเอียด',
    })
    expect(EMPTY).toEqual({
      office: 'ยังไม่มีงานใน office นี้ เปิดงานแรกได้จากเมนู เพิ่มเติม › สั่งงาน',
      project: 'โปรเจกต์นี้ไม่มีงานเปิด',
      search: 'ไม่เจองานที่ตรงกับคำค้น',
    })
    expect(LOAD).toEqual({
      loading: 'กำลังโหลด',
      failed: 'โหลดหน้าแรกไม่ได้',
      stale: 'ข้อมูลบนจออาจเก่า โหลดครั้งล่าสุดไม่สำเร็จ',
      reachTimeout: 'ยังเช็กไม่เสร็จว่าโค้ดถึงปลายทางหรือยัง กลุ่ม "เสร็จแล้ว รอปิด" อาจไม่ครบ',
      reachFailed: 'เช็กไม่ได้ว่าโค้ดถึงปลายทางหรือยัง กลุ่ม "เสร็จแล้ว รอปิด" อาจไม่ครบ',
    })
  })

  it('every reason row and wait kind is an exact sentence', () => {
    const rows: [HomeReasonCode, string][] = [
      ['hold', 'คุณสั่งพักไว้: waiting for budget (ดูอีกครั้ง 28 ธ.ค.)'],
      ['operator', 'รอคำตอบจากคุณ'],
      ['prod_round', 'รอคุณอนุมัติรอบ prod'],
      ['check_due', 'ถึงวันที่นัดไว้แล้ว: look at the rollout'],
      ['reached', 'โค้ดถึง main แล้ว รอปิดงาน'],
      ['wait', 'รอคนอื่น'],
      ['blocked_on', 'รอ AL-001 เสร็จก่อน'],
      ['review_wait', 'รอผลรีวิว'],
      ['prod_round_granted', 'อนุมัติแล้ว รอรอบ prod'],
      ['answer_recorded', 'ตอบแล้ว รอนำไปใช้'],
      ['answered', 'คุณตอบแล้ว (20 ธ.ค.) รอคนหยิบไปทำต่อ'],
      ['review_ready', 'ผลรีวิวพร้อม รอคุณตัดสิน'],
      ['grant', 'รอคุณให้สิทธิ์'],
      ['active', 'เคลื่อนไหวล่าสุด 3 วัน'],
      ['quiet', 'ไม่มีความเคลื่อนไหว 3 วัน'],
    ]
    for (const [code, text] of rows) {
      expect(rt(task({ reason: { code, ref: 'TASK-AL-001' } })), code).toBe(text)
    }
    const waits: Record<string, string> = {
      qa: 'รอ QA ตรวจ', aws_permission: 'รอสิทธิ์ AWS', external: 'รอคนนอกทีม', prod_run: 'รอรอบ prod',
      operator_decision: 'รอคนอื่น', operator_approval: 'รอคนอื่น',
    }
    expect(Object.keys(waits).sort()).toEqual([...WAIT_KINDS].sort())
    for (const kind of WAIT_KINDS) expect(rt(task({ reason: { code: 'wait', waitKind: kind } })), kind).toBe(waits[kind])
  })

  it('all 19 strip sentences', () => {
    const actions: AgentAction[] = [
      'opened', 'closed', 'aborted', 'sent_to_review', 'moved', 'review_recorded', 'knowledge_recorded',
      'gate_passed', 'gate_added', 'gate_updated', 'check_scheduled', 'check_cleared',
      'wait_added', 'wait_removed', 'held', 'released', 'question_set', 'question_cleared', 'updated',
    ]
    const got = Object.fromEntries(actions.map((action) => [action, agentMoveText({ at: '', taskId: 'TASK-AL-012', title: 'x', open: true, action })]))
    expect(got).toEqual({
      opened: 'เปิดงาน', closed: 'ปิดงาน', aborted: 'ยกเลิกงาน', sent_to_review: 'ส่งเข้ารีวิว', moved: 'ย้ายไปขั้นถัดไป',
      review_recorded: 'บันทึกผลรีวิว', knowledge_recorded: 'จดความรู้', gate_passed: 'ผ่านด่าน', gate_added: 'เพิ่มด่าน',
      gate_updated: 'แก้ข้อมูลด่าน', check_scheduled: 'นัดวันดูอีกครั้ง', check_cleared: 'ล้างวันที่นัด',
      wait_added: 'บันทึกว่ารออะไร', wait_removed: 'เลิกรอ', held: 'พักงาน', released: 'เลิกพัก',
      question_set: 'ตั้งคำถามถึงคุณ', question_cleared: 'ล้างคำถาม', updated: 'อัปเดตงาน',
    })
  })

  it('each confirm kind is one whole sentence', () => {
    const ids = ['AL-001', 'AL-002']
    const extra = { until: '2026-12-30', hadDate: '2026-12-28' }
    const end = 'ไม่มีการสั่ง AI และไม่ deploy'
    expect(ct('yes', ids, extra)).toBe(`จะบันทึกว่าคุณตอบ "ใช่" และเลิกรอคำตอบของคุณใน 2 งาน: AL-001, AL-002 ${end}`)
    expect(ct('not_yet', ids, extra)).toBe(`จะบันทึกว่าคุณตอบ "ยังก่อน" และพัก 2 งาน: AL-001, AL-002 แล้วเตือนอีกครั้งวันที่ 30 ธ.ค. ${end}`)
    expect(ct('continue', ids, extra)).toBe(`จะเลิกพักและล้างวันที่นัดของ AL-001, AL-002 ${end}`)
    expect(ct('later', ids, extra)).toBe(`จะเลื่อนวันที่นัดของ AL-001, AL-002 เป็น 30 ธ.ค. ${end}`)
    expect(ct('hold', ['AL-001'], extra)).toBe(`จะพัก AL-001 แล้วเตือนอีกครั้งวันที่ 30 ธ.ค. ${end}`)
    expect(ct('release', ['AL-001'], extra)).toBe(`จะเลิกพัก AL-001 และล้างวันที่นัด 28 ธ.ค. ${end}`)
  })
})

describe('fix round 1', () => {
  it('a result with nothing saved leads with one clear sentence', () => {
    const refused = resultText({ results: [{ taskId: 'TASK-AL-001', outcome: 'refused', detail: null }] }, shortOf)
    expect(refused).toEqual({ tone: 'problem', text: 'ไม่มีงานที่ถูกบันทึกในรอบนี้: AL-001 (บันทึกไปก่อนแล้ว หรือไม่มีอะไรให้เปลี่ยน)', raw: null })
    const busy = resultText({ results: [{ taskId: 'TASK-AL-002', outcome: 'busy', detail: null }] }, shortOf)
    expect(busy).toEqual({ tone: 'problem', text: 'ไม่มีงานที่ถูกบันทึกในรอบนี้: AL-002 (มี AI กำลังทำอยู่)', raw: null })
  })

  it('a decision sentence never carries server text; it comes back as raw', () => {
    const r = (outcome: ApplyDecisionResponse['outcome'], gates: string[] = []): ApplyDecisionResponse =>
      ({ outcome, decision: null, phase: null, gates, detail: 'lock_held by pid 42' })
    const base = 'บันทึกคำตัดสินแล้ว แต่ยังไม่ได้นำไปใช้'
    expect(decisionText(r('stale'), 'AL-001').text).toBe(`${base} เพราะงานเปลี่ยนไปหลังคำตัดสินนี้`)
    expect(decisionText(r('noop'), 'AL-001').text).toBe(`${base} เพราะไม่มีอะไรต้องปรับ`)
    expect(decisionText(r('failed'), 'AL-001').text).toBe(`${base} เพราะเขียนไม่สำเร็จ`)
    for (const outcome of ['applied', 'noop', 'blocked', 'stale', 'busy', 'failed'] as const) {
      const out = decisionText(r(outcome, ['stg']), 'AL-001')
      expect(out.text, outcome).not.toContain('lock_held')
      expect(out.raw, outcome).toBe('lock_held by pid 42')
    }
    expect(decisionText({ outcome: 'applied', decision: null, phase: null, gates: [], detail: null }, 'AL-001').raw).toBeNull()
  })

  it('a value that is not a date, or a zone that does not exist, comes back as given', () => {
    for (const at of ['not-a-date', '2026-13-40', '']) {
      expect(dueLine({ at, what: 'w' }, TZ)).toBe(`ถึงวันที่นัดไว้แล้ว (${at}): w`)
    }
    expect(dueLine({ at: '2026-12-20T03:00:00Z', what: 'w' }, 'Nowhere/Land')).toBe('ถึงวันที่นัดไว้แล้ว (2026-12-20T03:00:00Z): w')
    const t = task({ reason: { code: 'answered' }, answered: { answer: 'yes', by: 'Dana', at: 'not-a-date' } })
    expect(reasonText(t, 'Nowhere/Land')).toBe('คุณตอบแล้ว (not-a-date) รอคนหยิบไปทำต่อ')
  })
})

describe('page labels added for the read-only home pieces', () => {
  it('pins every label and the legend whole', () => {
    expect(PAGE_LABEL).toEqual({
      questions: 'เรื่องที่รอคุณตอบ',
      tasks: 'งานเปิด',
      projects: 'โปรเจกต์',
      agents: 'AI ทำอะไรล่าสุด',
      search: 'ค้นหางานด้วยรหัสหรือชื่อ',
      searchHint: 'ค้นหางาน',
      backToAll: 'กลับไปรายการงาน',
      waiting: 'รออะไร',
      idle: 'ค้างกี่วัน',
      project: 'โปรเจกต์',
      days: 'วันในตาราง',
    })
    expect(DAYS_LEGEND).toEqual(['ไม่มี', '1 ครั้ง', '2-3 ครั้ง', '4-6 ครั้ง', '7 ครั้งขึ้นไป'])
  })

  it('formats the wait, the search count, the agent summary and a date', () => {
    expect(waitText(4)).toBe('รอ 4 วัน')
    expect(waitText(0)).toBe('เริ่มรอวันนี้')
    expect(waitText(1)).toBe('รอ 1 วัน')
    expect(BUSY_BADGE).toBe('AI')
    expect(idleText(null)).toBe('\u2013')
    expect(idleText(0)).toBe('วันนี้')
    expect(idleText(5)).toBe('5 วัน')
    expect(rowReachText(task({ group: 'close' }))).toBe('commit 2 · PR 1')
    expect(rowReachText(task({ group: 'work' }))).toBe('')
    expect(rowReachText(task({ group: 'close', reach: undefined }))).toBe('')
    expect(rowReachText(task({ group: 'close', reach: { ...task().reach!, sources: { recorded: 0, pulls: 0, named: 0 } } }))).toBe('')
    expect(searchCountText(3)).toBe('3 งาน')
    expect(agentSummaryText(12, 5)).toBe('30 วันล่าสุด 12 บันทึก ใน 5 งาน')
    expect(dateText('2026-12-26', 'Asia/Bangkok')).toBe('26 ธ.ค.')
    expect(dateText('2026-12-25T20:00:00Z', 'Asia/Bangkok')).toBe('26 ธ.ค.')
  })
})

describe('dialog labels', () => {
  it('the dialog titles, field labels and review notice are fixed sentences', () => {
    expect(DIALOG.title).toEqual({
      yes: 'ตอบ "ใช่"',
      not_yet: 'ตอบ "ยังก่อน"',
      continue: 'ทำต่อ',
      later: 'เลื่อนวันที่นัด',
      hold: 'พักงาน',
      release: 'เลิกพักงาน',
    })
    expect(DIALOG.reason).toBe('เหตุผล (บังคับ)')
    expect(DIALOG.until).toBe('วันที่ (บังคับ)')
    expect(DIALOG.untilOptional).toBe('วันที่เตือน (ไม่บังคับ)')
    expect(DIALOG.sending).toBe('กำลังบันทึก')
    expect(REVIEW_MISSING).toBe('หาผลรีวิวของงานนี้ไม่เจอ ลองโหลดหน้าใหม่')
    expect(quoteRaw('x y')).toBe('"x y"')
  })
})

describe('fix round 1 sentences', () => {
  const shortOf2 = (id: string) => id.replace('TASK-', '')
  it('a failed write is "not complete", carries the server detail as raw, and never says nothing was saved', () => {
    const out = resultText({ results: [{ taskId: 'TASK-AL-001', outcome: 'failed', detail: 'hold set; check date not set: boom' }] }, shortOf2)
    expect(out).toEqual({ tone: 'problem', text: 'บันทึกไม่ครบ: AL-001 (เขียนไม่สำเร็จ)', raw: 'hold set; check date not set: boom' })
    const two = resultText({ results: [
      { taskId: 'TASK-AL-001', outcome: 'failed', detail: 'a' }, { taskId: 'TASK-AL-002', outcome: 'busy', detail: null }, { taskId: 'TASK-AL-003', outcome: 'failed', detail: 'b' },
    ] }, shortOf2)
    expect(two.text.startsWith('บันทึกไม่ครบ: ')).toBe(true)
    expect(two.raw).toBe('a; b')
    const partial = resultText({ results: [{ taskId: 'TASK-AL-001', outcome: 'done', detail: null }, { taskId: 'TASK-AL-002', outcome: 'failed', detail: 'x' }] }, shortOf2)
    expect(partial.text).toBe('บันทึกแล้ว 1 งาน ส่วนที่ไม่สำเร็จ: AL-002 (เขียนไม่สำเร็จ)')
    expect(partial.raw).toBe('x')
  })

  it('the new fixed sentences', () => {
    expect(REVIEW_LOAD_FAILED).toBe('โหลดผลรีวิวไม่สำเร็จ ลองอีกครั้ง')
    expect(DECISION_NOT_APPLIED).toBe('บันทึกคำตัดสินแล้ว แต่ไม่ได้รับคำตอบว่าปรับสถานะงานแล้วหรือยัง โหลดหน้าใหม่เพื่อดูสถานะล่าสุด')
    expect(DIALOG_CHANGED).toBe('คำถามนี้เปลี่ยนไประหว่างที่หน้าต่างเปิดอยู่ ยังไม่มีอะไรถูกส่ง ดูคำถามอีกครั้งแล้วกดตอบใหม่')
  })
})

describe('fix round 2 sentences', () => {
  it('the hold dialog has its own changed sentence, and a change while waiting has two', () => {
    expect(DIALOG_CHANGED_TASK).toBe('งานนี้เปลี่ยนไประหว่างที่หน้าต่างเปิดอยู่ ยังไม่มีอะไรถูกส่ง ดูงานอีกครั้งแล้วกดใหม่')
    expect(CHANGED_WHILE_WAITING.answer).toBe('คำถามนี้เปลี่ยนไประหว่างรอคำตอบ ดูคำถามอีกครั้งแล้วกดตอบใหม่')
    expect(CHANGED_WHILE_WAITING.task).toBe('งานนี้เปลี่ยนไประหว่างรอคำตอบ ดูงานอีกครั้งแล้วกดใหม่')
    expect(DIALOG_CHANGED).toBe('คำถามนี้เปลี่ยนไประหว่างที่หน้าต่างเปิดอยู่ ยังไม่มีอะไรถูกส่ง ดูคำถามอีกครั้งแล้วกดตอบใหม่')
  })
})
