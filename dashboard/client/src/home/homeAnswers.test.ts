import { describe, expect, it } from 'vitest'
import type { HomeQuestion, HomeQuestionKind, HomeTask } from '../../../shared/home'
import { BUSY_NOTE, BUTTON, CHANGED_WHILE_WAITING, DECISION_NOT_APPLIED, DIALOG_CHANGED, DIALOG_CHANGED_TASK, DIALOG, LOAD, confirmText, errorText, questionText, resultText } from './homeText'
import {
  afterDecision, afterWrite, answerPlan, changedNotice, changedWhileWaiting, dialogChanged, dialogView, holdNote, holdPlan, initialDraft, targetOfAnswer, validDate, validReason,
  type DialogTarget,
} from './homeAnswers'

const TZ = 'Asia/Bangkok'

function task(n: string, over: Partial<HomeTask> = {}): HomeTask {
  return {
    taskId: `TASK-${n}`, shortId: n, title: `Task ${n}`, project: 'Alpha', group: 'you', rule: 1, reason: { code: 'operator' },
    idleDays: 2, unreadable: false, busy: false, answered: null, ...over,
  }
}

function question(kind: HomeQuestionKind, ids: string[], over: Partial<HomeQuestion> = {}): HomeQuestion {
  return {
    id: ids[0] === undefined ? 'q' : `TASK-${ids[0]}`, kind, project: 'Alpha', taskIds: ids.map((n) => `TASK-${n}`), waitingDays: 3,
    text: 'Recorded question', detail: null, textFrom: null, grantTargets: [], due: null, alsoWaits: [], ...over,
  }
}

const TASKS = [task('AL-1'), task('AL-2'), task('AL-3')]

describe('answerPlan', () => {
  it('each kind of question offers exactly its buttons', () => {
    const grant = answerPlan(question('grant', ['AL-1'], { grantTargets: [{ taskId: 'TASK-AL-1', gate: 'g', action: 'a', pendingReason: null }] }), TASKS, false)
    expect(grant.buttons).toEqual([{ id: 'grant', taskId: 'TASK-AL-1', label: BUTTON.grant }])
    const review = answerPlan(question('review', ['AL-1']), TASKS, false)
    expect(review.buttons).toEqual([{ id: 'review', taskId: 'TASK-AL-1', label: BUTTON.review }])
    const check = answerPlan(question('check_due', ['AL-1']), TASKS, false)
    expect(check.buttons).toEqual([
      { id: 'answer', answer: 'continue', ask: 'confirm', label: BUTTON.continue, primary: true },
      { id: 'answer', answer: 'later', ask: 'date', label: BUTTON.later, primary: false },
    ])
    const general = answerPlan(question('general', ['AL-1']), TASKS, false)
    expect(general.buttons).toEqual([
      { id: 'answer', answer: 'yes', ask: 'confirm', label: BUTTON.yes, primary: true },
      { id: 'answer', answer: 'not_yet', ask: 'reason', label: BUTTON.notYet, primary: false },
    ])
    const prod = answerPlan(question('prod_round_no_train', ['AL-1', 'AL-2'], { text: null }), TASKS, false)
    expect(prod.buttons).toEqual([])
    expect(prod.note).toBeNull()
    expect(prod.blocked).toBeNull()
    const recorded = answerPlan(question('prod_round_no_train', ['AL-1', 'AL-2']), TASKS, false)
    expect(recorded.buttons).toEqual([])
    expect(recorded.note).toBe(questionText(question('prod_round_no_train', ['AL-1', 'AL-2'], { text: null }), TASKS).text)
    expect(recorded.note).not.toBe('Recorded question')
    for (const plan of [grant, review, check, general]) expect(plan).toMatchObject({ blocked: null, note: null })
  })

  it('a prod round with two trains offers one grant button per train', () => {
    const q = question('grant', ['AL-1', 'AL-2', 'AL-3'], {
      id: 'prod:Alpha',
      grantTargets: [
        { taskId: 'TASK-AL-1', gate: 'g1', action: 'deploy', pendingReason: null },
        { taskId: 'TASK-AL-2', gate: 'g2', action: 'deploy', pendingReason: null },
      ],
    })
    expect(answerPlan(q, TASKS, false).buttons).toEqual([
      { id: 'grant', taskId: 'TASK-AL-1', label: `${BUTTON.grant} AL-1` },
      { id: 'grant', taskId: 'TASK-AL-2', label: `${BUTTON.grant} AL-2` },
    ])
  })

  it('a gate question whose date is due also offers to keep the hold', () => {
    const q = question('grant', ['AL-1'], {
      grantTargets: [{ taskId: 'TASK-AL-1', gate: 'g', action: 'a', pendingReason: null }],
      due: { at: '2026-12-20', what: 'look again' },
    })
    expect(answerPlan(q, TASKS, false).buttons).toEqual([
      { id: 'grant', taskId: 'TASK-AL-1', label: BUTTON.grant },
      { id: 'answer', answer: 'later', ask: 'date', label: BUTTON.keepHold, primary: false },
    ])
  })

  it('a question with a busy task blocks every answer and says why', () => {
    const tasks = [task('AL-1'), task('AL-2', { busy: true })]
    for (const kind of ['grant', 'review', 'check_due', 'general'] as const) {
      const plan = answerPlan(question(kind, ['AL-1', 'AL-2'], { grantTargets: [{ taskId: 'TASK-AL-1', gate: 'g', action: 'a', pendingReason: null }] }), tasks, false)
      expect(plan.buttons.length, kind).toBeGreaterThan(0)
      expect(plan.blocked, kind).toBe('busy')
      expect(plan.note, kind).toBe(BUSY_NOTE)
    }
  })

  it('stale data blocks answers', () => {
    const plan = answerPlan(question('general', ['AL-1']), TASKS, true)
    expect(plan.blocked).toBe('stale')
    expect(plan.note).toBe(LOAD.stale)
    expect(plan.buttons).toHaveLength(2)
  })
})

