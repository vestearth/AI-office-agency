import { useCallback, useEffect, useRef, useState } from 'react'
import type { MouseEvent } from 'react'
import type { HomeQuestion, HomeResponse, HomeTask } from '../../../shared/home'
import type { ReviewSummary } from '../../../shared/types'
import { useToast } from '../components/Toast'
import { GrantDialog } from '../views/GrantDialog'
import { QuickDecisionPanel } from '../views/QuickDecisionPanel'
import AnswerDialog, { Portal } from './AnswerDialogs'
import {
  afterDecision, afterWrite, answerPlan, changedNotice, changedWhileWaiting, dialogChanged, holdNote, holdPlan, shortOf, targetOfAnswer, type DialogSend, type DialogTarget,
} from './homeAnswers'
import { fetchReview, postAnswer, postApplyDecision, postHold, postRelease } from './homeApi'
import { REVIEW_LOAD_FAILED, REVIEW_MISSING } from './homeText'
import { todayIn } from './homeState'

/** What is open over the page. `trigger` is the button that opened it, so closing can give it the focus back. */
export type AnswerUi =
  | { kind: 'dialog'; target: DialogTarget; trigger: HTMLElement | null }
  | { kind: 'grant'; taskId: string; trigger: HTMLElement | null }
  | { kind: 'review'; taskId: string; trigger: HTMLElement | null }

/** Where focus goes when the button that opened something is gone or off: the heading of the area it was in, then one that is always there. */
function focusHeading(ui: AnswerUi | null) {
  const inDetail = ui?.kind === 'dialog' && ui.target.kind !== 'answer'
  const chain = [...(inDetail ? ['.home-detail h3'] : []), '.home-ask h2', '.home-tasks h2']
  for (const selector of chain) {
    const heading = document.querySelector<HTMLElement>(selector)
    if (heading) { heading.focus(); return }
  }
}

const usable = (el: HTMLElement | null): el is HTMLElement => el !== null && document.contains(el) && !(el as HTMLButtonElement).disabled

const focusIsLost = (): boolean => {
  const active = document.activeElement
  return !active || active === document.body || !document.contains(active)
}

export function useAnswerUi() {
  const [ui, setUi] = useState<AnswerUi | null>(null)
  const current = useRef<AnswerUi | null>(null)
  current.current = ui
  // Set when something closed after writing: the page reloads next, and the pressed button may be gone by then.
  const after = useRef<{ trigger: HTMLElement | null; ui: AnswerUi | null } | null>(null)

  const open = useCallback((next: AnswerUi) => setUi(next), [])
  const reset = useCallback(() => { after.current = null; setUi(null) }, [])
  const isOpen = useCallback((candidate: AnswerUi) => current.current === candidate, [])
  /** Closes what is open and gives the pressed button the focus back; `afterReload` when the page is about to reload. */
  const close = useCallback((afterReload: boolean) => {
    const closing = current.current
    const trigger = closing?.trigger ?? null
    setUi(null)
    after.current = afterReload ? { trigger, ui: closing } : null
    if (usable(trigger)) trigger.focus()
    else focusHeading(closing)
  }, [])
  /** Call when a new answer of the page arrived: if the pressed button is gone and focus was lost with it, focus the question. */
  const settle = useCallback(() => {
    const pending = after.current
    after.current = null
    if (pending && !usable(pending.trigger) && focusIsLost()) focusHeading(pending.ui)
  }, [])
  return { ui, open, close, reset, settle, isOpen }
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
      if (found.status === 'found') { setReview(found.review); return }
      toast.show(found.status === 'missing' ? REVIEW_MISSING : REVIEW_LOAD_FAILED, 'error')
      onClose()
    })
    return () => { alive = false }
    // The review is read once per opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taskId])
  if (!review) return null
  return <Portal><QuickDecisionPanel review={review} onClose={onClose} onDecided={onDecided} /></Portal>
}

export interface AnswerLayerProps {
  ui: AnswerUi | null
  home: HomeResponse
  stale: boolean
  isOpen: (ui: AnswerUi) => boolean
  close: (afterReload: boolean) => void
  reload: () => void
}

/** Draws whatever is open and carries out what it asks for. Reloading the page is the only way the screen changes. */
export function AnswerLayer({ ui, home, stale, isOpen, close, reload }: AnswerLayerProps) {
  const toast = useToast()
  const pending = useRef(false)
  const latest = useRef(home)
  latest.current = home
  // The question or hold behind an open dialog changed: close it and send nothing (a request in flight decides for itself).
  useEffect(() => {
    if (ui?.kind === 'dialog' && !pending.current && dialogChanged(ui.target, home)) {
      toast.show(changedNotice(ui.target), 'error')
      close(false)
    }
    // Only a new answer of the page or a newly opened dialog can change what is behind it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [home, ui])
  const cancel = useCallback(() => close(false), [close])
  if (!ui) return null
  const tasks = home.tasks
  const shortIdOf = (id: string) => shortOf(id, tasks)

  if (ui.kind === 'grant') {
    return <Portal><GrantDialog taskId={ui.taskId} onCancel={cancel} onDone={() => { if (isOpen(ui)) close(true); reload() }} /></Portal>
  }
  if (ui.kind === 'review') {
    const decided = async () => {
      if (isOpen(ui)) close(true)
      const out = afterDecision(await postApplyDecision(ui.taskId), shortIdOf(ui.taskId))
      toast.show(out.toast.text, out.toast.tone)
      reload()
    }
    return <ReviewPanel taskId={ui.taskId} onClose={cancel} onDecided={decided} />
  }
  const send = async (s: DialogSend) => {
    pending.current = true
    try {
      const result = s.kind === 'answer' ? await postAnswer(s.body) : s.kind === 'hold' ? await postHold(s.taskId, s.body) : await postRelease(s.taskId)
      const out = afterWrite(result, shortIdOf)
      // A failure that leaves the dialog open is checked again: the question or hold may have changed while the request was out.
      if (!out.close && !result.ok && dialogChanged(ui.target, latest.current)) {
        toast.show(changedWhileWaiting(ui.target, result.code), 'error')
        if (isOpen(ui)) close(true)
        reload()
        return { close: true, reload: true, toast: null, error: null }
      }
      // The toast always shows; only the dialog that sent the request may be closed by its answer.
      if (out.toast) toast.show(out.toast.text, out.toast.tone)
      if (out.close && isOpen(ui)) close(true)
      if (out.reload) reload()
      return out
    } finally {
      pending.current = false
    }
  }
  return (
    <Portal>
      <AnswerDialog target={ui.target} tasks={tasks} timeZone={home.timezone} today={todayIn(home.timezone, new Date())} stale={stale} onCancel={cancel} onSend={send} />
    </Portal>
  )
}
