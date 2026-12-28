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

/** Accessible names for the frame's menu and its count cards, and the note an external link adds. */
export const FRAME_LABEL = { menu: 'เมนูหลัก', counts: 'สรุปงานเปิด', newTab: 'เปิดในแท็บใหม่' }

export const MENU_LABEL: Record<string, string> = {
  home: 'หน้าแรก',
  overview: 'ภาพรวม',
  release: 'ขึ้น prod',
  more: 'เพิ่มเติม',
  'all-tasks': 'งานทั้งหมด',
  attention: 'เรื่องที่ต้องดู',
  operations: 'สั่งงาน',
  usage: 'การใช้ AI',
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
  hideDetail: 'ซ่อนรายละเอียด',
}

/** The visible word of the short busy badge on a task row; its full sentence is BUSY_NOTE. */
export const BUSY_BADGE = 'AI'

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

/** What each shade of the day grid means, from level 0 to level 4 (the same thresholds as heatCells). */
export const DAYS_LEGEND: readonly string[] = ['ไม่มี', '1 ครั้ง', '2-3 ครั้ง', '4-6 ครั้ง', '7 ครั้งขึ้นไป']

/** Headings, accessible names and field labels of the read-only pieces of the home page. */
export const PAGE_LABEL = {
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
}

// ---- small helpers -------------------------------------------------------

/** `26 ธ.ค.`. A bare date is taken as it is; a timestamp is read in the given time zone. */
function formatDate(value: string, timeZone: string): string {
  try {
    const bare = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
    if (bare) {
      const month = Number(bare[2])
      const day = Number(bare[3])
      return month >= 1 && month <= 12 && day >= 1 && day <= 31 ? `${day} ${MONTHS[month - 1]}` : value
    }
    const at = new Date(value)
    if (value === '' || Number.isNaN(at.getTime())) return value
    const parts = new Intl.DateTimeFormat('en-US', { timeZone, day: 'numeric', month: 'numeric' }).formatToParts(at)
    const day = parts.find((p) => p.type === 'day')?.value
    const month = Number(parts.find((p) => p.type === 'month')?.value)
    return day && month >= 1 && month <= 12 ? `${day} ${MONTHS[month - 1]}` : value
  } catch {
    // An unknown time zone: show the value as it was given rather than break the page.
    return value
  }
}

/** A task id without its `TASK-` prefix. */
export const shortId = (taskId: string): string => taskId.replace(/^TASK-/, '')

function shortOfTask(taskId: string, tasks: HomeTask[]): string {
  return tasks.find((t) => t.taskId === taskId)?.shortId ?? shortId(taskId)
}

/** `26 ธ.ค.` for a date or timestamp, read in the office's time zone. */
export const dateText = (value: string, timeZone: string): string => formatDate(value, timeZone)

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

export function reasonText(task: HomeTask, timeZone: string): string {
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
  if (q.waitingDays !== null) parts.push(waitText(q.waitingDays))
  return parts.join(' · ')
}

export const waitText = (days: number): string => (days === 0 ? 'เริ่มรอวันนี้' : `รอ ${daysText(days)}`)

/** Days since the last real activity; a dash when the task records no time. */
export const idleText = (days: number | null): string => (days === null ? '\u2013' : daysText(days))

