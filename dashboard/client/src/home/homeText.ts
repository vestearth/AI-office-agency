// Every sentence the home page shows, in one file. The API returns codes and facts;
// components render what these functions return and hold no Thai text of their own.
import type {
  AgentAction,
  ApplyDecisionResponse,
  HomeActionResponse,
  HomeAgentMove,
  HomeGroup,
  HomeQuestion,
  HomeTask,
  TaskActionOutcome,
  TaskReach,
} from '../../../shared/home'

export type Tone = 'ok' | 'partial' | 'problem'

const NO_RUN = 'ไม่มีการสั่ง AI และไม่ deploy'
const DEFAULT_TIME_ZONE = 'Asia/Bangkok'
const MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.']

export const GROUP_LABEL: Record<HomeGroup, string> = {
  you: 'รอคุณ',
  work: 'กำลังทำ',
  other: 'รอคนอื่น',
  hold: 'คุณสั่งพักไว้',
  quiet: 'เงียบไปนาน',
  close: 'เสร็จแล้ว รอปิด',
}

export const COUNT_LABEL: Record<HomeGroup, string> = {
  you: 'เรื่องรอคุณ',
  work: 'กำลังทำ',
  other: 'รอคนอื่น',
  close: 'เสร็จ รอปิด',
  hold: GROUP_LABEL.hold,
  quiet: GROUP_LABEL.quiet,
}

/** Accessible names for the frame's menu and its count cards. */
export const FRAME_LABEL = { menu: 'เมนูหลัก', counts: 'สรุปงานเปิด' }

export const MENU_LABEL: Record<string, string> = {
  home: 'หน้าแรก',
  overview: 'ภาพรวม',
  release: 'ขึ้น prod',
  more: 'เพิ่มเติม',
  'all-tasks': 'งานทั้งหมด',
  attention: 'เรื่องที่ต้องดู',
  operations: 'สั่งงาน',
  knowledge: 'ความรู้',
  office3d: '3D Office',
}

export const BUTTON = {
  grant: 'ให้สิทธิ์',
  review: 'ตัดสินผลรีวิว',
  yes: 'ใช่',
  notYet: 'ยังก่อน',
  continue: 'ทำต่อ',
  later: 'เลื่อน',
  keepHold: 'พักต่อ',
  showTasks: 'ดูงาน',
  hold: 'พัก',
  release: 'เลิกพัก',
  openFull: 'เปิดงานเต็ม',
  retry: 'ลองใหม่',
  confirm: 'ยืนยัน',
  cancel: 'ยกเลิก',
}

export const BUSY_NOTE = 'มี AI กำลังทำงานนี้อยู่ ตอบได้เมื่อหยุดแล้ว'

export const EMPTY = {
  office: 'ยังไม่มีงานใน office นี้ เปิดงานแรกได้จากเมนู เพิ่มเติม › สั่งงาน',
  project: 'โปรเจกต์นี้ไม่มีงานเปิด',
  search: 'ไม่เจองานที่ตรงกับคำค้น',
}

export const LOAD = {
  loading: 'กำลังโหลด',
  failed: 'โหลดหน้าแรกไม่ได้',
  stale: 'ข้อมูลบนจออาจเก่า โหลดครั้งล่าสุดไม่สำเร็จ',
  reachTimeout: 'ยังเช็กไม่เสร็จว่าโค้ดถึงปลายทางหรือยัง กลุ่ม "เสร็จแล้ว รอปิด" อาจไม่ครบ',
  reachFailed: 'เช็กไม่ได้ว่าโค้ดถึงปลายทางหรือยัง กลุ่ม "เสร็จแล้ว รอปิด" อาจไม่ครบ',
}

export const DAYS_TITLE = 'งานเปิดและปิดรายวัน 12 สัปดาห์'

// ---- small helpers -------------------------------------------------------

/** `26 ธ.ค.`. A bare date is taken as it is; a timestamp is read in the given time zone. */
function formatDate(value: string, timeZone: string): string {
  const bare = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (bare) return `${Number(bare[3])} ${MONTHS[Number(bare[2]) - 1]}`
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, day: 'numeric', month: 'numeric' }).formatToParts(new Date(value))
  const day = parts.find((p) => p.type === 'day')?.value
  const month = Number(parts.find((p) => p.type === 'month')?.value)
  if (!day || !month) return value
  return `${day} ${MONTHS[month - 1]}`
}

/** A task id without its `TASK-` prefix. */
const shortId = (taskId: string): string => taskId.replace(/^TASK-/, '')

function shortOfTask(taskId: string, tasks: HomeTask[]): string {
  return tasks.find((t) => t.taskId === taskId)?.shortId ?? shortId(taskId)
}

