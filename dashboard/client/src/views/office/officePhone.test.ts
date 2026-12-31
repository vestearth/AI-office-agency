import { describe, expect, it } from 'vitest';
import type { HomeGroup } from '../../../../shared/home';
import type { OfficeChip, OfficeModel, OfficeRoom } from './officeModel';
import { PHONE_QUERY, phoneSections, phoneSelection, phoneToolRoom, phoneView, takesPointer } from './officePhone';
import type { OfficeView } from './officeState';

const chip = (taskId: string, group: HomeGroup): OfficeChip => ({
  taskId, shortId: taskId.replace(/^TASK-/, ''), title: `title ${taskId}`, group, tool: null, mover: null, movedAt: null, idleDays: 1, unreadable: false,
});
const room = (key: string, chips: OfficeChip[]): OfficeRoom => ({ key, unfiled: false, open: chips.length, size: 'full', chips, standing: [] });
const model = (rooms: OfficeRoom[], tools: OfficeModel['tools'] = []): OfficeModel => ({ rooms, tools, resting: [] });

describe('office phone layout', () => {
  it('the phone lists the chosen room by group, in the home order, without empty groups', () => {
    const alpha = room('Alpha', [chip('TASK-AL-1', 'quiet'), chip('TASK-AL-2', 'you'), chip('TASK-AL-3', 'hold'), chip('TASK-AL-4', 'you'), chip('TASK-AL-5', 'close')]);
    const got = phoneSections(model([room('Beta', [chip('TASK-BE-1', 'work')]), alpha]), 'Alpha');
    expect(got.room?.key).toBe('Alpha');
    expect(got.groups.map((g) => g.group)).toEqual(['you', 'close', 'hold', 'quiet']);
    expect(got.groups.map((g) => g.chips.map((c) => c.taskId))).toEqual([['TASK-AL-2', 'TASK-AL-4'], ['TASK-AL-5'], ['TASK-AL-3'], ['TASK-AL-1']]);
  });

  it('a room with no task has a room and no groups', () => {
    const got = phoneSections(model([room('Alpha', [])]), 'Alpha');
    expect(got.room?.key).toBe('Alpha');
    expect(got.groups).toEqual([]);
  });

  it('no room chosen or a room that is gone gives no room and no groups', () => {
    const m = model([room('Alpha', [chip('TASK-AL-1', 'you')])]);
    expect(phoneSections(m, null)).toEqual({ room: null, groups: [] });
    expect(phoneSections(m, 'Gone')).toEqual({ room: null, groups: [] });
    expect(phoneSections(model([]), 'Alpha')).toEqual({ room: null, groups: [] });
  });

  it('the narrow layout can show a task only in the room it draws', () => {
    const view = (selection: OfficeView['selection']): OfficeView => ({ focus: 'Beta', selection, phoneRoom: 'Alpha' });
    expect(phoneSelection(view({ kind: 'task', roomKey: 'Alpha', taskId: 'TASK-AL-1' }))).toEqual({ kind: 'task', roomKey: 'Alpha', taskId: 'TASK-AL-1' });
    expect(phoneSelection(view({ kind: 'task', roomKey: 'Beta', taskId: 'TASK-BE-1' }))).toBeNull();
    expect(phoneSelection(view({ kind: 'room', roomKey: 'Alpha' }))).toBeNull();
    expect(phoneSelection(view({ kind: 'robot', tool: 'claude', roomKey: 'Alpha' }))).toBeNull();
    expect(phoneSelection(view(null))).toBeNull();
  });

  it('the narrow view frames the room it draws and drops a selection from another room', () => {
    const wide: OfficeView = { focus: 'Beta', selection: { kind: 'task', roomKey: 'Beta', taskId: 'TASK-BE-1' }, phoneRoom: 'Alpha' };
    expect(phoneView(wide)).toEqual({ focus: 'Alpha', selection: null, phoneRoom: 'Alpha' });
    const same: OfficeView = { focus: null, selection: { kind: 'task', roomKey: 'Alpha', taskId: 'TASK-AL-1' }, phoneRoom: 'Alpha' };
    expect(phoneView(same)).toEqual({ focus: 'Alpha', selection: { kind: 'task', roomKey: 'Alpha', taskId: 'TASK-AL-1' }, phoneRoom: 'Alpha' });
  });

  it('a tool card on the phone moves to the next room the tool stands in', () => {
    const m = model([], [
      { tool: 'claude', rooms: [{ key: 'Alpha', tasks: 1 }, { key: 'Beta', tasks: 2 }], latest: null },
      { tool: 'codex', rooms: [], latest: null },
    ]);
    expect(phoneToolRoom(m, 'claude', null)).toBe('Alpha');
    expect(phoneToolRoom(m, 'claude', 'Alpha')).toBe('Beta');
    expect(phoneToolRoom(m, 'claude', 'Beta')).toBe('Alpha');
    expect(phoneToolRoom(m, 'claude', 'Gamma')).toBe('Alpha');
    expect(phoneToolRoom(m, 'codex', 'Alpha')).toBeNull();
    expect(phoneToolRoom(m, 'grok', 'Alpha')).toBeNull();
  });

  it('the picture takes the pointer only when it draws the whole office', () => {
    expect(takesPointer(null)).toBe(true);
    expect(takesPointer('Alpha')).toBe(false);
    expect(takesPointer('')).toBe(false);
  });

  it('the phone query is the narrow breakpoint', () => {
    expect(PHONE_QUERY).toBe('(max-width: 760px)');
  });
});
