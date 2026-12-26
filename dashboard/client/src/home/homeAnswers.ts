// What the answer and hold buttons offer, what their dialogs say and send, and what to do with the
// server's answer. Pure: the components only draw these values and call the helpers in homeApi.
import type {
  ApplyDecisionResponse, HomeActionResponse, HomeAnswer, HomeAnswerRequest, HomeHoldRequest, HomeQuestion, HomeQuestionKind, HomeResponse, HomeTask,
} from '../../../shared/home'
import type { WriteErrorCode, WriteResult } from './homeApi'
import { BUSY_NOTE, BUTTON, CHANGED_WHILE_WAITING, DECISION_NOT_APPLIED, DIALOG, DIALOG_CHANGED, DIALOG_CHANGED_TASK, LOAD, confirmText, decisionText, errorText, questionText, quoteRaw, resultText, shortId, type Tone } from './homeText'

export type AnswerButton =
  | { id: 'grant'; taskId: string; label: string }
  | { id: 'review'; taskId: string; label: string }
  | { id: 'answer'; answer: HomeAnswer; ask: 'confirm' | 'date' | 'reason'; label: string; primary: boolean }
export interface AnswerPlan { buttons: AnswerButton[]; note: string | null; blocked: 'busy' | 'stale' | null }

export const shortOf = (taskId: string, tasks: HomeTask[]): string => tasks.find((t) => t.taskId === taskId)?.shortId ?? shortId(taskId)

/** What a prod round with no train says about itself, when the heading shows something else (the question's recorded text); null when the heading already says it. */
function ownSentence(q: HomeQuestion, tasks: HomeTask[]): string | null {
  const heading = questionText(q, tasks)
  return heading.recorded ? questionText({ ...q, text: null }, tasks).text : null
}

/** The answer buttons of one question; a busy task or stale data disables all of them and the note says why. */
export function answerPlan(q: HomeQuestion, tasks: HomeTask[], stale: boolean): AnswerPlan {
  const members = q.taskIds.map((id) => tasks.find((t) => t.taskId === id))
  const blocked: AnswerPlan['blocked'] = members.some((t) => t?.busy) ? 'busy' : stale ? 'stale' : null
  const perTask = (id: 'grant' | 'review', label: string, ids: string[]): AnswerButton[] =>
    ids.map((taskId) => ({ id, taskId, label: ids.length > 1 ? `${label} ${shortOf(taskId, tasks)}` : label }))
  let buttons: AnswerButton[] = []
  switch (q.kind) {
    case 'grant':
      // A task awaiting two grants has two entries; one button opens the dialog that lists them all.
      buttons = perTask('grant', BUTTON.grant, [...new Set(q.grantTargets.map((g) => g.taskId))])
      if (q.due) buttons.push({ id: 'answer', answer: 'later', ask: 'date', label: BUTTON.keepHold, primary: false })
      break
    case 'review': buttons = perTask('review', BUTTON.review, q.taskIds); break
    case 'check_due':
      buttons = [
        { id: 'answer', answer: 'continue', ask: 'confirm', label: BUTTON.continue, primary: true },
        { id: 'answer', answer: 'later', ask: 'date', label: BUTTON.later, primary: false },
      ]
      break
    case 'general':
      buttons = [
        { id: 'answer', answer: 'yes', ask: 'confirm', label: BUTTON.yes, primary: true },
        { id: 'answer', answer: 'not_yet', ask: 'reason', label: BUTTON.notYet, primary: false },
      ]
      break
    case 'prod_round_no_train': break
  }
  const note = blocked === 'busy' ? BUSY_NOTE : blocked === 'stale' ? LOAD.stale : q.kind === 'prod_round_no_train' ? ownSentence(q, tasks) : null
  return { buttons, note, blocked }
}

export interface HoldPlan { action: 'hold' | 'release'; label: string; blocked: 'busy' | 'unreadable' | 'stale' | null }

export function holdPlan(task: HomeTask, stale: boolean): HoldPlan {
  const blocked: HoldPlan['blocked'] = task.unreadable ? 'unreadable' : task.busy ? 'busy' : stale ? 'stale' : null
  return task.hold ? { action: 'release', label: BUTTON.release, blocked } : { action: 'hold', label: BUTTON.hold, blocked }
}