export function daysText(n: number): string {
  return n === 0 ? 'วันนี้' : `${n} วัน`
}

// ---- counts --------------------------------------------------------------

export function countSub(group: HomeGroup, tasks: number, oldestDays: number | null): string {
  if (tasks === 0) return 'ไม่มีงาน'
  const age = oldestDays === null ? null : oldestDays === 0 ? 'ขยับวันนี้ทั้งหมด' : `ค้างนานสุด ${oldestDays} วัน`
  if (group === 'you') return age === null ? `${tasks} งาน` : `${tasks} งาน ${age}`
  return age ?? `${tasks} งาน`
}

// ---- a task's reason -----------------------------------------------------

const WAIT_TEXT: Record<string, string> = {
  qa: 'รอ QA ตรวจ',
  aws_permission: 'รอสิทธิ์ AWS',
  external: 'รอคนนอกทีม',
  prod_run: 'รอรอบ prod',
}

export function reasonText(task: HomeTask, timeZone: string = DEFAULT_TIME_ZONE): string {
  if (task.unreadable) return 'อ่านไฟล์งานไม่ได้ เปิดงานเต็มเพื่อดู'
  const { reason } = task
  switch (reason.code) {
    case 'hold': {
      const base = `คุณสั่งพักไว้: ${task.hold?.reason ?? ''}`.trimEnd()
      return task.checkAfter ? `${base} (ดูอีกครั้ง ${formatDate(task.checkAfter.at, timeZone)})` : base
    }
    case 'operator': return 'รอคำตอบจากคุณ'
    case 'prod_round': return 'รอคุณอนุมัติรอบ prod'
    case 'check_due': return `ถึงวันที่นัดไว้แล้ว: ${task.checkAfter?.what ?? ''}`.trimEnd()
    case 'reached': return `โค้ดถึง ${task.reach?.destination || 'ปลายทาง'} แล้ว รอปิดงาน`
    case 'wait': return (reason.waitKind && WAIT_TEXT[reason.waitKind]) || 'รอคนอื่น'
    case 'blocked_on': return `รอ ${reason.ref ? shortId(reason.ref) : 'งานอื่น'} เสร็จก่อน`
    case 'review_wait': return 'รอผลรีวิว'
    case 'prod_round_granted': return 'อนุมัติแล้ว รอรอบ prod'
    case 'answer_recorded': return 'ตอบแล้ว รอนำไปใช้'
    case 'answered': return `คุณตอบแล้ว${task.answered ? ` (${formatDate(task.answered.at, timeZone)})` : ''} รอคนหยิบไปทำต่อ`
    case 'review_ready': return 'ผลรีวิวพร้อม รอคุณตัดสิน'
    case 'grant': return 'รอคุณให้สิทธิ์'
    case 'active': return `เคลื่อนไหวล่าสุด ${task.idleDays === null ? 'ไม่ทราบ' : daysText(task.idleDays)}`
    case 'quiet': return task.idleDays === null ? 'ไม่มีความเคลื่อนไหว' : `ไม่มีความเคลื่อนไหว ${task.idleDays} วัน`
  }
}

// ---- questions -----------------------------------------------------------

export function questionText(q: HomeQuestion, tasks: HomeTask[]): { text: string; detail: string | null; recorded: boolean } {
  if (q.text && q.text.trim() !== '') return { text: q.text, detail: q.detail, recorded: true }
  const ids = q.taskIds.map((id) => shortOfTask(id, tasks))
  const n = q.taskIds.length
  const named = ids.join(', ')
  let text: string
  switch (q.kind) {
    case 'grant':
      text = q.id.startsWith('prod:') ? `อนุมัติรอบ prod ของ ${q.project} ไหม (${n} งานรออยู่)` : `ให้สิทธิ์กับ ${named} ไหม`
      break
    case 'review': text = `ผลรีวิวของ ${named} พร้อมแล้ว จะตัดสินว่าอย่างไร`; break
    case 'check_due': text = `ถึงวันที่นัดไว้ของ ${named} แล้ว จะทำต่อหรือเลื่อน`; break
    case 'general':
      text = n > 1
        ? `${n} งานรอคำตอบเดียวกันจากคุณ แต่ไม่มีคำถามบันทึกไว้`
        : `${named} รอคำตอบจากคุณ แต่ไม่มีคำถามบันทึกไว้ เปิดงานเพื่อดูรายละเอียด`
      break
    case 'prod_round_no_train': text = `${n} งานของ ${q.project} รอรอบ prod แต่ยังไม่มีชุดปล่อยที่ขอสิทธิ์ขึ้น prod`; break
  }
  return { text, detail: null, recorded: false }
}

