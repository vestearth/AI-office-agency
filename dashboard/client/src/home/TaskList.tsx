import type { HomeGroup, HomeTask } from '../../../shared/home'
import { BUSY_NOTE, GROUP_LABEL, PAGE_LABEL, daysText, reachShort, reasonText } from './homeText'

export interface TaskListProps {
  groups: { group: HomeGroup; tasks: HomeTask[] }[]
  selected: string | null
  /** True while the list is cut down to the tasks of one question. */
  narrowed: boolean
  timeZone: string
  /** Shown instead of rows when the list is empty; null shows nothing. */
  empty: string | null
  onSelect: (taskId: string) => void
  onClearOnly: () => void
}

export default function TaskList({ groups, selected, narrowed, timeZone, empty, onSelect, onClearOnly }: TaskListProps) {
  const total = groups.reduce((n, g) => n + g.tasks.length, 0)
  return (
    <section className="home-list-box" aria-label={PAGE_LABEL.tasks}>
      <h2 className="home-h">{PAGE_LABEL.tasks}<span className="home-num">{total}</span></h2>
      {narrowed && <div className="home-narrow"><button type="button" className="home-link" onClick={onClearOnly}>{PAGE_LABEL.backToAll}</button></div>}
      <div className="home-list">
        {groups.map(({ group, tasks }) => (
          <div key={group}>
            <h3 className="home-grp" data-group={group}><span>{GROUP_LABEL[group]}</span><span>{tasks.length}</span></h3>
            <ul className="home-rows">
              {tasks.map((task) => {
                const reach = group === 'close' && task.reach ? reachShort(task.reach) : ''
                return (
                  <li key={task.taskId}>
                    <button type="button" className="home-row" aria-pressed={selected === task.taskId} onClick={() => onSelect(task.taskId)}>
                      <span className="home-id">{task.shortId}</span>
                      <span className="home-title">{task.title}</span>
                      <span className="home-age">{task.idleDays === null ? '\u2013' : daysText(task.idleDays)}</span>
                      <span className="home-reason">
                        {task.busy && <span className="home-busy" role="img" aria-label={BUSY_NOTE} title={BUSY_NOTE}>AI</span>}
                        {reasonText(task, timeZone)}{reach !== '' && ` \u00b7 ${reach}`}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          </div>
        ))}
        {total === 0 && empty !== null && <p className="home-none">{empty}</p>}
      </div>
    </section>
  )
}
