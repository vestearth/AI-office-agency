// Clicks on the real scene: layout, boards, camera and ray casting together, without a renderer.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { HOME_GROUPS, type HomeTask } from '../../../../../shared/home';
import { BOARD, layoutBoard } from '../officeBoard';
import { layoutOffice } from '../officeLayout';
import { buildOffice } from '../officeModel';
import type { OfficeAction } from '../officeState';
import { buildOfficeScene } from './buildScene';
import { VIEW, fitOrtho, marginFor } from './camera';
import { colorsFrom } from './officeColors';
import { clickAction, hitsAlong } from './picking';

const ASPECT = 1.4;
const MOVERS = ['claude', 'codex', 'cursor'];

/** Full rooms A, B, C, ... with four tasks in each of the six groups and all three robots standing. */
function office(count: number) {
  const keys = ['A', 'B', 'C', 'D', 'E'].slice(0, count);
  const tasks = keys.flatMap((key, k) => HOME_GROUPS.flatMap((group, g) => [0, 1, 2, 3].map((i): HomeTask => {
    const n = g * 4 + i;
    return {
      taskId: `TASK-${key}-${n}`, shortId: `${key}-${n}`, title: `title ${n}`, project: key, group, rule: 1, reason: { code: 'active' },
      idleDays: 1, unreadable: false, busy: false, answered: null, lastMove: { operator: MOVERS[n % 3], at: new Date(Date.UTC(2026, 0, 1 + ((n * 7 + k * 5) % 24))).toISOString() },
    };
  })));
  const model = buildOffice({ projects: keys.map((name) => ({ name, prefixes: [], open: 24, listed: true })), tasks });
  const boards = new Map(model.rooms.map((r) => [r.key, layoutBoard(r)]));
  const layout = layoutOffice(model);
  const scene = buildOfficeScene({ model, layout, boards, colors: colorsFrom(() => '#404040'), boardCanvas: () => null });
  const camera = new THREE.OrthographicCamera();
  const look = (zoomed: string | null, turn = 0) => {
    scene.show(null, zoomed);
    const box = scene.bounds(zoomed);
    fitOrtho(camera, box, ASPECT, VIEW.yaw + turn, VIEW.pitch, marginFor(box));
    scene.scene.updateMatrixWorld(true);
  };
  const hitsAt = (point: THREE.Vector3) => {
    const at = point.clone().project(camera);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(at.x, at.y), camera);
    return hitsAlong(ray, scene);
  };
  /** Every chip the board shows, with the middle of its rectangle in the scene. */
  const chips = (key: string) => {
    const board = boards.get(key)!;
    const face = new THREE.Box3().setFromObject(scene.scene.getObjectByName(`board:${key}`)!);
    const size = face.getSize(new THREE.Vector3());
    return [...board.columns, board.shelf].flatMap((a) => a.chips).map((c) => ({
      taskId: c.chip.taskId,
      at: new THREE.Vector3(face.min.x + ((c.x + c.w / 2) / BOARD.width) * size.x, face.max.y - ((c.y + c.h / 2) / BOARD.height) * size.y, face.max.z),
    }));
  };
  /** The chips of a zoomed room whose click does something else than select that chip. */
  const wrongChips = (key: string, turn = 0): { taskId: string; got: OfficeAction | null }[] => {
    look(key, turn);
    return chips(key).map(({ taskId, at }) => ({ taskId, got: clickAction(hitsAt(at), key, boards) }))
      .filter(({ taskId, got }) => got?.type !== 'task' || got.roomKey !== key || got.taskId !== taskId);
  };
  return { layout, scene, boards, look, hitsAt, chips, wrongChips };
}
const rowOf = (o: ReturnType<typeof office>, row: number) => o.layout.rooms.filter((r) => r.row === row).map((r) => r.key);

describe('clicks on the built scene', () => {
  it.each([4, 5])('with %i full rooms every chip of a zoomed room selects its own task', (count) => {
    const o = office(count);
    const front = rowOf(o, 1);
    expect(front).toEqual(count === 4 ? ['A', 'B'] : ['A', 'B', 'C']);
    expect(rowOf(o, 2)).toEqual(count === 4 ? ['C', 'D'] : ['D', 'E']);
    for (const key of [...front, ...rowOf(o, 2)]) {
      expect(o.chips(key).length, key).toBe(24);
      expect(o.wrongChips(key), key).toEqual([]);
    }
  });

  it.each([['left', -1], ['right', 1]])('turned to the limit on the %s, every chip of a zoomed room still selects its own task', (_, side) => {
    const o = office(3);
    for (const key of ['A', 'B', 'C']) expect(o.wrongChips(key, side * VIEW.yawLimit), key).toEqual([]);
  });

  it('in the overview a robot hidden behind a board in the front row is not selected through it', () => {
    const o = office(4);
    o.look(null);
    let covered = 0;
    for (const key of ['C', 'D']) for (const tool of ['claude', 'codex', 'grok']) {
      const feet = o.scene.robots.get(`robot:${tool}:${key}`)!;
      for (const up of [0.2, 0.5, 0.8, 1.1, 1.4]) {
        const hits = o.hitsAt(feet.clone().setY(feet.y + up));
        const robot = hits.findIndex((h) => h.target.kind === 'robot' && h.target.roomKey === key);
        const board = hits.findIndex((h) => h.target.kind === 'board');
        if (robot === -1 || board === -1 || board > robot) continue;
        covered++;
        const got = clickAction(hits, null, o.boards);
        expect(got?.type === 'robot' && got.roomKey === key, `${tool} in ${key} at ${up}`).toBe(false);
      }
    }
    expect(covered).toBeGreaterThan(0);
  });

  it('a room hidden while a back-row room is zoomed cannot be clicked', () => {
    const o = office(4);
    o.look('C');
    const seen = new Set(o.chips('C').flatMap(({ at }) => o.hitsAt(at).map((h) => h.target.roomKey)));
    expect([...seen].filter((k) => k === 'A' || k === 'B')).toEqual([]);
    expect(seen.has('C')).toBe(true);
    const front = o.scene.robots.get('robot:claude:A')!;
    expect(o.hitsAt(front.clone().setY(front.y + 0.8)).filter((h) => h.target.roomKey === 'A')).toEqual([]);
  });
});