describe('holdPlan', () => {
  it('a held task offers release, any other open task offers hold, and an unreadable one offers neither', () => {
    const held = task('AL-1', { group: 'hold', hold: { reason: 'wait', by: 'Dana', at: '2026-12-20T00:00:00Z' } })
    expect(holdPlan(held, false)).toEqual({ action: 'release', label: BUTTON.release, blocked: null })
    expect(holdPlan(task('AL-2'), false)).toEqual({ action: 'hold', label: BUTTON.hold, blocked: null })
    expect(holdPlan(task('AL-3', { unreadable: true }), false).blocked).toBe('unreadable')
    expect(holdPlan(task('AL-3', { busy: true }), false).blocked).toBe('busy')
    expect(holdPlan(task('AL-3'), true).blocked).toBe('stale')
    expect(holdNote(holdPlan(task('AL-3'), true))).toBe(LOAD.stale)
    expect(holdNote(holdPlan(task('AL-3'), false))).toBeNull()
  })
})

describe('validDate and validReason', () => {
  it('dates must be real and not before today', () => {
    expect(validDate('2027-02-30', '2026-12-26')).toBe(false)
    expect(validDate('2026-12-25', '2026-12-26')).toBe(false)
    expect(validDate('2026-12-26', '2026-12-26')).toBe(true)
    expect(validDate('2027-01-15', '2026-12-26')).toBe(true)
    expect(validDate('', '2026-12-26')).toBe(false)
    expect(validDate('26/12/2026', '2026-12-26')).toBe(false)
  })

  it('a reason must be one line of 1 to 200 characters after trimming', () => {
    expect(validReason('')).toBe(false)
    expect(validReason('   ')).toBe(false)
    expect(validReason(' ok ')).toBe(true)
    expect(validReason('a'.repeat(200))).toBe(true)
    expect(validReason('a'.repeat(201))).toBe(false)
    expect(validReason('two\nlines')).toBe(false)
  })
})

