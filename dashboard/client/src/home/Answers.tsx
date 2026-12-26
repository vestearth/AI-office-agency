import { useCallback, useEffect, useRef, useState } from 'react'
import type { MouseEvent } from 'react'
import type { HomeQuestion, HomeResponse, HomeTask } from '../../../shared/home'
import type { ReviewSummary } from '../../../shared/types'
import { useToast } from '../components/Toast'
import { GrantDialog } from '../views/GrantDialog'
import { QuickDecisionPanel } from '../views/QuickDecisionPanel'
import AnswerDialog, { Portal } from './AnswerDialogs'
import {
  afterDecision, afterWrite, answerPlan, holdNote, holdPlan, shortOf, targetOfAnswer, type DialogSend, type DialogTarget,
} from './homeAnswers'
import { fetchReview, postAnswer, postApplyDecision, postHold, postRelease } from './homeApi'
import { REVIEW_MISSING } from './homeText'
import { todayIn } from './homeState'

/** What is open over the page. `trigger` is the button that opened it, so closing can give it the focus back. */
export type AnswerUi =
  | { kind: 'dialog'; target: DialogTarget; trigger: HTMLElement | null }
  | { kind: 'grant'; taskId: string; trigger: HTMLElement | null }
  | { kind: 'review'; taskId: string; trigger: HTMLElement | null }

function focusQuestion() {
  document.querySelector<HTMLElement>('.home-ask h2')?.focus()
}

export function useAnswerUi() {
  const [ui, setUi] = useState<AnswerUi | null>(null)
  const current = useRef<AnswerUi | null>(null)
  current.current = ui
  // Set when something closed: the page reloads next, and the pressed button may be gone by then.
  const after = useRef<{ trigger: HTMLElement | null } | null>(null)

  const open = useCallback((next: AnswerUi) => setUi(next), [])
  const reset = useCallback(() => setUi(null), [])
  const close = useCallback(() => {
    const trigger = current.current?.trigger ?? null
    setUi(null)
    after.current = { trigger }
    if (trigger && document.contains(trigger)) trigger.focus()
    else focusQuestion()
  }, [])
  /** Call when a new answer of the page arrived. */
  const settle = useCallback(() => {
    const pending = after.current
    after.current = null
    if (pending && !(pending.trigger && document.contains(pending.trigger))) focusQuestion()
  }, [])
  return { ui, open, close, reset, settle }
}

export type OpenAnswerUi = (ui: AnswerUi) => void

export function AnswerButtons({ q, tasks, stale, open }: { q: HomeQuestion; tasks: HomeTask[]; stale: boolean; open: OpenAnswerUi }) {
  const plan = answerPlan(q, tasks, stale)
  return (
    <>
      {plan.buttons.map((b) => {
        const press = (e: MouseEvent<HTMLButtonElement>) => {
          const trigger = e.currentTarget
          if (b.id === 'answer') open({ kind: 'dialog', target: targetOfAnswer(q, tasks, b), trigger })
          else open({ kind: b.id, taskId: b.taskId, trigger })
        }
        return (
          <button key={b.id === 'answer' ? b.answer : `${b.id}-${b.taskId}`} type="button" className="home-btn"
            data-primary={b.id === 'answer' && b.primary ? 'true' : undefined} disabled={plan.blocked !== null} onClick={press}>
            {b.label}
          </button>
        )
      })}
      {plan.note && <p className="home-answer-note">{plan.note}</p>}
    </>
  )
}

export function HoldButton({ task, stale, open }: { task: HomeTask; stale: boolean; open: OpenAnswerUi }) {
  const plan = holdPlan(task, stale)
  const note = holdNote(plan)
  return (
    <>
      <button type="button" className="home-btn" disabled={plan.blocked !== null}
        onClick={(e) => open({ kind: 'dialog', target: { kind: plan.action, taskId: task.taskId }, trigger: e.currentTarget })}>
        {plan.label}
      </button>
      {note && <p className="home-answer-note">{note}</p>}
    </>
  )
}

function ReviewPanel({ taskId, onClose, onDecided }: { taskId: string; onClose: () => void; onDecided: () => void }) {
  const toast = useToast()
  const [review, setReview] = useState<ReviewSummary | null>(null)
  useEffect(() => {
    let alive = true
    fetchReview(taskId).then((found) => {
      if (!alive) return
      if (found) setReview(found)
      else { toast.show(REVIEW_MISSING, 'error'); onClose() }
    })
    return () => { alive = false }
    // The review is read once per opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taskId])
  if (!review) return null
  return <Portal><QuickDecisionPanel review={review} onClose={onClose} onDecided={onDecided} /></Portal>
}

/** Draws whatever is open and carries out what it asks for. Reloading the page is the only way the screen changes. */
export function AnswerLayer({ ui, home, close, reload }: { ui: AnswerUi | null; home: HomeResponse; close: () => void; reload: () => void }) {
  const toast = useToast()
  if (!ui) return null
  const tasks = home.tasks
  const shortIdOf = (id: string) => shortOf(id, tasks)

  if (ui.kind === 'grant') {
    return <Portal><GrantDialog taskId={ui.taskId} onCancel={close} onDone={() => { close(); reload() }} /></Portal>
  }
  if (ui.kind === 'review') {
    const decided = async () => {
      close()
      const out = afterDecision(await postApplyDecision(ui.taskId), shortIdOf(ui.taskId))
      toast.show(out.toast.text, out.toast.tone)
      reload()
    }
    return <ReviewPanel taskId={ui.taskId} onClose={close} onDecided={decided} />
  }
  const send = async (s: DialogSend) => {
    const result = s.kind === 'answer' ? await postAnswer(s.body) : s.kind === 'hold' ? await postHold(s.taskId, s.body) : await postRelease(s.taskId)
    const out = afterWrite(result, shortIdOf)
    if (out.toast) toast.show(out.toast.text, out.toast.tone)
    if (out.close) close()
    if (out.reload) reload()
    return out
  }
  return (
    <Portal>
      <AnswerDialog target={ui.target} tasks={tasks} timeZone={home.timezone} today={todayIn(home.timezone, new Date())} onCancel={close} onSend={send} />
    </Portal>
  )
}
