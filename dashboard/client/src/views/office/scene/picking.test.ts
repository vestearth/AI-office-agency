import { describe, expect, it } from 'vitest';
import type { HomeGroup } from '../../../../../shared/home';
import { layoutBoard } from '../officeBoard';
import type { OfficeRoom } from '../officeModel';
import { clickAction, type Hit } from './picking';

const room: OfficeRoom = {
  key: 'Alpha', unfiled: false, open: 1, size: 'full', standing: [],
  chips: [{ taskId: 'TASK-AL-1', shortId: 'AL-1', title: 'one', group: 'you' as HomeGroup, tool: null, mover: null, movedAt: null, idleDays: 1, unreadable: false }],
};
const boards = new Map([['Alpha', layoutBoard(room)]]);
const alpha: Hit = { target: { kind: 'room', roomKey: 'Alpha' } };
const beta: Hit = { target: { kind: 'room', roomKey: 'Beta' } };
const robot: Hit = { target: { kind: 'robot', tool: 'claude', roomKey: 'Alpha' } };
// AL-1 covers 44..172 by 156..202 of the 1280 by 720 board; a plane's v runs up from the bottom.
const onChip: Hit = { target: { kind: 'board', roomKey: 'Alpha' }, uv: { x: 108 / 1280, y: 1 - 179 / 720 } };
const offChip: Hit = { target: { kind: 'board', roomKey: 'Alpha' }, uv: { x: 0.9, y: 0.5 } };

describe('what a click in the scene does', () => {
  it('a click on nothing does nothing', () => {
    expect(clickAction([], null, boards)).toBeNull();
  });

  it('the glass of a room in front does not hide a chip of the zoomed room', () => {
    expect(clickAction([beta, alpha, onChip], 'Alpha', boards)).toEqual({ type: 'task', roomKey: 'Alpha', taskId: 'TASK-AL-1' });
    expect(clickAction([beta, alpha, offChip], 'Alpha', boards)).toEqual({ type: 'room', roomKey: 'Alpha' });
    expect(clickAction([beta, alpha, onChip], null, boards)).toEqual({ type: 'room', roomKey: 'Beta' });
  });

  it('a board stops the click: a robot or a zoomed chip behind it is not picked', () => {
    const boardInFront: Hit = { target: { kind: 'board', roomKey: 'Beta' }, uv: { x: 0.5, y: 0.5 } };
    expect(clickAction([alpha, onChip, robot], null, boards)).toEqual({ type: 'room', roomKey: 'Alpha' });
    expect(clickAction([alpha, onChip, robot], 'Alpha', boards)).toEqual({ type: 'task', roomKey: 'Alpha', taskId: 'TASK-AL-1' });
    expect(clickAction([beta, boardInFront, alpha, onChip], 'Alpha', boards)).toEqual({ type: 'room', roomKey: 'Beta' });
  });

  it('a robot wins over the glass around it and the board behind it', () => {
    expect(clickAction([alpha, robot, onChip], 'Alpha', boards)).toEqual({ type: 'robot', tool: 'claude', roomKey: 'Alpha' });
  });

  it('a chip can be picked only while its room is zoomed; before that the click zooms', () => {
    expect(clickAction([alpha, onChip], null, boards)).toEqual({ type: 'room', roomKey: 'Alpha' });
    expect(clickAction([alpha, onChip], 'Beta', boards)).toEqual({ type: 'room', roomKey: 'Alpha' });
    expect(clickAction([alpha, onChip], 'Alpha', boards)).toEqual({ type: 'task', roomKey: 'Alpha', taskId: 'TASK-AL-1' });
    expect(clickAction([alpha, offChip], 'Alpha', boards)).toEqual({ type: 'room', roomKey: 'Alpha' });
  });
});
