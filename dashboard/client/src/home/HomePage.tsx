import { useCallback, useEffect, useReducer, useRef } from 'react'
import type { ReactNode } from 'react'
import './home.css'
import type { HomeAgentMove, HomeResponse } from '../../../shared/home'
import type { UsageSummaryResponse } from '../../../shared/usage'
import { navigateTo } from '../navigation'
import type { FrameCount, FrameHome } from './frameContract'
import { keepClearOfDock } from './dockClear'
import { useHome } from './useHome'
import {
  INITIAL_VIEW, centerText, countCards, listEmptyText, reduceView, searchResult, taskGroups, todayIn, visibleQuestions, visibleTasks,
  type HomeView, type HomeViewAction,
} from './homeState'
import { BUTTON, LOAD, agentFoot, attentionLine } from './homeText'
import AgentStrip from './AgentStrip'
import { AnswerButtons, AnswerLayer, HoldButton, useAnswerUi } from './Answers'
import DaysGrid from './DaysGrid'
import ProjectPicker from './ProjectPicker'
import QuestionArea from './QuestionArea'
import SearchBox from './SearchBox'
import TaskDetail from './TaskDetail'
import TaskList from './TaskList'

type Dispatch = (action: HomeViewAction) => void

const pending = <div aria-busy="true" />

function Notice({ stale, reachProblem, attention, onRetry }: {
  stale: boolean
  reachProblem: HomeResponse['reachProblem']
  attention: number
  onRetry: () => void
}) {
  if (!stale && !reachProblem && attention <= 0) return null
  return (
    <div className="home-notice">
      {stale && (
        <p className="home-note" role="status" data-tone="problem">
          <span>{LOAD.stale}</span>
          <button type="button" className="home-btn" onClick={onRetry}>{BUTTON.retry}</button>
        </p>
      )}
      {reachProblem && <p className="home-note" data-tone="problem">{reachProblem === 'timeout' ? LOAD.reachTimeout : LOAD.reachFailed}</p>}
      {attention > 0 && (
        <p className="home-note">
          <button type="button" className="home-link" onClick={() => navigateTo('command', null, 'attention')}>{attentionLine(attention)}</button>
        </p>
      )}
    </div>
  )
}

/**
 * The home page's areas and notice, for the frame. The answer and hold buttons and their dialogs
 * write through the home routes; the screen changes only when the page reloads. Call it once, unconditionally; `active` is true while the home
 * section is open (the data loads only then). `usage` is the AI usage summary for the strip, null when there is none to show.
 */
