// What the side panel lists for a selection. Pure: the components only draw it.
import { HOME_GROUPS, type HomeGroup } from '../../../../shared/home';
import type { UsageTool } from '../../../../shared/usage';
import type { OfficeChip, OfficeModel, OfficeRoom, Standing } from './officeModel';
import type { Selection } from './officeState';

export interface GroupedChips { group: HomeGroup; chips: OfficeChip[] }
export type Detail =
  | { kind: 'room'; room: OfficeRoom; groups: GroupedChips[] }
  | { kind: 'robot'; tool: UsageTool; room: OfficeRoom | null; latest: Standing | null; tasks: OfficeChip[] }
  | { kind: 'task'; room: OfficeRoom; chip: OfficeChip };

/** A room's tasks by group in the fixed group order; a group with no task is left out. */
export function groupedChips(room: OfficeRoom): GroupedChips[] {
  return HOME_GROUPS
    .map((group) => ({ group, chips: room.chips.filter((c) => c.group === group) }))
    .filter((g) => g.chips.length > 0);
}

/** The open tasks in a room that the tool moved last, in the room's order. */
export function robotTasks(room: OfficeRoom, tool: UsageTool): OfficeChip[] {
  return room.chips.filter((c) => c.tool === tool && c.movedAt !== null);
}

/** What the detail panel shows for a selection; null when nothing is selected or the model no longer holds it. */
export function detailOf(model: OfficeModel, selection: Selection | null): Detail | null {
  if (selection === null) return null;
  if (selection.kind === 'robot' && selection.roomKey === null) {
    return { kind: 'robot', tool: selection.tool, room: null, latest: null, tasks: [] };
  }
  const room = model.rooms.find((r) => r.key === (selection as { roomKey: string }).roomKey);
  if (!room) return null;
  if (selection.kind === 'room') return { kind: 'room', room, groups: groupedChips(room) };
  if (selection.kind === 'robot') {
    return { kind: 'robot', tool: selection.tool, room, latest: room.standing.find((s) => s.tool === selection.tool) ?? null, tasks: robotTasks(room, selection.tool) };
  }
  const chip = room.chips.find((c) => c.taskId === selection.taskId);
  return chip ? { kind: 'task', room, chip } : null;
}