/** What to say next to a disabled hold button; a busy or unreadable task already says so in its detail. */
export const holdNote = (plan: HoldPlan): string | null => (plan.blocked === 'stale' ? LOAD.stale : null)

export function validDate(text: string, today: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text)
  if (!m) return false
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]))
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] && text >= today
}

export function validReason(text: string): boolean {
  const clean = text.trim()
  // eslint-disable-next-line no-control-regex
  return clean !== '' && Array.from(clean).length <= 200 && !/[\u0000-\u001f\u007f\u2028\u2029]/.test(clean)
}

// ---- dialogs -------------------------------------------------------------

export type DialogTarget =
  | {
      kind: 'answer'; questionId: string; taskIds: string[]; answer: HomeAnswer; ask: 'confirm' | 'date' | 'reason'
      /** The question as it was when the dialog opened, to notice when it changes behind the dialog. */
      question: { kind: HomeQuestionKind; text: string | null; taskIds: string[] }
    }
  | { kind: 'hold'; taskId: string }
  | { kind: 'release'; taskId: string }
export interface DialogDraft { until: string; reason: string }
export type DialogSend =
  | { kind: 'answer'; body: HomeAnswerRequest }
  | { kind: 'hold'; taskId: string; body: HomeHoldRequest }
  | { kind: 'release'; taskId: string }
export interface DialogView {
  title: string
  sentence: string
  showReason: boolean
  showDate: boolean
  dateRequired: boolean
  reasonError: boolean
  dateError: boolean
  /** A task of the dialog has a step running, or the page's data is stale: nothing can be sent. */
  blocked: 'busy' | 'stale' | null
  /** Why it is blocked, to show in the dialog. */
  note: string | null
  /** What to send once confirmed; null while the fields are not valid or the dialog is blocked. */
  send: DialogSend | null
}

const sameSet = (a: string[], b: string[]): boolean => a.length === b.length && [...a].sort().join('\n') === [...b].sort().join('\n')

/** True when the question (or the hold) behind an open dialog is gone or is not what the dialog was opened with. */
export function dialogChanged(target: DialogTarget, home: Pick<HomeResponse, 'questions' | 'tasks'>): boolean {
  if (target.kind === 'answer') {
    const q = home.questions.find((x) => x.id === target.questionId)
    return !q || q.kind !== target.question.kind || q.text !== target.question.text || !sameSet(q.taskIds, target.question.taskIds)
      || !sameSet(answeredTaskIds(q, home.tasks), target.taskIds)
  }
  const task = home.tasks.find((t) => t.taskId === target.taskId)
  return !task || Boolean(task.hold) !== (target.kind === 'release')
}

/** The tasks an answer to this question is written for: keeping a due gate's hold answers for the tasks whose date is due, as the server does. */
function answeredTaskIds(q: HomeQuestion, tasks: HomeTask[]): string[] {
  const due = new Set(tasks.filter((t) => t.checkAfter?.due).map((t) => t.taskId))
  return q.kind === 'grant' && q.due ? q.taskIds.filter((id) => due.has(id)) : q.taskIds.slice()
}

/** The dialog behind an answer button. */
export function targetOfAnswer(q: HomeQuestion, tasks: HomeTask[], button: Extract<AnswerButton, { id: 'answer' }>): DialogTarget {
  return {
    kind: 'answer', questionId: q.id, taskIds: answeredTaskIds(q, tasks), answer: button.answer, ask: button.ask,
    question: { kind: q.kind, text: q.text, taskIds: q.taskIds.slice() },
  }
}

export function initialDraft(target: DialogTarget): DialogDraft {
  return { until: '', reason: target.kind === 'answer' && target.answer === 'not_yet' ? BUTTON.notYet : '' }
}

