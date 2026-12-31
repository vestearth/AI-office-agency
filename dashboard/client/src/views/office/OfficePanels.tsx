import { useRef, type Dispatch } from 'react';
import type { ToolSummary, UsageTool } from '../../../../shared/usage';
import { GROUP_LABEL, shortId } from '../../home/homeText';
import { navigateTo } from '../../navigation';
import { TOOL_LABEL } from '../../usage/usageText';
import UsageCard from '../../usage/UsageCard';
import type { OfficeChip, OfficeModel, OfficeRoom } from './officeModel';
import type { OfficeAction, OfficeView } from './officeState';
import { detailOf } from './officePanelData';
import {
  BACK, HEAD_DETAIL, HEAD_ROOMS, HEAD_TOOLS, NO_LAST_TASK, OPEN_TASK, PICK_PROMPT, ROBOT_TASKS_HEAD, USAGE_FAILED, USAGE_LOADING,
  groupHead, idleLine, movedLine, restLine, robotLine, roomOpenLine, roomTitle, toolLastLine, toolPlaceLine,
} from './officeText';

/** What the quota answer allows a tool card to show. */
export interface QuotaFeed { status: 'loading' | 'ready' | 'hidden' | 'failed'; tools: ToolSummary[]; timeZone: string }

interface PanelProps { model: OfficeModel; view: OfficeView; dispatch: Dispatch<OfficeAction> }

const titleOfRoom = (model: OfficeModel) => (key: string): string => {
  const room = model.rooms.find((r) => r.key === key);
  return room ? roomTitle(room) : key;
};

function Dot({ tool }: { tool: UsageTool | null }) {
  return <span className="office-dot" data-tool={tool ?? 'none'} aria-hidden="true" />;
}

