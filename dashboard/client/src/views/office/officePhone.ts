// The narrow-screen layout: one room at a time. Pure; the media query hook lives in usePhoneLayout.ts.
import type { UsageTool } from '../../../../shared/usage';
import type { OfficeModel, OfficeRoom } from './officeModel';
import { groupedChips, type GroupedChips } from './officePanelData';
import type { OfficeView, Selection } from './officeState';

/** The narrow breakpoint of the home page (home/home.css). */
export const PHONE_QUERY = '(max-width: 760px)';

/** The chosen room and its open tasks by group in the home order; a group with no task is left out. */
export function phoneSections(model: OfficeModel, roomKey: string | null): { room: OfficeRoom | null; groups: GroupedChips[] } {
  const room = roomKey === null ? null : model.rooms.find((r) => r.key === roomKey) ?? null;
  return { room, groups: room === null ? [] : groupedChips(room) };
}

/** What the narrow layout can show under the list: a task of the room it draws. Anything else stays in the state for the wide layout. */
export function phoneSelection(view: OfficeView): Selection | null {
  const s = view.selection;
  return s !== null && s.kind === 'task' && s.roomKey === view.phoneRoom ? s : null;
}

/** The view the narrow layout draws and lists: the room it shows is the focus, and the selection is one that room holds. */
export function phoneView(view: OfficeView): OfficeView {
  return { focus: view.phoneRoom, selection: phoneSelection(view), phoneRoom: view.phoneRoom };
}

/** The room a tool card takes the phone to: the next room the tool stands in after the current one, or null when it rests. */
export function phoneToolRoom(model: OfficeModel, tool: UsageTool, current: string | null): string | null {
  const keys = model.tools.find((t) => t.tool === tool)?.rooms.map((r) => r.key) ?? [];
  if (keys.length === 0) return null;
  const at = current === null ? -1 : keys.indexOf(current);
  return keys[(at + 1) % keys.length];
}

/** The picture of the whole office is a thing to turn and press; the picture of one room is only a picture. */
export const takesPointer = (only: string | null): boolean => only === null;