export function dueLine(due: { at: string; what: string }, timeZone: string): string {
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

/** What a row of the closing group adds after its reason: the short evidence counts, or nothing. */
export const rowReachText = (task: HomeTask): string => (task.group === 'close' && task.reach ? reachShort(task.reach) : '')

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
  opened: 'เปิดงาน',
  closed: 'ปิดงาน',
  aborted: 'ยกเลิกงาน',
  sent_to_review: 'ส่งเข้ารีวิว',
  moved: 'ย้ายไปขั้นถัดไป',
  review_recorded: 'บันทึกผลรีวิว',
  knowledge_recorded: 'จดความรู้',
  gate_passed: 'ผ่านด่าน',
  gate_added: 'เพิ่มด่าน',
  gate_updated: 'แก้ข้อมูลด่าน',
  check_scheduled: 'นัดวันดูอีกครั้ง',
  check_cleared: 'ล้างวันที่นัด',
  wait_added: 'บันทึกว่ารออะไร',
  wait_removed: 'เลิกรอ',
  held: 'พักงาน',
  released: 'เลิกพัก',
  question_set: 'ตั้งคำถามถึงคุณ',
  question_cleared: 'ล้างคำถาม',
  updated: 'อัปเดตงาน',
}

export const agentMoveText = (move: HomeAgentMove): string => AGENT_TEXT[move.action]

export const searchCountText = (n: number): string => `${n} งาน`

export const agentSummaryText = (rows: number, tasks: number): string => `30 วันล่าสุด ${rows} บันทึก ใน ${tasks} งาน`

export const dayCellText = (date: string, opened: number, closed: number): string => `${date} · เปิด ${opened} ปิด ${closed}`

/** Titles and field labels of the answer and hold dialogs. */
export const DIALOG = {
  title: {
    yes: 'ตอบ "ใช่"',
    not_yet: 'ตอบ "ยังก่อน"',
    continue: 'ทำต่อ',
    later: 'เลื่อนวันที่นัด',
    hold: 'พักงาน',
    release: 'เลิกพักงาน',
  },
  reason: 'เหตุผล (บังคับ)',
  until: 'วันที่ (บังคับ)',
  untilOptional: 'วันที่เตือน (ไม่บังคับ)',
  sending: 'กำลังบันทึก',
}

export const REVIEW_MISSING = 'หาผลรีวิวของงานนี้ไม่เจอ ลองโหลดหน้าใหม่'
export const REVIEW_LOAD_FAILED = 'โหลดผลรีวิวไม่สำเร็จ ลองอีกครั้ง'
/** The decision was recorded, but no readable answer came back from applying it. */
export const DECISION_NOT_APPLIED = 'บันทึกคำตัดสินแล้ว แต่ไม่ได้รับคำตอบว่าปรับสถานะงานแล้วหรือยัง โหลดหน้าใหม่เพื่อดูสถานะล่าสุด'
/** Shown when the question or task behind an open dialog changed; nothing was sent. */
export const DIALOG_CHANGED = 'คำถามนี้เปลี่ยนไประหว่างที่หน้าต่างเปิดอยู่ ยังไม่มีอะไรถูกส่ง ดูคำถามอีกครั้งแล้วกดตอบใหม่'
/** The same for a hold or release dialog. */
export const DIALOG_CHANGED_TASK = 'งานนี้เปลี่ยนไประหว่างที่หน้าต่างเปิดอยู่ ยังไม่มีอะไรถูกส่ง ดูงานอีกครั้งแล้วกดใหม่'
/** Added after an error's own sentence when the question or task changed while the request was out. */
export const CHANGED_WHILE_WAITING = {
  answer: 'คำถามนี้เปลี่ยนไประหว่างรอคำตอบ ดูคำถามอีกครั้งแล้วกดตอบใหม่',
  task: 'งานนี้เปลี่ยนไประหว่างรอคำตอบ ดูงานอีกครั้งแล้วกดใหม่',
}

/** The server's own words, shown after a sentence as quoted data and never merged into it. */
export const quoteRaw = (raw: string): string => `"${raw}"`

// ---- writing: confirm, result, error -------------------------------------

