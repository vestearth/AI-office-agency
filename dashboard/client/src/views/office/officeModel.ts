// Rooms and robot places for the 3D office, from the home data alone: no files, no clock.
import type { HomeGroup, HomeResponse } from '../../../../shared/home';
import { shownToolName } from '../../../../shared/toolNames';
import { USAGE_TOOLS, type UsageTool } from '../../../../shared/usage';

/** The project name the data gives to tasks whose id has no prefix. */
export const UNFILED = 'TASK';

export interface OfficeChip {
  taskId: string; shortId: string; title: string; group: HomeGroup;
  tool: UsageTool | null; mover: string | null; movedAt: string | null; idleDays: number | null; unreadable: boolean;
}
/** tasks = open tasks in this room that the tool moved last. */
export interface Standing { tool: UsageTool; taskId: string; at: string; tasks: number }
export interface OfficeRoom { key: string; unfiled: boolean; open: number; size: 'full' | 'small'; chips: OfficeChip[]; standing: Standing[] }
export interface ToolPlace { tool: UsageTool; rooms: { key: string; tasks: number }[]; latest: { roomKey: string; taskId: string; at: string } | null }
export interface OfficeModel { rooms: OfficeRoom[]; tools: ToolPlace[]; resting: UsageTool[] }

/** The robot a recorded operator name stands for; null when the name is outside the roster. */
export function toolOf(operator: string | null | undefined): UsageTool | null {
  if (operator == null) return null;
  const shown = shownToolName(operator.trim()).toLowerCase();
  return USAGE_TOOLS.find((t) => t === shown) ?? null;
}

function standingOf(chips: OfficeChip[]): Standing[] {
  const out: Standing[] = [];
  for (const tool of USAGE_TOOLS) {
    let best: OfficeChip | null = null;
    let count = 0;
    for (const c of chips) {
      if (c.tool !== tool || c.movedAt === null) continue;
      count++;
      if (best === null || Date.parse(c.movedAt) > Date.parse(best.movedAt as string)) best = c;
    }
    if (best !== null) out.push({ tool, taskId: best.taskId, at: best.movedAt as string, tasks: count });
  }
  // Array.sort is stable: equal times keep the roster order built above.
  return out.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

export function buildOffice(home: Pick<HomeResponse, 'projects' | 'tasks'>): OfficeModel {
  const entries = new Map<string, { open: number; listed: boolean }>();
  for (const p of home.projects) {
    const e = entries.get(p.name);
    if (e) { e.open += p.open; e.listed = e.listed || p.listed; } else entries.set(p.name, { open: p.open, listed: p.listed });
  }
  const chipsByRoom = new Map<string, OfficeChip[]>();
  for (const t of home.tasks) {
    const mover = t.lastMove ? shownToolName(t.lastMove.operator) : null;
    const chip: OfficeChip = {
      taskId: t.taskId, shortId: t.shortId, title: t.title, group: t.group,
      tool: t.lastMove ? toolOf(t.lastMove.operator) : null, mover, movedAt: t.lastMove ? t.lastMove.at : null,
      idleDays: t.idleDays, unreadable: t.unreadable,
    };
    const list = chipsByRoom.get(t.project);
    if (list) list.push(chip); else chipsByRoom.set(t.project, [chip]);
  }

  // Settings order first, then projects only the tasks name, in the order the tasks show them.
  const keys = [...entries.keys(), ...[...chipsByRoom.keys()].filter((k) => !entries.has(k))];
  const rooms: OfficeRoom[] = [];
  for (const key of keys) {
    const entry = entries.get(key);
    const chips = chipsByRoom.get(key) ?? [];
    const listed = entry?.listed ?? false;
    const open = entry ? entry.open : chips.length;
    if (!listed && open === 0 && chips.length === 0) continue;
    rooms.push({ key, unfiled: key === UNFILED && !listed, open, size: chips.length > 0 ? 'full' : 'small', chips, standing: standingOf(chips) });
  }

  const tools: ToolPlace[] = USAGE_TOOLS.map((tool) => {
    const placed: ToolPlace['rooms'] = [];
    let latest: ToolPlace['latest'] = null;
    for (const r of rooms) {
      const s = r.standing.find((x) => x.tool === tool);
      if (!s) continue;
      placed.push({ key: r.key, tasks: s.tasks });
      if (latest === null || Date.parse(s.at) > Date.parse(latest.at)) latest = { roomKey: r.key, taskId: s.taskId, at: s.at };
    }
    return { tool, rooms: placed, latest };
  });
  return { rooms, tools, resting: tools.filter((t) => t.rooms.length === 0).map((t) => t.tool) };
}
