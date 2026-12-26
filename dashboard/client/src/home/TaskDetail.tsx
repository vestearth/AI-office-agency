import type { ReactNode } from 'react'
import type { HomeTask } from '../../../shared/home'
import { BUSY_NOTE, BUTTON, PAGE_LABEL, daysText, reachLine, reasonText } from './homeText'

export interface TaskDetailProps {
  task: HomeTask | null
  timeZone: string
  /** The hold and release buttons (the next task fills this slot). */
  renderHold: (task: HomeTask) => ReactNode
  onOpenFull: (taskId: string) => void
}

export default function TaskDetail({ task, timeZone, renderHold, onOpenFull }: TaskDetailProps) {
  if (!task) return null
  return (
    <section className="home-detail" aria-label={task.shortId}>
      <h3>{task.title !== '' ? task.title : task.taskId}</h3>
      <dl>
        <dt>{PAGE_LABEL.waiting}</dt><dd>{reasonText(task, timeZone)}</dd>
        <dt>{PAGE_LABEL.idle}</dt><dd>{task.idleDays === null ? '\u2013' : daysText(task.idleDays)}</dd>
        <dt>{PAGE_LABEL.project}</dt><dd>{task.project}</dd>
      </dl>
      {task.group === 'close' && task.reach && <p>{reachLine(task.reach)}</p>}
      {task.busy && <p>{BUSY_NOTE}</p>}
      <div className="home-btns">
        {renderHold(task)}
        <button type="button" className="home-btn" onClick={() => onOpenFull(task.taskId)}>{BUTTON.openFull}</button>
      </div>
    </section>
  )
}