export function ToolCards({ model, view, dispatch, quota, timeZone, plain }: PanelProps & { quota: QuotaFeed; timeZone: string; plain?: boolean }) {
  const titleOf = titleOfRoom(model);
  const selected = view.selection !== null && view.selection.kind === 'robot' ? view.selection.tool : null;
  return (
    <section className="office-section" aria-labelledby="office-head-tools">
      <h2 className="office-h" id="office-head-tools">{HEAD_TOOLS}</h2>
      <ul className="office-list">
        {model.tools.map((place) => {
          const latestChip = place.latest === null ? null : model.rooms.find((r) => r.key === place.latest?.roomKey)?.chips.find((c) => c.taskId === place.latest?.taskId) ?? null;
          const usage = quota.tools.find((t) => t.tool === place.tool);
          return (
            <li key={place.tool} className="office-card">
              {(() => {
                const body = (
                  <>
                    <span className="office-pick-name"><Dot tool={place.tool} />{TOOL_LABEL[place.tool]}</span>
                    <span className="office-pick-sub">{toolPlaceLine(place, titleOf)}</span>
                    <span className="office-pick-sub">
                      {place.latest !== null ? toolLastLine(latestChip?.shortId ?? shortId(place.latest.taskId), place.latest.at, timeZone) : NO_LAST_TASK}
                    </span>
                  </>
                );
                // plain = information only (the narrow layout): no button, nothing to press.
                return plain === true
                  ? <div className="office-info">{body}</div>
                  : <button type="button" className="office-pick" aria-pressed={selected === place.tool} onClick={() => dispatch({ type: 'tool', tool: place.tool })}>{body}</button>;
              })()}
              {quota.status === 'ready' && usage && <UsageCard usage={usage} timeZone={quota.timeZone} link={false} />}
              {quota.status === 'loading' && <p className="office-quiet">{USAGE_LOADING}</p>}
              {quota.status === 'failed' && <p className="office-quiet">{USAGE_FAILED}</p>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function RoomList({ model, view, dispatch }: PanelProps) {
  return (
    <section className="office-section" aria-labelledby="office-head-rooms">
      <h2 className="office-h" id="office-head-rooms">{HEAD_ROOMS}</h2>
      <ul className="office-list">
        {model.rooms.map((room: OfficeRoom) => (
          <li key={room.key}>
            <button type="button" className="office-pick" aria-pressed={view.focus === room.key} onClick={() => dispatch({ type: 'room', roomKey: room.key })}>
              <span className="office-pick-name">{roomTitle(room)}</span>
              <span className="office-pick-sub">{roomOpenLine(room.open)}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** selected is given where the list shows which task is chosen (the narrow layout); left out, the button carries no pressed state. */
export function TaskButton({ chip, roomKey, dispatch, extra, selected }: { chip: OfficeChip; roomKey: string; dispatch: Dispatch<OfficeAction>; extra?: string; selected?: boolean }) {
  return (
    <button type="button" className="office-task" aria-pressed={selected} onClick={() => dispatch({ type: 'task', roomKey, taskId: chip.taskId })}>
      <Dot tool={chip.tool} />
      <span className="office-task-id">{chip.shortId}</span>
      <span className="office-task-title">{chip.title}</span>
      {extra !== undefined && <span className="office-pick-sub">{extra}</span>}
    </button>
  );
}

export function Detail({ model, view, dispatch, timeZone }: PanelProps & { timeZone: string }) {
  const detail = detailOf(model, view.selection);
  const head = useRef<HTMLHeadingElement>(null);
  // The buttons below go away when they are pressed; the heading stays, so the focus goes there.
  const go = (action: OfficeAction): void => { dispatch(action); head.current?.focus(); };
  const latest = detail?.kind === 'robot' ? detail.room?.chips.find((c) => c.taskId === detail.latest?.taskId) : undefined;
  return (
    <section className="office-section" aria-labelledby="office-head-detail" aria-live="polite">
      <h2 ref={head} className="office-h" id="office-head-detail" tabIndex={-1}>{HEAD_DETAIL}</h2>
      {view.focus !== null && <button type="button" className="office-btn" onClick={() => go({ type: 'overview' })}>{BACK}</button>}
      {detail === null && <p className="office-quiet">{PICK_PROMPT}</p>}
      {detail?.kind === 'room' && (
        <div className="office-detail">
          <h3 className="office-h3">{roomTitle(detail.room)}</h3>
          <p className="office-quiet">{roomOpenLine(detail.room.open)}</p>
          {detail.groups.map((g) => (
            <div key={g.group} className="office-group">
              <h4 className="office-h4" data-group={g.group}>{groupHead(g.group, g.chips.length)}</h4>
              <ul className="office-list">
                {g.chips.map((c) => <li key={c.taskId}><TaskButton chip={c} roomKey={detail.room.key} dispatch={go} /></li>)}
              </ul>
            </div>
          ))}
        </div>
      )}
      {detail?.kind === 'robot' && (
        <div className="office-detail">
          <h3 className="office-h3"><Dot tool={detail.tool} />{TOOL_LABEL[detail.tool]}</h3>
          {detail.room === null || detail.latest === null ? <p className="office-quiet">{restLine(detail.tool)}</p> : (
            <>
              <p>{robotLine(detail.tool, roomTitle(detail.room), latest?.shortId ?? shortId(detail.latest.taskId), latest?.group ?? 'work')}</p>
              <p className="office-quiet">{movedLine(detail.tool, detail.latest.at, timeZone)}</p>
              <h4 className="office-h4">{ROBOT_TASKS_HEAD}</h4>
              <ul className="office-list">
                {detail.tasks.map((c) => <li key={c.taskId}><TaskButton chip={c} roomKey={detail.room?.key ?? ''} dispatch={go} extra={GROUP_LABEL[c.group]} /></li>)}
              </ul>
            </>
          )}
        </div>
      )}
      {detail?.kind === 'task' && (
        <div className="office-detail">
          <h3 className="office-h3"><Dot tool={detail.chip.tool} />{detail.chip.shortId}</h3>
          <p>{detail.chip.title}</p>
          <p className="office-quiet">{roomTitle(detail.room)} · {GROUP_LABEL[detail.chip.group]}</p>
          <p className="office-quiet">{movedLine(detail.chip.mover, detail.chip.movedAt, timeZone)}</p>
          <p className="office-quiet">{idleLine(detail.chip.idleDays)}</p>
          <button type="button" className="office-btn" onClick={() => navigateTo('monitor', detail.chip.taskId)}>{OPEN_TASK}</button>
        </div>
      )}
    </section>
  );
}
