import type { HomeAgent, HomeAgentMove } from '../../../shared/home'
import { PAGE_LABEL, agentMoveText, agentSummaryText, dateText, shortId } from './homeText'

export interface AgentStripProps {
  agents: HomeAgent[]
  timeZone: string
  onOpen: (move: HomeAgentMove) => void
}

/** One lane per AI tool, from recorded history rows: the latest three moves of each. */
export default function AgentStrip({ agents, timeZone, onOpen }: AgentStripProps) {
  if (agents.length === 0) return null
  return (
    <section className="home-lanes" aria-label={PAGE_LABEL.agents}>
      {agents.map((agent) => (
        <article key={agent.operator} className="home-lane">
          <h2 className="home-lane-head">
            <b>{agent.operator}</b>
            <span>{agentSummaryText(agent.last30.rows, agent.last30.tasks)}</span>
          </h2>
          <ol className="home-lane-rows">
            {agent.recent.slice(0, 3).map((move) => (
              <li key={`${move.at}-${move.taskId}-${move.action}`}>
                <time dateTime={move.at}>{dateText(move.at, timeZone)}</time>
                <span className="home-lane-text">{agentMoveText(move)}</span>
                <button type="button" className="home-link home-lane-id" title={move.title} onClick={() => onOpen(move)}>{shortId(move.taskId)}</button>
              </li>
            ))}
          </ol>
        </article>
      ))}
    </section>
  )
}