describe('dialogView', () => {
  const ctx = { tasks: TASKS, timeZone: TZ, today: '2026-12-26' }
  const q2 = question('general', ['AL-1', 'AL-2'])
  const yes = targetOfAnswer(q2, TASKS, { id: 'answer', answer: 'yes', ask: 'confirm', label: BUTTON.yes, primary: true })
  const notYet = targetOfAnswer(q2, TASKS, { id: 'answer', answer: 'not_yet', ask: 'reason', label: BUTTON.notYet, primary: false })

  it('a confirm dialog names every task and sends the answer once confirmed', () => {
    const view = dialogView(yes, initialDraft(yes), ctx)
    expect(view.sentence).toBe(confirmText('yes', ['AL-1', 'AL-2'], { timeZone: TZ }))
    expect(view.showReason).toBe(false)
    expect(view.showDate).toBe(false)
    expect(view.send).toEqual({ kind: 'answer', body: { questionId: 'TASK-AL-1', answer: 'yes', taskIds: ['TASK-AL-1', 'TASK-AL-2'], text: 'Recorded question' } })
  })

  it('"not yet" starts with its own word as the reason, needs a reason and rejects yesterday', () => {
    const draft = initialDraft(notYet)
    expect(draft).toEqual({ until: '', reason: BUTTON.notYet })
    expect(dialogView(notYet, draft, ctx).send).toEqual({ kind: 'answer', body: { questionId: 'TASK-AL-1', answer: 'not_yet', reason: BUTTON.notYet, taskIds: ['TASK-AL-1', 'TASK-AL-2'], text: 'Recorded question' } })
    expect(dialogView(notYet, { ...draft, reason: '  ' }, ctx)).toMatchObject({ send: null, reasonError: true })
    const yesterday = dialogView(notYet, { until: '2026-12-25', reason: 'x' }, ctx)
    expect(yesterday).toMatchObject({ send: null, dateError: true })
    const dated = dialogView(notYet, { until: '2027-01-15', reason: ' later ' }, ctx)
    expect(dated.send).toEqual({ kind: 'answer', body: { questionId: 'TASK-AL-1', answer: 'not_yet', reason: 'later', until: '2027-01-15', taskIds: ['TASK-AL-1', 'TASK-AL-2'], text: 'Recorded question' } })
    expect(dated.sentence).toBe(confirmText('not_yet', ['AL-1', 'AL-2'], { until: '2027-01-15', timeZone: TZ }))
  })

  it('a date dialog needs a valid date and its sentence follows the date', () => {
    const later = targetOfAnswer(question('check_due', ['AL-1']), TASKS, { id: 'answer', answer: 'later', ask: 'date', label: BUTTON.later, primary: false })
    expect(dialogView(later, initialDraft(later), ctx)).toMatchObject({ send: null, showDate: true, dateRequired: true, dateError: false })
    expect(dialogView(later, { until: '2026-12-25', reason: '' }, ctx)).toMatchObject({ send: null, dateError: true })
    const ok = dialogView(later, { until: '2027-01-15', reason: '' }, ctx)
    expect(ok.sentence).toBe(confirmText('later', ['AL-1'], { until: '2027-01-15', timeZone: TZ }))
    expect(ok.send).toEqual({ kind: 'answer', body: { questionId: 'TASK-AL-1', answer: 'later', until: '2027-01-15', taskIds: ['TASK-AL-1'], text: 'Recorded question' } })
  })

  it('keeping a due gate hold names only the tasks whose date is due', () => {
    const tasks = [task('AL-1', { checkAfter: { at: '2026-12-20', what: 'x', due: true } }), task('AL-2')]
    const q = question('grant', ['AL-1', 'AL-2'], { due: { at: '2026-12-20', what: 'x' } })
    const target = targetOfAnswer(q, tasks, { id: 'answer', answer: 'later', ask: 'date', label: BUTTON.keepHold, primary: false })
    expect(target).toMatchObject({ kind: 'answer', taskIds: ['TASK-AL-1'] })
  })

  it('an answer carries what the dialog showed: the tasks of its sentence and the recorded text, null when there is none', () => {
    const tasks = [task('AL-1', { checkAfter: { at: '2026-12-20', what: 'x', due: true } }), task('AL-2')]
    const q = question('grant', ['AL-1', 'AL-2'], { due: { at: '2026-12-20', what: 'x' }, text: null })
    const target = targetOfAnswer(q, tasks, { id: 'answer', answer: 'later', ask: 'date', label: BUTTON.keepHold, primary: false })
    const body = { questionId: 'TASK-AL-1', answer: 'later', until: '2027-01-15', taskIds: ['TASK-AL-1'], text: null }
    expect(dialogView(target, { until: '2027-01-15', reason: '' }, { ...ctx, tasks }).send).toEqual({ kind: 'answer', body })
    // The page may load again before the press: what is sent stays what the dialog opened with.
    expect(dialogView(target, { until: '2027-01-15', reason: '' }, { ...ctx, tasks: TASKS }).send).toEqual({ kind: 'answer', body })
  })

  it('hold needs a reason (empty to start) and takes an optional date; release is a plain confirm', () => {
    const hold: DialogTarget = { kind: 'hold', taskId: 'TASK-AL-1' }
    expect(initialDraft(hold)).toEqual({ until: '', reason: '' })
    expect(dialogView(hold, initialDraft(hold), ctx)).toMatchObject({ send: null, reasonError: true, showDate: true, dateRequired: false })
    expect(dialogView(hold, { until: '', reason: 'wait for Dana' }, ctx).send).toEqual({ kind: 'hold', taskId: 'TASK-AL-1', body: { reason: 'wait for Dana' } })
    expect(dialogView(hold, { until: '2027-01-15', reason: 'r' }, ctx).send).toEqual({ kind: 'hold', taskId: 'TASK-AL-1', body: { reason: 'r', until: '2027-01-15' } })
    const release: DialogTarget = { kind: 'release', taskId: 'TASK-AL-1' }
    const held = [task('AL-1', { checkAfter: { at: '2027-01-02', what: 'x', due: false } })]
    const view = dialogView(release, initialDraft(release), { ...ctx, tasks: held })
    expect(view.sentence).toBe(confirmText('release', ['AL-1'], { hadDate: '2027-01-02', timeZone: TZ }))
    expect(view.send).toEqual({ kind: 'release', taskId: 'TASK-AL-1' })
    expect(view.title).toBe(DIALOG.title.release)
  })
})

