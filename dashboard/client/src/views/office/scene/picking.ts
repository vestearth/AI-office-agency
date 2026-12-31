// What a click means, from the things under the pointer.
import type * as THREE from 'three';
import { chipAt, type BoardLayout } from '../officeBoard';
import type { OfficeAction } from '../officeState';
import { isShown, pickTarget, type OfficeScene, type PickTarget } from './buildScene';

/** uv is three's: v runs up from the bottom of the board. */
export interface Hit { target: PickTarget; uv?: { x: number; y: number } }

/** Everything a ray meets that can be seen, nearest first. A ray does not skip hidden objects by itself. */
export function hitsAlong(ray: THREE.Raycaster, office: Pick<OfficeScene, 'pickables'>): Hit[] {
  return ray.intersectObjects(office.pickables.filter(isShown), false).flatMap((hit) => {
    const target = pickTarget(hit.object);
    return target === null ? [] : [{ target, uv: hit.uv }];
  });
}

/**
 * hits come nearest first; zoomed = the room the camera is framing, whose chips can be picked.
 * Boards stop a click and glass does not: a robot counts only in front of the first board, and the zoomed room's
 * own board counts before the glass of any other room.
 */
export function clickAction(hits: Hit[], zoomed: string | null, boards: Map<string, BoardLayout>): OfficeAction | null {
  for (const { target, uv } of hits) {
    if (target.kind === 'robot') return { type: 'robot', tool: target.tool, roomKey: target.roomKey };
    if (target.kind !== 'board') continue;
    if (target.roomKey !== zoomed) break;
    const board = boards.get(zoomed);
    const taskId = board !== undefined && uv !== undefined ? chipAt(board, uv.x, 1 - uv.y) : null;
    return taskId === null ? { type: 'room', roomKey: zoomed } : { type: 'task', roomKey: zoomed, taskId };
  }
  const roomKey = hits[0]?.target.roomKey ?? null;
  return roomKey === null ? null : { type: 'room', roomKey };
}
