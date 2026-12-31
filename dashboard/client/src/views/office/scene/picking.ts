// What a click means, from the things under the pointer. Pure: the stage does the ray casting.
import { chipAt, type BoardLayout } from '../officeBoard';
import type { OfficeAction } from '../officeState';
import type { PickTarget } from './buildScene';

/** uv is three's: v runs up from the bottom of the board. */
export interface Hit { target: PickTarget; uv?: { x: number; y: number } }

/** hits come nearest first. zoomed = the room the camera is framing, whose chips can be picked. */
export function clickAction(hits: Hit[], zoomed: string | null, boards: Map<string, BoardLayout>): OfficeAction | null {
  // Rooms are glass: a robot seen through a wall is what the click meant.
  for (const { target } of hits) if (target.kind === 'robot') return { type: 'robot', tool: target.tool, roomKey: target.roomKey };
  const nearest = hits[0]?.target;
  if (nearest === undefined || nearest.kind === 'robot') return null;
  const { roomKey } = nearest;
  const board = boards.get(roomKey);
  if (zoomed === roomKey && board !== undefined) {
    const uv = hits.find((h) => h.target.kind === 'board' && h.target.roomKey === roomKey)?.uv;
    const taskId = uv ? chipAt(board, uv.x, 1 - uv.y) : null;
    if (taskId !== null) return { type: 'task', roomKey, taskId };
  }
  return { type: 'room', roomKey };
}