describe('afterWrite and afterDecision', () => {
  const short = (id: string) => id.replace('TASK-', '')
  const resp = { results: [{ taskId: 'TASK-AL-1', outcome: 'done' as const, detail: null }] }

  it('a 200 closes the dialog, reloads and says the result, even when no task was done', () => {
    expect(afterWrite({ ok: true, body: resp }, short)).toEqual({
      close: true, reload: true, error: null, toast: { tone: 'success', text: resultText(resp, short).text },
    })
    const none = { results: [{ taskId: 'TASK-AL-1', outcome: 'busy' as const, detail: null }] }
    expect(afterWrite({ ok: true, body: none }, short)).toMatchObject({ close: true, reload: true, toast: { tone: 'error' } })
  })

  it('gone closes and reloads with its own sentence; any other failure keeps the dialog and does not reload', () => {
    expect(afterWrite({ ok: false, code: 'gone', message: 'm' }, short)).toMatchObject({ close: true, reload: true, toast: { tone: 'error' } })
    for (const code of ['network', 'bad_date', 'bad_reason', 'not_allowed', 'server'] as const) {
      const out = afterWrite({ ok: false, code, message: 'm' }, short)
      expect(out, code).toMatchObject({ close: false, reload: false, toast: null })
      expect(out.error, code).toBeTruthy()
    }
  })

  it('a decision shows its sentence, then the server detail as quoted data, and always reloads', () => {
    const out = afterDecision({ ok: true, body: { outcome: 'applied', decision: 'approve', phase: 'done', gates: [], detail: 'raw detail' } }, 'AL-1')
    expect(out.reload).toBe(true)
    expect(out.toast.tone).toBe('success')
    expect(out.toast.text).toContain('AL-1')
    expect(out.toast.text.endsWith('"raw detail"')).toBe(true)
    const failed = afterDecision({ ok: false, code: 'network', message: 'm' }, 'AL-1')
    expect(failed).toMatchObject({ reload: true, toast: { tone: 'error' } })
  })
})

