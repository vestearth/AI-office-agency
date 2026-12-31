import { describe, expect, it } from 'vitest';
import type { HomeGroup, HomeTask } from '../../../../shared/home';
import { USAGE_TOOLS } from '../../../../shared/usage';
import { buildOffice, toolOf } from './officeModel';

const task = (taskId: string, project: string, group: HomeGroup, operator?: string, at?: string): HomeTask => ({
  taskId, shortId: taskId.replace(/^TASK-/, ''), title: `title ${taskId}`, project, group, rule: 1, reason: { code: 'active' },
  idleDays: 1, unreadable: false, busy: false, answered: null, lastMove: operator && at ? { operator, at } : null,
});

describe('office model', () => {
  it('a listed project always has a room; an unlisted one only while it has an open task', () => {
    const m = buildOffice({ projects: [
      { name: 'Alpha', prefixes: ['AL'], open: 1, listed: true }, { name: 'Beta', prefixes: ['BE'], open: 0, listed: true },
      { name: 'PKG', prefixes: ['PKG'], open: 0, listed: false }, { name: 'TASK', prefixes: [], open: 1, listed: false },
    ], tasks: [task('TASK-AL-1', 'Alpha', 'you'), task('TASK-9', 'TASK', 'work')] });
    expect(m.rooms.map((r) => [r.key, r.size, r.unfiled])).toEqual([['Alpha', 'full', false], ['Beta', 'small', false], ['TASK', 'full', true]]);
  });

  it('a tool stands at its newest task in each room, and one that moved nothing rests', () => {
    const m = buildOffice({ projects: [{ name: 'Alpha', prefixes: ['AL'], open: 3, listed: true }, { name: 'Beta', prefixes: ['BE'], open: 1, listed: true }], tasks: [
      task('TASK-AL-1', 'Alpha', 'you', 'claude', '2026-01-02T00:00:00.000Z'), task('TASK-AL-2', 'Alpha', 'quiet', 'claude', '2026-01-05T00:00:00.000Z'),
      task('TASK-AL-3', 'Alpha', 'other', 'cursor', '2026-01-03T00:00:00.000Z'), task('TASK-BE-1', 'Beta', 'hold', 'claude', '2026-01-01T00:00:00.000Z'),
    ] });
    expect(m.rooms[0].standing).toEqual([{ tool: 'claude', taskId: 'TASK-AL-2', at: '2026-01-05T00:00:00.000Z', tasks: 2 }, { tool: 'grok', taskId: 'TASK-AL-3', at: '2026-01-03T00:00:00.000Z', tasks: 1 }]);
    expect(m.rooms[1].standing.map((s) => s.tool)).toEqual(['claude']);
    expect(m.resting).toEqual(['codex']);
    expect(m.tools.map((t) => t.tool)).toEqual([...USAGE_TOOLS]);
    expect(m.tools.find((t) => t.tool === 'claude')).toEqual({ tool: 'claude', rooms: [{ key: 'Alpha', tasks: 2 }, { key: 'Beta', tasks: 1 }], latest: { roomKey: 'Alpha', taskId: 'TASK-AL-2', at: '2026-01-05T00:00:00.000Z' } });
    expect(m.tools.find((t) => t.tool === 'codex')).toEqual({ tool: 'codex', rooms: [], latest: null });
  });

  it('standing ties on time follow the roster order', () => {
    const at = '2026-01-02T00:00:00.000Z';
    const m = buildOffice({ projects: [{ name: 'Alpha', prefixes: ['AL'], open: 2, listed: true }], tasks: [
      task('TASK-AL-1', 'Alpha', 'you', 'cursor', at), task('TASK-AL-2', 'Alpha', 'you', 'claude', at),
    ] });
    expect(m.rooms[0].standing.map((s) => s.tool)).toEqual(['claude', 'grok']);
  });

  it('a mover outside the roster has no robot and its chip has no tool', () => {
    const m = buildOffice({ projects: [{ name: 'Alpha', prefixes: ['AL'], open: 1, listed: true }], tasks: [task('TASK-AL-1', 'Alpha', 'you', 'antigravity', '2026-01-02T00:00:00.000Z')] });
    expect([m.rooms[0].standing, m.rooms[0].chips[0].tool, m.rooms[0].chips[0].mover]).toEqual([[], null, 'antigravity']);
  });

  it('a chip carries the task fields and null move fields when nothing moved it', () => {
    const m = buildOffice({ projects: [{ name: 'Alpha', prefixes: ['AL'], open: 1, listed: true }], tasks: [task('TASK-AL-1', 'Alpha', 'hold')] });
    expect(m.rooms[0].chips[0]).toEqual({ taskId: 'TASK-AL-1', shortId: 'AL-1', title: 'title TASK-AL-1', group: 'hold', tool: null, mover: null, movedAt: null, idleDays: 1, unreadable: false });
  });

  it('chips keep the order of the tasks', () => {
    const m = buildOffice({ projects: [{ name: 'Alpha', prefixes: ['AL'], open: 3, listed: true }], tasks: [task('TASK-AL-3', 'Alpha', 'you'), task('TASK-AL-1', 'Alpha', 'work'), task('TASK-AL-2', 'Alpha', 'close')] });
    expect(m.rooms[0].chips.map((c) => c.taskId)).toEqual(['TASK-AL-3', 'TASK-AL-1', 'TASK-AL-2']);
  });

  it('two settings entries with one name are one room', () => {
    const m = buildOffice({ projects: [
      { name: 'Alpha', prefixes: ['AL'], open: 1, listed: false }, { name: 'Beta', prefixes: ['BE'], open: 0, listed: true },
      { name: 'Alpha', prefixes: ['AX'], open: 2, listed: true },
    ], tasks: [task('TASK-AL-1', 'Alpha', 'you'), task('TASK-AX-1', 'Alpha', 'work'), task('TASK-AX-2', 'Alpha', 'work')] });
    expect(m.rooms.map((r) => [r.key, r.open, r.chips.length])).toEqual([['Alpha', 3, 3], ['Beta', 0, 0]]);
  });

  it('a task whose project is in no entry still gets a room', () => {
    const m = buildOffice({ projects: [], tasks: [task('TASK-QQ-1', 'QQ', 'you')] });
    expect(m.rooms.map((r) => [r.key, r.size])).toEqual([['QQ', 'full']]);
  });

  it('no projects and no tasks: no rooms, every tool rests', () => {
    const m = buildOffice({ projects: [], tasks: [] });
    expect(m.rooms).toEqual([]);
    expect(m.resting).toEqual([...USAGE_TOOLS]);
  });

  it('toolOf maps the renamed tool and ignores case', () => {
    expect(toolOf('cursor')).toBe('grok');
    expect(toolOf('Codex')).toBe('codex');
    expect(toolOf('  CLAUDE ')).toBe('claude');
    expect(toolOf('gemini')).toBeNull();
    expect(toolOf(null)).toBeNull();
    expect(toolOf(undefined)).toBeNull();
  });
});