export function questionMeta(q: HomeQuestion, tasks: HomeTask[]): string {
  const who = q.taskIds.length === 1 ? shortOfTask(q.taskIds[0], tasks) : `${q.taskIds.length} งาน`
  const parts = [q.project, who]
  if (q.waitingDays !== null) parts.push(`รอ ${daysText(q.waitingDays)}`)
  return parts.join(' · ')
}

export function dueLine(due: { at: string; what: string }, timeZone: string = DEFAULT_TIME_ZONE): string {
  return `ถึงวันที่นัดไว้แล้ว (${formatDate(due.at, timeZone)}): ${due.what}`
}

export function noQuestionsText(busiest: HomeGroup | null, tasks: number): string {
  const base = 'ไม่มีอะไรรอคุณ'
  return busiest ? `${base} กลุ่มที่มีงานมากที่สุดคือ ${GROUP_LABEL[busiest]} (${tasks} งาน)` : base
}

// ---- evidence ------------------------------------------------------------

export function reachLine(reach: TaskReach): string {
  const { recorded, pulls, named } = reach.sources
  const items = [
    recorded > 0 ? `commit ที่บันทึก ${recorded}` : '',
    pulls > 0 ? `PR ${pulls}` : '',
    named > 0 ? `commit ที่ระบุรหัสงาน ${named}` : '',
  ].filter(Boolean)
  const note = '(ไม่นับ branch ในเครื่องที่ยังไม่ push)'
  return items.length > 0 ? `หลักฐาน: ${items.join(' · ')} ${note}` : `ยังไม่มีหลักฐานที่นับได้ ${note}`
}

export function reachShort(reach: TaskReach): string {
  const { recorded, pulls, named } = reach.sources
  return [
    recorded > 0 ? `commit ${recorded}` : '',
    pulls > 0 ? `PR ${pulls}` : '',
    named > 0 ? `ระบุรหัสงาน ${named}` : '',
  ].filter(Boolean).join(' · ')
}

export const closedHitText = (id: string): string => `${id} ปิดไปแล้ว เปิดดูในหน้างานทั้งหมด`
export const attentionLine = (n: number): string => `มีอีก ${n} เรื่องในหน้า เรื่องที่ต้องดู`

// ---- agents and the day grid ---------------------------------------------

export const agentFoot = (withOperator: number, total: number): string =>
  `แถบ AI มาจากบันทึกในงาน ไม่ใช่จอสด และมีชื่อ AI ที่ทำอยู่ใน ${withOperator} จาก ${total} งาน`

const AGENT_TEXT: Record<AgentAction, string> = {
  opened: 'AI เปิดงาน',
  closed: 'AI ปิดงาน',
  aborted: 'AI ยกเลิกงาน',
  sent_to_review: 'AI ส่งงานเข้ารีวิว',
  moved: 'AI ย้ายงานไปขั้นถัดไป',
  review_recorded: 'AI บันทึกผลรีวิว',
  knowledge_recorded: 'AI บันทึกความรู้จากงาน',
  gate_passed: 'AI บันทึกว่าด่านหนึ่งผ่านแล้ว',
  gate_added: 'AI เพิ่มด่านให้งาน',
  gate_updated: 'AI แก้ข้อมูลด่านของงาน',
  check_scheduled: 'AI ตั้งวันนัดดูงาน',
  check_cleared: 'AI ล้างวันนัดดูงาน',
  wait_added: 'AI บันทึกว่างานนี้กำลังรออะไรอยู่',
  wait_removed: 'AI ลบเรื่องที่งานนี้รออยู่',
  held: 'AI พักงาน',
  released: 'AI เลิกพักงาน',
  question_set: 'AI ตั้งคำถามถึงคุณ',
  question_cleared: 'AI ล้างคำถามที่ค้างอยู่',
  updated: 'AI แก้บันทึกของงาน',
}

export const agentMoveText = (move: HomeAgentMove): string => AGENT_TEXT[move.action]

export const dayCellText = (date: string, opened: number, closed: number): string => `${date} · เปิด ${opened} ปิด ${closed}`

// ---- writing: confirm, result, error -------------------------------------

