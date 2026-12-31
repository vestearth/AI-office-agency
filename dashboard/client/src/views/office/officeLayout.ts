// Where rooms, the rest spot and robots go on the plinth, in scene units. Pure: no three.js, no colours.
// Ground plane: x runs to the right, z runs towards the viewer, so "behind" means a smaller z.
import type { UsageTool } from '../../../../shared/usage';
import { chipU, type BoardLayout } from './officeBoard';
import type { OfficeModel, OfficeRoom } from './officeModel';

/** Most full rooms in one row. */
export const ROW_MAX = 3;

/** Sizes start from the chosen sample. gap = clear ground between rooms, rest spot and plinth edge; step = distance between robot steps. */
export const ROOM = {
  full: { w: 7.4, d: 4.2, h: 4.7 },
  small: { w: 2.7, d: 2.2, h: 1.9 },
  gap: 1.0,
  restRadius: 1.25,
  robotGap: 1.1,
  step: 0.85,
};

/** x, z = the room's middle. Row 0 is the front row (small rooms and the rest spot); full rooms are rows 1 and up, each further back. */
export interface PlacedRoom { key: string; size: 'full' | 'small'; row: number; x: number; z: number; w: number; d: number; h: number }
export interface OfficeLayout {
  rooms: PlacedRoom[];
  rest: { x: number; z: number; r: number };
  plinth: { x: number; z: number; w: number; d: number };
}

/** Full rooms per row, front row first, as even as the limit allows with the longer rows first. */
export function rowSizes(fullRooms: number): number[] {
  if (fullRooms <= 0) return [];
  const rows = Math.ceil(fullRooms / ROW_MAX);
  const base = Math.floor(fullRooms / rows);
  const extra = fullRooms % rows;
  return Array.from({ length: rows }, (_, i) => base + (i < extra ? 1 : 0));
}

export function layoutOffice(model: OfficeModel): OfficeLayout {
  const { full, small, gap, restRadius } = ROOM;
  const place = new Map<OfficeRoom, PlacedRoom>();
  const rest = { x: 0, z: 0, r: restRadius };

  // Front row: the rest spot in the middle, small rooms alternately left and right of it, centred on z = 0.
  const front = Math.max(small.d, 2 * restRadius);
  const smalls = model.rooms.filter((r) => r.size === 'small');
  smalls.forEach((room, i) => {
    const side = i % 2 === 0 ? -1 : 1;
    const x = side * (restRadius + gap + small.w / 2 + Math.floor(i / 2) * (small.w + gap));
    place.set(room, { key: room.key, size: 'small', row: 0, x, z: 0, ...small });
  });

  // Full rooms: rows behind the front row, each centred on x = 0.
  const fulls = model.rooms.filter((r) => r.size === 'full');
  let next = 0;
  rowSizes(fulls.length).forEach((count, i) => {
    const row = i + 1;
    const z = -(front / 2 + gap + full.d / 2 + i * (full.d + gap));
    const width = count * full.w + (count - 1) * gap;
    for (let k = 0; k < count; k++) {
      const x = -width / 2 + full.w / 2 + k * (full.w + gap);
      const room = fulls[next++];
      place.set(room, { key: room.key, size: 'full', row, x, z, ...full });
    }
  });

  const rooms = model.rooms.map((r) => place.get(r) as PlacedRoom);
  const feet = [...rooms.map((r) => ({ x0: r.x - r.w / 2, x1: r.x + r.w / 2, z0: r.z - r.d / 2, z1: r.z + r.d / 2 })),
    { x0: -restRadius, x1: restRadius, z0: -restRadius, z1: restRadius }];
  const x0 = Math.min(...feet.map((f) => f.x0)) - gap;
  const x1 = Math.max(...feet.map((f) => f.x1)) + gap;
  const z0 = Math.min(...feet.map((f) => f.z0)) - gap;
  const z1 = Math.max(...feet.map((f) => f.z1)) + gap;
  return { rooms, rest, plinth: { x: (x0 + x1) / 2, z: (z0 + z1) / 2, w: x1 - x0, d: z1 - z0 } };
}

/** u = 0..1 across the board; step counts how many steps the robot stands back from the board towards the viewer (0 = next to it). */
export interface RobotSpot { tool: UsageTool; taskId: string; u: number; step: number }

export function robotSpots(room: OfficeRoom, board: BoardLayout): RobotSpot[] {
  const near = ROOM.robotGap / ROOM.full.w;
  const placed: RobotSpot[] = [];
  for (const s of room.standing) {
    const u = chipU(board, s.taskId) ?? 0.5;
    let step = 0;
    while (placed.some((p) => p.step === step && Math.abs(p.u - u) < near)) step++;
    placed.push({ tool: s.tool, taskId: s.taskId, u, step });
  }
  return placed;
}

/** Resting tools in a line through the rest spot's middle, as far apart as the pad allows. */
export function restSpots(resting: UsageTool[], rest: OfficeLayout['rest']): { tool: UsageTool; x: number; z: number }[] {
  const n = resting.length;
  const spacing = n > 1 ? Math.min(ROOM.robotGap, (2 * (rest.r - 0.3)) / (n - 1)) : 0;
  return resting.map((tool, i) => ({ tool, x: rest.x + (i - (n - 1) / 2) * spacing, z: rest.z }));
}
