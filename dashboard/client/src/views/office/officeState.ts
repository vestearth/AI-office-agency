// What the office page has focused and selected. Pure: the page and the scene both dispatch into it.
import type { UsageTool } from '../../../../shared/usage';
import type { OfficeModel } from './officeModel';

export type Selection =
  | { kind: 'room'; roomKey: string }
  | { kind: 'robot'; tool: UsageTool; roomKey: string | null }
  | { kind: 'task'; roomKey: string; taskId: string };
export interface OfficeView { focus: string | null; selection: Selection | null; phoneRoom: string | null }
export type OfficeAction =
  | { type: 'room'; roomKey: string } | { type: 'robot'; tool: UsageTool; roomKey: string | null } | { type: 'task'; roomKey: string; taskId: string }
  | { type: 'tool'; tool: UsageTool } | { type: 'overview' } | { type: 'phoneRoom'; roomKey: string } | { type: 'sync' };

/** Rooms with open work first, then the empty ones, each group in model order. */
export function phoneRooms(model: OfficeModel): string[] {
  return [...model.rooms.filter((r) => r.open > 0), ...model.rooms.filter((r) => r.open <= 0)].map((r) => r.key);
}

export function initialView(model: OfficeModel): OfficeView {
  return { focus: null, selection: null, phoneRoom: phoneRooms(model)[0] ?? null };
}

function selectionHolds(selection: Selection, model: OfficeModel): boolean {
  if (selection.kind === 'robot' && selection.roomKey === null) return model.resting.includes(selection.tool);
  const room = model.rooms.find((r) => r.key === (selection as { roomKey: string }).roomKey);
  if (!room) return false;
  if (selection.kind === 'task') return room.chips.some((c) => c.taskId === selection.taskId);
  if (selection.kind === 'robot') return room.standing.some((s) => s.tool === selection.tool);
  return true;
}

/** The plain facts of a key press: tag = the target's tag name in capitals, inPage = the target sits inside the office page. */
export interface KeyFacts { key: string; handled: boolean; inPage: boolean; tag: string; editable: boolean }

/** Escape goes back to the whole office, unless something else took it or it was meant for the menu, a field or text being edited. */
export function leavesRoom({ key, handled, inPage, tag, editable }: KeyFacts): boolean {
  return key === 'Escape' && !handled && inPage && !editable && !['INPUT', 'TEXTAREA', 'SELECT'].includes(tag);
}

export function reduceOffice(view: OfficeView, action: OfficeAction, model: OfficeModel): OfficeView {
  const hasRoom = (key: string) => model.rooms.some((r) => r.key === key);
  switch (action.type) {
    case 'room':
      return hasRoom(action.roomKey) ? { ...view, focus: action.roomKey, selection: { kind: 'room', roomKey: action.roomKey } } : view;
    case 'robot': {
      const selection: Selection = { kind: 'robot', tool: action.tool, roomKey: action.roomKey };
      if (!selectionHolds(selection, model)) return view;
      return action.roomKey === null ? { ...view, selection } : { ...view, focus: action.roomKey, selection };
    }
    case 'task': {
      const selection: Selection = { kind: 'task', roomKey: action.roomKey, taskId: action.taskId };
      return selectionHolds(selection, model) ? { ...view, focus: action.roomKey, selection } : view;
    }
    case 'tool': {
      const place = model.tools.find((t) => t.tool === action.tool);
      if (!place) return view;
      if (place.rooms.length === 0) return { ...view, selection: { kind: 'robot', tool: action.tool, roomKey: null } };
      const keys = place.rooms.map((r) => r.key);
      const cur = view.selection;
      const at = cur !== null && cur.kind === 'robot' && cur.tool === action.tool && cur.roomKey !== null ? keys.indexOf(cur.roomKey) : -1;
      const roomKey = keys[(at + 1) % keys.length];
      return { ...view, focus: roomKey, selection: { kind: 'robot', tool: action.tool, roomKey } };
    }
    case 'overview':
      return view.focus === null && view.selection === null ? view : { ...view, focus: null, selection: null };
    case 'phoneRoom':
      return hasRoom(action.roomKey) ? { focus: action.roomKey, selection: null, phoneRoom: action.roomKey } : view;
    case 'sync': {
      const focus = view.focus !== null && !hasRoom(view.focus) ? null : view.focus;
      const selection = view.selection !== null && !selectionHolds(view.selection, model) ? null : view.selection;
      const phoneRoom = view.phoneRoom === null || !hasRoom(view.phoneRoom) ? initialView(model).phoneRoom : view.phoneRoom;
      return focus === view.focus && selection === view.selection && phoneRoom === view.phoneRoom ? view : { focus, selection, phoneRoom };
    }
  }
}