export function confirmText(
  kind: 'yes' | 'not_yet' | 'continue' | 'later' | 'hold' | 'release',
  shortIds: string[],
  extra: { until?: string; hadDate?: string; timeZone?: string },
): string {
  const tz = extra.timeZone ?? DEFAULT_TIME_ZONE
  const list = shortIds.join(', ')
  const n = shortIds.length
  let body: string
  switch (kind) {
    case 'yes': body = `จะบันทึกว่าคุณตอบ "ใช่" และเลิกรอคำตอบของคุณใน ${n} งาน: ${list}`; break
    case 'not_yet':
      body = `จะบันทึกว่าคุณตอบ "ยังก่อน" และพัก ${n} งาน: ${list}`
      if (extra.until) body += ` แล้วเตือนอีกครั้งวันที่ ${formatDate(extra.until, tz)}`
      break
    case 'continue': body = `จะเลิกพักและล้างวันที่นัดของ ${list}`; break
    case 'later': body = `จะเลื่อนวันที่นัดของ ${list} เป็น ${extra.until ? formatDate(extra.until, tz) : 'วันที่เลือก'}`; break
    case 'hold':
      body = `จะพัก ${list}`
      if (extra.until) body += ` แล้วเตือนอีกครั้งวันที่ ${formatDate(extra.until, tz)}`
      break
    case 'release':
      body = `จะเลิกพัก ${list}`
      if (extra.hadDate) body += ` และล้างวันที่นัด ${formatDate(extra.hadDate, tz)}`
      break
  }
  return `${body} ${NO_RUN}`
}

const NOT_DONE: Record<Exclude<TaskActionOutcome, 'done'>, string> = {
  busy: 'มี AI กำลังทำอยู่',
  refused: 'บันทึกไปก่อนแล้ว หรือไม่มีอะไรให้เปลี่ยน',
  failed: 'เขียนไม่สำเร็จ',
}

export function resultText(response: HomeActionResponse, shortIdOf: (taskId: string) => string): { tone: Tone; text: string } {
  const done = response.results.filter((r) => r.outcome === 'done').length
  const rest = response.results.filter((r) => r.outcome !== 'done')
  if (response.results.length === 0) return { tone: 'problem', text: 'บันทึกไม่สำเร็จ' }
  if (rest.length === 0) return { tone: 'ok', text: `บันทึกแล้ว ${done} งาน` }
  const why = rest
    .map((r) => `${shortIdOf(r.taskId)} (${NOT_DONE[r.outcome as Exclude<TaskActionOutcome, 'done'>]})`)
    .join(', ')
  return done > 0
    ? { tone: 'partial', text: `บันทึกแล้ว ${done} งาน ส่วนที่ไม่สำเร็จ: ${why}` }
    : { tone: 'problem', text: `ยังไม่ได้บันทึก: ${why}` }
}

/** A gate entry `branch:<name>` is an unresolved branch; a plain name is a gate. */
const gateName = (entry: string): string => (entry.startsWith('branch:') ? `branch ${entry.slice('branch:'.length)}` : entry)

export function decisionText(r: ApplyDecisionResponse, shortIdText: string): { tone: Tone; text: string } {
  switch (r.outcome) {
    case 'applied': return { tone: 'ok', text: `บันทึกคำตัดสินและปรับสถานะของ ${shortIdText} แล้ว` }
    case 'blocked': {
      const base = 'บันทึกคำตัดสินแล้ว แต่ยังปิดงานไม่ได้ เพราะยังมีด่านที่ไม่ผ่าน'
      return { tone: 'partial', text: r.gates.length > 0 ? `${base}: ${r.gates.map(gateName).join(', ')}` : base }
    }
    case 'busy': return { tone: 'partial', text: 'บันทึกคำตัดสินแล้ว จะนำไปใช้เมื่อ AI ที่ทำงานนี้อยู่หยุด' }
    case 'stale':
    case 'noop':
    case 'failed': {
      const base = 'บันทึกคำตัดสินแล้ว แต่ยังไม่ได้นำไปใช้'
      return { tone: r.outcome === 'failed' ? 'problem' : 'partial', text: r.detail ? `${base}: ${r.detail}` : base }
    }
  }
}

export function errorText(code: 'gone' | 'not_allowed' | 'bad_date' | 'bad_reason' | 'network' | 'server'): string {
  switch (code) {
    case 'gone': return 'คำถามนี้ไม่อยู่แล้ว (มีคนตอบไปก่อน หรือสถานะของงานเปลี่ยน) กำลังโหลดใหม่'
    case 'bad_date': return 'วันที่ต้องเป็นวันนี้หรือหลังจากนี้'
    case 'bad_reason': return 'เหตุผลต้องมี 1 ถึง 200 ตัวอักษร ในบรรทัดเดียว'
    case 'network': return 'ส่งไม่ถึง server ยังไม่มีอะไรถูกบันทึก'
    default: return 'บันทึกไม่สำเร็จ'
  }
}
