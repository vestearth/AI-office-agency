import { useCallback, useEffect, useReducer, useRef } from 'react'
import type { ReactNode } from 'react'
import './home.css'
import type { HomeAgentMove, HomeResponse } from '../../../shared/home'
import { navigateTo } from '../navigation'
import type { FrameCount, FrameHome } from './frameContract'
import { useHome } from './useHome'
import {
  INITIAL_VIEW, centerText, countCards, listEmptyText, reduceView, searchResult, taskGroups, todayIn, visibleQuestions, visibleTasks,
  type HomeView, type HomeViewAction,
} from './homeState'
import { BUTTON, LOAD, agentFoot, attentionLine } from './homeText'
import AgentStrip from './AgentStrip'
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
 * The home page's areas and notice, for the frame. It only reads: the answer and hold buttons are
 * slots that render nothing yet. Call it once, unconditionally; `active` is true while the home
 * section is open (the data loads only then).
 */
export function useHomePage(active: boolean): { home: FrameHome; notice: ReactNode } {
  const { load, reload } = useHome(active)
  const ready = load.status === 'ready' ? load.home : null
  const homeRef = useRef<HomeResponse | null>(ready)
  homeRef.current = ready
  const [view, apply] = useReducer((v: HomeView, a: { action: HomeViewAction; home: HomeResponse }) => reduceView(v, a.action, a.home), INITIAL_VIEW)
  const dispatch = useCallback<Dispatch>((action) => {
    if (homeRef.current) apply({ action, home: homeRef.current })
  }, [])
  // A new answer may no longer hold the selected task or the focused question.
  useEffect(() => { if (ready) dispatch({ type: 'sync' }) }, [ready, dispatch])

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
  return {
    notice: !active ? null : <Notice stale={load.status === 'ready' && load.stale} reachProblem={home.reachProblem} attention={home.attentionElsewhere} onRetry={reload} />,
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
          renderAnswers={() => null}
          onFocus={(questionId) => dispatch({ type: 'focus', questionId })}
          onShowTasks={(questionId) => dispatch({ type: 'show-tasks', questionId })}
        />
      ),
      tasks: (
        <div className="home-tasks">
          <TaskList
            groups={taskGroups(tasks)}
            selected={view.selected}
            narrowed={view.only !== null}
            timeZone={tz}
            empty={listEmptyText(home, view)}
            onSelect={(taskId) => dispatch({ type: 'select', taskId })}
            onClearOnly={() => dispatch({ type: 'clear-only' })}
          />
          <TaskDetail task={selected} timeZone={tz} renderHold={() => null} onOpenFull={open} />
        </div>
      ),
      days: <DaysGrid days={home.days} today={todayIn(tz, new Date())} timeZone={tz} />,
      agents: <AgentStrip agents={home.agents} timeZone={tz} onOpen={openMove} />,
      foot: home.agents.length > 0 ? agentFoot(home.coverage.tasksWithOperator, home.coverage.tasksTotal) : null,
    },
  }
}