export function dialogView(
  target: DialogTarget, draft: DialogDraft,
  ctx: { tasks: HomeTask[]; timeZone: string; today: string; stale?: boolean; dateUnreadable?: boolean },
): DialogView {
  const { timeZone, today, tasks } = ctx
  const ask = target.kind === 'answer' ? target.ask : target.kind === 'hold' ? 'reason' : 'confirm'
  const showReason = ask === 'reason'
  const showDate = ask !== 'confirm'
  const dateRequired = ask === 'date'
  const dateOk = validDate(draft.until, today)
  const dateError = (draft.until !== '' && !dateOk) || ctx.dateUnreadable === true
  const reasonError = showReason && !validReason(draft.reason)
  const until = dateOk ? draft.until : undefined
  const members = (target.kind === 'answer' ? target.taskIds : [target.taskId]).map((id) => tasks.find((t) => t.taskId === id))
  const blocked: DialogView['blocked'] = members.some((t) => t?.busy) ? 'busy' : ctx.stale ? 'stale' : null
  const note = blocked === 'busy' ? BUSY_NOTE : blocked === 'stale' ? LOAD.stale : null
  const fieldsOk = !reasonError && !dateError && (!dateRequired || dateOk) && blocked === null
  const ids = (target.kind === 'answer' ? target.taskIds : [target.taskId]).map((id) => shortOf(id, tasks))
  const kind = target.kind === 'answer' ? target.answer : target.kind
  const hadDate = target.kind === 'release' ? tasks.find((t) => t.taskId === target.taskId)?.checkAfter?.at : undefined
  const sentence = confirmText(kind, ids, { until, hadDate, timeZone })
  let send: DialogSend | null = null
  if (fieldsOk) {
    if (target.kind === 'release') send = { kind: 'release', taskId: target.taskId }
    else if (target.kind === 'hold') send = { kind: 'hold', taskId: target.taskId, body: { reason: draft.reason.trim(), ...(until ? { until } : {}) } }
    else {
      const body: HomeAnswerRequest = { questionId: target.questionId, answer: target.answer, taskIds: target.taskIds, text: target.question.text }
      if (target.answer === 'not_yet') body.reason = draft.reason.trim()
      if (until && (target.answer === 'not_yet' || target.answer === 'later')) body.until = until
      send = { kind: 'answer', body }
    }
  }
  return { title: DIALOG.title[kind], sentence, showReason, showDate, dateRequired, reasonError, dateError, blocked, note, send }
}

/** What to tell the operator when the question or hold behind an open dialog changed and nothing was sent. */
export const changedNotice = (target: DialogTarget): string => (target.kind === 'answer' ? DIALOG_CHANGED : DIALOG_CHANGED_TASK)

/** A request ended without closing its dialog, and what is behind the dialog changed meanwhile: the error's own sentence, then what changed. */
export const changedWhileWaiting = (target: DialogTarget, code: WriteErrorCode): string =>
  `${errorText(code)} ${target.kind === 'answer' ? CHANGED_WHILE_WAITING.answer : CHANGED_WHILE_WAITING.task}`

// ---- after the server answers ---------------------------------------------

export interface ToastLine { tone: 'success' | 'error' | 'info'; text: string }
const TOAST_TONE: Record<Tone, ToastLine['tone']> = { ok: 'success', partial: 'info', problem: 'error' }

export interface WriteOutcome { close: boolean; reload: boolean; toast: ToastLine | null; error: string | null }

/** An answered request (even one where no task was written) closes the dialog and reloads; `gone` does too; anything else keeps it open with the reason and changes nothing on screen. */
export function afterWrite(result: WriteResult<HomeActionResponse>, shortIdOf: (taskId: string) => string): WriteOutcome {
  if (result.ok) {
    const r = resultText(result.body, shortIdOf)
    return { close: true, reload: true, toast: { tone: TOAST_TONE[r.tone], text: r.raw ? `${r.text} ${quoteRaw(r.raw)}` : r.text }, error: null }
  }
  if (result.code === 'gone') return { close: true, reload: true, toast: { tone: 'error', text: errorText('gone') }, error: null }
  return { close: false, reload: false, toast: null, error: errorText(result.code) }
}

/** The decision is already recorded when this runs, so the page reloads whatever the apply said. */
export function afterDecision(result: WriteResult<ApplyDecisionResponse>, shortIdText: string): { reload: true; toast: ToastLine } {
  if (!result.ok) return { reload: true, toast: { tone: 'error', text: DECISION_NOT_APPLIED } }
  const d = decisionText(result.body, shortIdText)
  return { reload: true, toast: { tone: TOAST_TONE[d.tone], text: d.raw ? `${d.text} ${quoteRaw(d.raw)}` : d.text } }
}