export function confirmText(
  kind: 'yes' | 'not_yet' | 'continue' | 'later' | 'hold' | 'release',
  shortIds: string[],
  extra: { until?: string; hadDate?: string; timeZone: string },
): string {
  const tz = extra.timeZone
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

export function resultText(response: HomeActionResponse, shortIdOf: (taskId: string) => string): { tone: Tone; text: string; raw: string | null } {
  const done = response.results.filter((r) => r.outcome === 'done').length
  const rest = response.results.filter((r) => r.outcome !== 'done')
  if (response.results.length === 0) return { tone: 'problem', text: 'บันทึกไม่สำเร็จ', raw: null }
  const details = rest.filter((r) => r.outcome === 'failed' && r.detail).map((r) => r.detail as string)
  const raw = details.length > 0 ? details.join('; ') : null
  if (rest.length === 0) return { tone: 'ok', text: `บันทึกแล้ว ${done} งาน`, raw: null }
  const why = rest
    .map((r) => `${shortIdOf(r.taskId)} (${NOT_DONE[r.outcome as Exclude<TaskActionOutcome, 'done'>]})`)
    .join(', ')
  if (done > 0) return { tone: 'partial', text: `บันทึกแล้ว ${done} งาน ส่วนที่ไม่สำเร็จ: ${why}`, raw }
  const lead = rest.some((r) => r.outcome === 'failed') ? 'บันทึกไม่ครบ' : 'ไม่มีงานที่ถูกบันทึกในรอบนี้'
  return { tone: 'problem', text: `${lead}: ${why}`, raw }
}

/** A gate entry `branch:<name>` is an unresolved branch; a plain name is a gate. */
const gateName = (entry: string): string => (entry.startsWith('branch:') ? `branch ${entry.slice('branch:'.length)}` : entry)

const NOT_APPLIED = 'บันทึกคำตัดสินแล้ว แต่ยังไม่ได้นำไปใช้'

/** The sentence never carries the server's `detail`; it comes back as `raw` for a caller that shows it as quoted data. */
export function decisionText(r: ApplyDecisionResponse, shortIdText: string): { tone: Tone; text: string; raw: string | null } {
  const raw = r.detail
  switch (r.outcome) {
    case 'applied': return { tone: 'ok', text: `บันทึกคำตัดสินและปรับสถานะของ ${shortIdText} แล้ว`, raw }
    case 'blocked': {
      const base = 'บันทึกคำตัดสินแล้ว แต่ยังปิดงานไม่ได้ เพราะยังมีด่านที่ไม่ผ่าน'
      return { tone: 'partial', text: r.gates.length > 0 ? `${base}: ${r.gates.map(gateName).join(', ')}` : base, raw }
    }
    case 'busy': return { tone: 'partial', text: 'บันทึกคำตัดสินแล้ว จะนำไปใช้เมื่อ AI ที่ทำงานนี้อยู่หยุด', raw }
    case 'stale': return { tone: 'partial', text: `${NOT_APPLIED} เพราะงานเปลี่ยนไปหลังคำตัดสินนี้`, raw }
    case 'noop': return { tone: 'partial', text: `${NOT_APPLIED} เพราะไม่มีอะไรต้องปรับ`, raw }
    case 'failed': return { tone: 'problem', text: `${NOT_APPLIED} เพราะเขียนไม่สำเร็จ`, raw }
  }
}

export function errorText(code: 'gone' | 'not_allowed' | 'bad_date' | 'bad_reason' | 'network' | 'server'): string {
  switch (code) {
    case 'gone': return 'คำถามนี้ไม่อยู่แล้ว (มีคนตอบไปก่อน หรือสถานะของงานเปลี่ยน) กำลังโหลดใหม่'
    case 'bad_date': return 'วันที่ต้องเป็นวันนี้หรือหลังจากนี้'
    case 'bad_reason': return 'เหตุผลต้องมี 1 ถึง 200 ตัวอักษร ในบรรทัดเดียว'
    case 'network': return 'ไม่ได้รับคำตอบจาก server จึงไม่แน่ใจว่าบันทึกแล้วหรือยัง โหลดหน้าใหม่เพื่อดูสถานะล่าสุด'
    default: return 'บันทึกไม่สำเร็จ'
  }
}
