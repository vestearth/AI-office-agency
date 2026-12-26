import type { HomeAgent, HomeAgentMove } from '../../../shared/home'
import type { ToolSummary } from '../../../shared/usage'
import UsageCard from '../usage/UsageCard'
import { stripLanes } from '../usage/usageState'
import { TOOL_LABEL } from '../usage/usageText'
import { PAGE_LABEL, agentMoveText, agentSummaryText, dateText, shortId } from './homeText'

export interface AgentStripProps {
  agents: HomeAgent[]
  /** AI usage per tool; null when there is none to show. */
  tools: ToolSummary[] | null
  timeZone: string
  usageTimeZone: string
  onOpen: (move: HomeAgentMove) => void
}

/** One lane per AI tool: its recorded history rows, then its usage card. */
export default function AgentStrip({ agents, tools, timeZone, usageTimeZone, onOpen }: AgentStripProps) {
  const lanes = stripLanes(agents, tools)
  if (lanes.length === 0) return null
  return (
    <section className="home-lanes" aria-label={PAGE_LABEL.agents}>
      {lanes.map(({ key, agent, usage }) => (
        <article key={key} className="home-lane">
          {agent ? (
            <>
              <h2 className="home-lane-head">
                <b>{agent.operator}</b>
                <span>{agentSummaryText(agent.last30.rows, agent.last30.tasks)}</span>
              </h2>
              <ol className="home-lane-rows">
                {agent.recent.map((move) => (
                  <li key={`${move.at}-${move.taskId}-${move.action}`}>
                    <time dateTime={move.at}>{dateText(move.at, timeZone)}</time>
                    <span className="home-lane-text">{agentMoveText(move)}</span>
                    <button type="button" className="home-link home-lane-id" title={move.title} onClick={() => onOpen(move)}>{shortId(move.taskId)}</button>
                  </li>
                ))}
              </ol>
            </>
          ) : usage && <h2 className="home-lane-head"><b>{TOOL_LABEL[usage.tool]}</b></h2>}
          {usage && <UsageCard usage={usage} timeZone={usageTimeZone} link />}
        </article>
      ))}
    </section>
  )
}
