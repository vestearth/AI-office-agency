import { useEffect, useId, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { HomeTask } from '../../../shared/home'
import { initialDraft, dialogView, type DialogSend, type DialogTarget, type WriteOutcome } from './homeAnswers'
import { BUTTON, DIALOG, errorText } from './homeText'

/** Dialogs are drawn on the page body: the frame's glass areas would otherwise hold a fixed box inside themselves. */
export function Portal({ children }: { children: ReactNode }) {
  return createPortal(children, document.body)
}

const FOCUSABLE = 'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), [href], [tabindex]:not([tabindex="-1"])'

export interface AnswerDialogProps {
  target: DialogTarget
  tasks: HomeTask[]
  timeZone: string
  today: string
  onCancel: () => void
  /** Sends the request; resolves with what to do next. The dialog stays open unless `close` is set. */
  onSend: (send: DialogSend) => Promise<WriteOutcome>
}

/** The confirm, date, and reason-with-date dialogs: one component, the fields come from the view. */
export default function AnswerDialog({ target, tasks, timeZone, today, onCancel, onSend }: AnswerDialogProps) {
  const [draft, setDraft] = useState(() => initialDraft(target))
  const [touched, setTouched] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const guard = useRef(false)
  const box = useRef<HTMLDivElement>(null)
  const titleId = useId()
  const view = dialogView(target, draft, { tasks, timeZone, today })

  useEffect(() => {
    const first = box.current?.querySelector<HTMLElement>('input:not(:disabled)') ?? box.current?.querySelector<HTMLElement>('.home-dialog-confirm:not(:disabled)')
    ;(first ?? box.current)?.focus()
  }, [])

  // Esc closes (not while a request is in flight), Tab stays inside. Capture phase and stopPropagation keep a host's own Esc from also firing.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        if (!guard.current) onCancel()
        return
      }
      if (e.key !== 'Tab' || !box.current) return
      const items = [...box.current.querySelectorAll<HTMLElement>(FOCUSABLE)]
      if (items.length === 0) { e.preventDefault(); box.current.focus(); return }
      const active = document.activeElement
      if (!box.current.contains(active)) { e.preventDefault(); items[0].focus() }
      else if (e.shiftKey && active === items[0]) { e.preventDefault(); items[items.length - 1].focus() }
      else if (!e.shiftKey && active === items[items.length - 1]) { e.preventDefault(); items[0].focus() }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onCancel])

  const confirm = async () => {
    if (guard.current || !view.send) return
    guard.current = true
    setPending(true)
    setError(null)
    const out = await onSend(view.send)
    guard.current = false
    if (out.close) return
    setPending(false)
    setError(out.error)
  }

  return (
    <div className="dialog-backdrop" onClick={() => { if (!pending) onCancel() }}>
      <div ref={box} className="dialog home-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} onClick={(e) => e.stopPropagation()}>
        <div className="dialog-header"><span className="dialog-title" id={titleId}>{view.title}</span></div>
        <div className="dialog-body">
          <p className="home-dialog-sentence">{view.sentence}</p>
          {view.showReason && (
            <>
              <label className="dialog-label" htmlFor={`${titleId}-reason`}>{DIALOG.reason}</label>
              <input id={`${titleId}-reason`} className="form-input" value={draft.reason} disabled={pending} aria-invalid={touched && view.reasonError}
                onChange={(e) => { setTouched(true); setDraft({ ...draft, reason: e.target.value }) }} />
              {touched && view.reasonError && <div className="dialog-error">{errorText('bad_reason')}</div>}
            </>
          )}
          {view.showDate && (
            <>
              <label className="dialog-label" htmlFor={`${titleId}-until`}>{view.dateRequired ? DIALOG.until : DIALOG.untilOptional}</label>
              <input id={`${titleId}-until`} className="form-input" type="date" min={today} value={draft.until} disabled={pending} aria-invalid={view.dateError}
                onChange={(e) => setDraft({ ...draft, until: e.target.value })} />
              {view.dateError && <div className="dialog-error">{errorText('bad_date')}</div>}
            </>
          )}
          {error && <div className="dialog-error" role="alert">{error}</div>}
        </div>
        <div className="dialog-footer">
          <button type="button" className="form-button" disabled={pending} onClick={onCancel}>{BUTTON.cancel}</button>
          <button type="button" className="form-button-primary home-dialog-confirm" disabled={!view.send || pending} aria-busy={pending} onClick={confirm}>
            {pending ? DIALOG.sending : BUTTON.confirm}
          </button>
        </div>
      </div>
    </div>
  )
}