describe('fix round 1', () => {
  const ctx = { tasks: TASKS, timeZone: TZ, today: '2026-12-26' }
  const q2 = question('general', ['AL-1', 'AL-2'])
  const yes = targetOfAnswer(q2, TASKS, { id: 'answer', answer: 'yes', ask: 'confirm', label: BUTTON.yes, primary: true })

  it('a task awaiting two grants gets one grant button', () => {
    const q = question('grant', ['AL-1', 'AL-2'], {
      grantTargets: [
        { taskId: 'TASK-AL-1', gate: 'g1', action: 'deploy', pendingReason: null },
        { taskId: 'TASK-AL-1', gate: 'g2', action: 'migrate', pendingReason: null },
        { taskId: 'TASK-AL-2', gate: 'g3', action: 'deploy', pendingReason: null },
      ],
    })
    expect(answerPlan(q, TASKS, false).buttons).toEqual([
      { id: 'grant', taskId: 'TASK-AL-1', label: `${BUTTON.grant} AL-1` },
      { id: 'grant', taskId: 'TASK-AL-2', label: `${BUTTON.grant} AL-2` },
    ])
  })

  it('an open dialog is blocked by a busy member or by stale data, for answers, hold and release', () => {
    const busyTasks = [task('AL-1'), task('AL-2', { busy: true }), task('AL-3')]
    const busy = dialogView(yes, initialDraft(yes), { ...ctx, tasks: busyTasks })
    expect(busy).toMatchObject({ blocked: 'busy', note: BUSY_NOTE, send: null })
    const stale = dialogView(yes, initialDraft(yes), { ...ctx, stale: true })
    expect(stale).toMatchObject({ blocked: 'stale', note: LOAD.stale, send: null })
    expect(dialogView(yes, initialDraft(yes), ctx)).toMatchObject({ blocked: null, note: null })
    const hold: DialogTarget = { kind: 'hold', taskId: 'TASK-AL-2' }
    expect(dialogView(hold, { until: '', reason: 'r' }, { ...ctx, tasks: busyTasks }).send).toBeNull()
    expect(dialogView(hold, { until: '', reason: 'r' }, { ...ctx, stale: true })).toMatchObject({ send: null, blocked: 'stale' })
    const release: DialogTarget = { kind: 'release', taskId: 'TASK-AL-2' }
    expect(dialogView(release, initialDraft(release), { ...ctx, tasks: busyTasks })).toMatchObject({ send: null, blocked: 'busy' })
    expect(dialogView(release, initialDraft(release), { ...ctx, stale: true }).send).toBeNull()
  })

  it('a half-typed date counts as an invalid date and blocks confirm', () => {
    const later = targetOfAnswer(question('check_due', ['AL-1']), TASKS, { id: 'answer', answer: 'later', ask: 'date', label: BUTTON.later, primary: false })
    expect(dialogView(later, { until: '', reason: '' }, { ...ctx, dateUnreadable: true })).toMatchObject({ dateError: true, send: null })
    const notYet = targetOfAnswer(q2, TASKS, { id: 'answer', answer: 'not_yet', ask: 'reason', label: BUTTON.notYet, primary: false })
    expect(dialogView(notYet, { until: '', reason: 'r' }, { ...ctx, dateUnreadable: true })).toMatchObject({ dateError: true, send: null })
  })

  it('a dialog notices when its question or hold changed behind it', () => {
    const home = (questions: HomeQuestion[], tasks: HomeTask[] = TASKS) => ({ questions, tasks })
    expect(dialogChanged(yes, home([q2]))).toBe(false)
    expect(dialogChanged(yes, home([]))).toBe(true)
    expect(dialogChanged(yes, home([question('general', ['AL-1', 'AL-2', 'AL-3'])]))).toBe(true)
    expect(dialogChanged(yes, home([question('general', ['AL-2', 'AL-1'], { id: 'TASK-AL-1' })]))).toBe(false)
    expect(dialogChanged(yes, home([question('general', ['AL-1', 'AL-2'], { text: 'Another question' })]))).toBe(true)
    expect(dialogChanged(yes, home([question('check_due', ['AL-1', 'AL-2'])]))).toBe(true)
    const held = task('AL-1', { hold: { reason: 'w', by: 'Dana', at: '2026-12-20T00:00:00Z' } })
    expect(dialogChanged({ kind: 'hold', taskId: 'TASK-AL-1' }, home([], [task('AL-1')]))).toBe(false)
    expect(dialogChanged({ kind: 'hold', taskId: 'TASK-AL-1' }, home([], [held]))).toBe(true)
    expect(dialogChanged({ kind: 'release', taskId: 'TASK-AL-1' }, home([], [held]))).toBe(false)
    expect(dialogChanged({ kind: 'release', taskId: 'TASK-AL-1' }, home([], [task('AL-1')]))).toBe(true)
    expect(dialogChanged({ kind: 'release', taskId: 'TASK-AL-1' }, home([], []))).toBe(true)
  })

  it('a failed task keeps its server detail as quoted data and a lost answer says it is not sure', () => {
    const short = (id: string) => id.replace('TASK-', '')
    const out = afterWrite({ ok: true, body: { results: [{ taskId: 'TASK-AL-1', outcome: 'failed', detail: 'hold set; check date not set: boom' }] } }, short)
    expect(out.toast?.text).toBe(`${resultText({ results: [{ taskId: 'TASK-AL-1', outcome: 'failed', detail: 'hold set; check date not set: boom' }] }, short).text} "hold set; check date not set: boom"`)
    expect(out.toast?.text).not.toContain('ไม่มีงานที่ถูกบันทึก')
    expect(afterWrite({ ok: false, code: 'network', message: 'm' }, short).error).toBe(errorText('network'))
  })

  it('a failed apply after a recorded decision says the decision is recorded and not applied', () => {
    for (const code of ['network', 'server', 'bad_date'] as const) {
      const out = afterDecision({ ok: false, code, message: 'm' }, 'AL-1')
      expect(out).toEqual({ reload: true, toast: { tone: 'error', text: DECISION_NOT_APPLIED } })
    }
  })
})

