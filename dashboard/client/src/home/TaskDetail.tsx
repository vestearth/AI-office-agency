import type { ReactNode } from 'react'
import type { HomeTask } from '../../../shared/home'
import { BUSY_NOTE, BUTTON, PAGE_LABEL, idleText, reachLine, reasonText } from './homeText'

export interface TaskDetailProps {
  task: HomeTask | null
  timeZone: string
  /** The hold and release buttons, drawn after the link to the full task. */
  renderHold: (task: HomeTask) => ReactNode
  onOpenFull: (taskId: string) => void
  /** Hides the detail; the task stays in the list. */
  onHide: () => void
}

export default function TaskDetail({ task, timeZone, renderHold, onOpenFull, onHide }: TaskDetailProps) {
  if (!task) return null
  return (
    <section className="home-detail" data-dock="detail" aria-label={task.shortId}>
      <h3 tabIndex={-1}>{task.title !== '' ? task.title : task.taskId}</h3>
      <dl>
        <dt>{PAGE_LABEL.waiting}</dt><dd>{reasonText(task, timeZone)}</dd>
        <dt>{PAGE_LABEL.idle}</dt><dd>{idleText(task.idleDays)}</dd>
        <dt>{PAGE_LABEL.project}</dt><dd>{task.project}</dd>
      </dl>
      {task.group === 'close' && task.reach && <p>{reachLine(task.reach)}</p>}
      {task.busy && <p>{BUSY_NOTE}</p>}
      <div className="home-btns">
        <button type="button" className="home-btn" onClick={() => onOpenFull(task.taskId)}>{BUTTON.openFull}</button>
        <button type="button" className="home-btn" onClick={onHide}>{BUTTON.hideDetail}</button>
        {renderHold(task)}
      </div>
    </section>
  )
}
