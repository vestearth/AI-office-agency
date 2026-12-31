import { useEffect, useMemo, useRef, type Dispatch } from 'react';
import { LOAD } from '../../home/homeText';
import type { OfficeModel } from './officeModel';
import { phoneRooms, type OfficeAction, type OfficeView } from './officeState';
import { phoneSections, phoneToolRoom, phoneView } from './officePhone';
import OfficeStage from './OfficeStage';
import { Detail, TaskButton, ToolCards, type QuotaFeed } from './OfficePanels';
import { HEAD_ROOMS, SOURCE_NOTE, generatedLine, groupHead, roomOpenLine, roomTitle } from './officeText';

interface PhoneProps {
  model: OfficeModel; view: OfficeView; dispatch: Dispatch<OfficeAction>; quota: QuotaFeed;
  timeZone: string; generatedAt: string; stale: boolean;
}

/** The narrow screen: a room switcher, one room's picture, that room's tasks, then the AI tools. */
export default function OfficeNarrow({ model, view, dispatch, quota, timeZone, generatedAt, stale }: PhoneProps) {
  const shown = useMemo(() => phoneView(view), [view]);
  const { room, groups } = phoneSections(model, view.phoneRoom);
  const switcher = useRef<HTMLDivElement>(null);
  // A tool card takes the phone to a room, so it is the phone's room that moves, never the wide layout's focus.
  const act = (action: OfficeAction): void => {
    if (action.type !== 'tool') { dispatch(action); return; }
    const to = phoneToolRoom(model, action.tool, view.phoneRoom);
    if (to !== null && to !== view.phoneRoom) dispatch({ type: 'phoneRoom', roomKey: to });
  };
  // Keep the chosen room in sight when something other than the switcher chose it.
  useEffect(() => {
    const bar = switcher.current;
    const on = bar?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (bar && on) bar.scrollLeft = Math.max(0, on.offsetLeft - (bar.clientWidth - on.offsetWidth) / 2);
  }, [view.phoneRoom]);
  const byKey = new Map(model.rooms.map((r) => [r.key, r]));
  return (
    <div className="office-page office-phone">
      {stale && <p className="office-quiet office-phone-note" role="status">{LOAD.stale}</p>}
      <div ref={switcher} className="office-switch" role="group" aria-label={HEAD_ROOMS}>
        {phoneRooms(model).map((key) => {
          const r = byKey.get(key);
          return r === undefined ? null : (
            <button key={key} type="button" className="office-switch-btn" aria-pressed={view.phoneRoom === key} onClick={() => dispatch({ type: 'phoneRoom', roomKey: key })}>
              <span className="office-pick-name">{roomTitle(r)}</span>
              <span className="office-pick-sub">{roomOpenLine(r.open)}</span>
            </button>
          );
        })}
      </div>
      <OfficeStage model={model} view={shown} dispatch={dispatch} only={view.phoneRoom} />
      <div className="office-side">
        {room !== null && (
          <section className="office-section" aria-labelledby="office-phone-room">
            <h2 className="office-h3" id="office-phone-room">{roomTitle(room)}</h2>
            <p className="office-quiet">{roomOpenLine(room.open)}</p>
            {groups.map((g) => (
              <div key={g.group} className="office-group">
                <h3 className="office-h4" data-group={g.group}>{groupHead(g.group, g.chips.length)}</h3>
                <ul className="office-list">
                  {g.chips.map((c) => (
                    <li key={c.taskId}>
                      <TaskButton chip={c} roomKey={room.key} dispatch={dispatch}
                        selected={shown.selection?.kind === 'task' && shown.selection.taskId === c.taskId} />
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </section>
        )}
        {shown.selection !== null && <Detail model={model} view={{ ...shown, focus: null }} dispatch={dispatch} timeZone={timeZone} />}
        <ToolCards model={model} view={{ ...shown, selection: null }} dispatch={act} quota={quota} timeZone={timeZone} />
        <p className="office-quiet">{SOURCE_NOTE} · {generatedLine(generatedAt, timeZone)}</p>
      </div>
    </div>
  );
}
