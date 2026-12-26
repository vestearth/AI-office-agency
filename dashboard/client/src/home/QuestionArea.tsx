import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import type { HomeQuestion, HomeTask } from '../../../shared/home'
import { BUTTON, PAGE_LABEL, dueLine, questionMeta, questionText, waitText } from './homeText'

export interface QuestionAreaProps {
  /** The visible questions; the first is the main card. */
  questions: HomeQuestion[]
  tasks: HomeTask[]
  timeZone: string
  /** What to say when there is no question. */
  empty: string
  /** The answer buttons of the main card (the next task fills this slot). */
  renderAnswers: (q: HomeQuestion) => ReactNode
  onFocus: (questionId: string) => void
  onShowTasks: (questionId: string) => void
}

export default function QuestionArea({ questions, tasks, timeZone, empty, renderAnswers, onFocus, onShowTasks }: QuestionAreaProps) {
  const [main, ...rest] = questions
  const heading = useRef<HTMLHeadingElement>(null)
  const swapped = useRef(false)
  // The pressed queue row leaves the queue when it becomes the main card: keep focus on the new question.
  useEffect(() => {
    if (!swapped.current) return
    swapped.current = false
    heading.current?.focus()
  }, [main?.id])
  if (!main) return <section className="home-empty" aria-label={PAGE_LABEL.questions}><p>{empty}</p></section>
  const { text, detail } = questionText(main, tasks)
  return (
    <section className="home-questions" aria-label={PAGE_LABEL.questions}>
      <article className="home-ask" data-glass="ask">
        <p className="home-meta">{questionMeta(main, tasks)}</p>
        <h2 ref={heading} tabIndex={-1}>{text}</h2>
        {detail && <p className="home-detail-text">{detail}</p>}
        {main.due && <p className="home-facts">{dueLine(main.due, timeZone)}</p>}
        <div className="home-btns">
          {renderAnswers(main)}
          <button type="button" className="home-btn" onClick={() => onShowTasks(main.id)}>{BUTTON.showTasks}</button>
        </div>
      </article>
      {rest.length > 0 && (
        <ul className="home-queue">
          {rest.map((q) => (
            <li key={q.id}>
              <button type="button" className="home-q" onClick={() => { swapped.current = true; onFocus(q.id) }}>
                <span className="home-q-text">{questionText(q, tasks).text}</span>
                {q.waitingDays !== null && <span className="home-wait">{waitText(q.waitingDays)}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