describe('fix round 2', () => {
  it('keeping a due gate hold notices when the set of due tasks changed behind the dialog', () => {
    const due = { at: '2026-12-20', what: 'x', due: true }
    const before = [task('AL-1', { checkAfter: due }), task('AL-2')]
    const q = question('grant', ['AL-1', 'AL-2'], { due: { at: '2026-12-20', what: 'x' } })
    const target = targetOfAnswer(q, before, { id: 'answer', answer: 'later', ask: 'date', label: BUTTON.keepHold, primary: false })
    expect(dialogChanged(target, { questions: [q], tasks: before })).toBe(false)
    const after = [task('AL-1', { checkAfter: due }), task('AL-2', { checkAfter: due })]
    expect(dialogChanged(target, { questions: [q], tasks: after })).toBe(true)
    const none = [task('AL-1'), task('AL-2')]
    expect(dialogChanged(target, { questions: [q], tasks: none })).toBe(true)
  })

  it('which changed sentence applies is decided by the kind of dialog', () => {
    const answer = targetOfAnswer(question('general', ['AL-1']), TASKS, { id: 'answer', answer: 'yes', ask: 'confirm', label: BUTTON.yes, primary: true })
    expect(changedNotice(answer)).toBe(DIALOG_CHANGED)
    expect(changedNotice({ kind: 'hold', taskId: 'TASK-AL-1' })).toBe(DIALOG_CHANGED_TASK)
    expect(changedNotice({ kind: 'release', taskId: 'TASK-AL-1' })).toBe(DIALOG_CHANGED_TASK)
  })

  it('a change while waiting for a failed answer leads with the error and then says what changed', () => {
    const answer = targetOfAnswer(question('general', ['AL-1']), TASKS, { id: 'answer', answer: 'yes', ask: 'confirm', label: BUTTON.yes, primary: true })
    expect(changedWhileWaiting(answer, 'network')).toBe(`${errorText('network')} ${CHANGED_WHILE_WAITING.answer}`)
    expect(changedWhileWaiting({ kind: 'hold', taskId: 'TASK-AL-1' }, 'server')).toBe(`${errorText('server')} ${CHANGED_WHILE_WAITING.task}`)
    expect(changedWhileWaiting({ kind: 'release', taskId: 'TASK-AL-1' }, 'bad_date')).toBe(`${errorText('bad_date')} ${CHANGED_WHILE_WAITING.task}`)
  })
})