export function useHomePage(active: boolean, usage: UsageSummaryResponse | null): { home: FrameHome; notice: ReactNode } {
  const { load, reload } = useHome(active)
  const ready = load.status === 'ready' ? load.home : null
  const stale = load.status === 'ready' && load.stale
  const answers = useAnswerUi()
  // Leaving the page closes whatever is open over it; a new answer settles where focus goes.
  useEffect(() => { if (!active) answers.reset() }, [active, answers.reset])
  useEffect(() => { if (ready) answers.settle() }, [ready, answers.settle])
  const homeRef = useRef<HomeResponse | null>(ready)
  homeRef.current = ready
  const tasksBox = useRef<HTMLDivElement>(null)
  const hiding = useRef(false)
  const [view, apply] = useReducer((v: HomeView, a: { action: HomeViewAction; home: HomeResponse }) => reduceView(v, a.action, a.home), INITIAL_VIEW)
  const dispatch = useCallback<Dispatch>((action) => {
    if (homeRef.current) apply({ action, home: homeRef.current })
  }, [])
  // A new answer may no longer hold the selected task or the focused question.
  useEffect(() => { if (ready) dispatch({ type: 'sync' }) }, [ready, dispatch])
  const dock = () => tasksBox.current?.querySelector('[data-dock="detail"]') ?? null
  // A frame may pin the detail over the list: the row just chosen must not end up behind it.
  useEffect(() => { keepClearOfDock(tasksBox.current?.querySelector('.home-row[aria-pressed="true"]') ?? null, dock()) }, [view.selected])

  const cards: FrameCount[] = countCards(ready, view, load.status).map((card) => ({
    ...card,
    onSelect: () => dispatch({ type: 'group', group: card.group }),
  }))

  if (!ready) {
    const failed = load.status === 'failed'
    return {
      notice: null,
      home: {
        counts: cards,
        search: failed ? null : pending,
        projectPicker: failed ? null : pending,
        questions: failed ? (
          <section className="home-failed" role="alert">
            <p>{LOAD.failed}</p>
            <p className="home-failed-why">{load.status === 'failed' ? load.error : ''}</p>
            <button type="button" className="home-btn" onClick={reload}>{BUTTON.retry}</button>
          </section>
        ) : <div aria-busy="true" role="status" aria-label={LOAD.loading} />,
        tasks: failed ? null : pending,
        days: failed ? null : pending,
        agents: failed ? null : pending,
        foot: null,
      },
    }
  }

  const home = ready
  const tz = home.timezone
  const tasks = visibleTasks(home, view)
  const open = (taskId: string) => navigateTo('monitor', taskId)
  const openMove = (move: HomeAgentMove) => (move.open ? dispatch({ type: 'select', taskId: move.taskId }) : open(move.taskId))
  const selected = view.selected === null ? null : home.tasks.find((t) => t.taskId === view.selected) ?? null
  // The hide button goes away with the detail: focus moves to the row it belonged to, or to the list when that row is not shown.
  // That row may be far from where the reader is. A pointer press leaves the page where it is; a key press
  // lets the page follow, so the focus a keyboard user moves next stays in sight.
  const hideDetail = (byKeyboard: boolean) => {
    const box = tasksBox.current
    const next = box?.querySelector<HTMLElement>('.home-row[aria-pressed="true"]') ?? box?.querySelector<HTMLElement>('.home-list-box h2')
    // The detail is about to go: nothing has to be scrolled clear of it.
    hiding.current = true
    try { next?.focus({ preventScroll: !byKeyboard }) } finally { hiding.current = false }
    dispatch({ type: 'clear-selected' })
  }
  return {
    notice: !active ? null : (
      <>
        <Notice stale={stale} reachProblem={home.reachProblem} attention={home.attentionElsewhere} onRetry={reload} />
        <AnswerLayer ui={answers.ui} home={home} stale={stale} isOpen={answers.isOpen} close={answers.close} reload={reload} />
      </>
    ),
    home: {
      counts: cards,
      search: (
        <SearchBox
          query={view.query}
          result={searchResult(home, view)}
          onQuery={(text) => dispatch({ type: 'query', text })}
          onEnter={() => dispatch({ type: 'enter' })}
          onEscape={() => dispatch({ type: 'escape' })}
          onOpenClosed={open}
        />
      ),
      projectPicker: <ProjectPicker projects={home.projects} selected={view.project} onSelect={(name) => dispatch({ type: 'project', name })} />,
      questions: (
        <QuestionArea
          questions={visibleQuestions(home, view)}
          tasks={home.tasks}
          timeZone={tz}
          empty={centerText(home, view)}
          renderAnswers={(q) => <AnswerButtons key={q.id} q={q} tasks={home.tasks} stale={stale} open={answers.open} />}
          onFocus={(questionId) => dispatch({ type: 'focus', questionId })}
          onShowTasks={(questionId) => dispatch({ type: 'show-tasks', questionId })}
        />
      ),
      tasks: (
        <div className="home-tasks" ref={tasksBox} onFocus={(e) => { if (!hiding.current) keepClearOfDock(e.target, dock()) }}>
          <TaskList
            groups={taskGroups(tasks)}
            selected={view.selected}
            narrowed={view.only !== null}
            timeZone={tz}
            empty={listEmptyText(home, view)}
            onSelect={(taskId) => dispatch({ type: 'toggle', taskId })}
            onClearOnly={() => dispatch({ type: 'clear-only' })}
          />
          <TaskDetail task={selected} timeZone={tz} renderHold={(t) => <HoldButton task={t} stale={stale} open={answers.open} />} onOpenFull={open} onHide={hideDetail} />
        </div>
      ),
      days: <DaysGrid days={home.days} today={todayIn(tz, new Date())} timeZone={tz} />,
      agents: <AgentStrip agents={home.agents} tools={usage?.tools ?? null} timeZone={tz} usageTimeZone={usage?.timezone ?? tz} onOpen={openMove} />,
      foot: home.agents.length > 0 ? agentFoot(home.coverage.tasksWithOperator, home.coverage.tasksTotal) : null,
    },
  }
}
