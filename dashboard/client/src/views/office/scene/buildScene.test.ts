import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import type { HomeGroup, HomeTask } from '../../../../../shared/home';
import { layoutBoard } from '../officeBoard';
import { layoutOffice } from '../officeLayout';
import { buildOffice, type OfficeModel } from '../officeModel';
import { buildOfficeScene, isShown, pickTarget, type OfficeScene, type SceneInput } from './buildScene';
import { colorsFrom } from './officeColors';

const task = (taskId: string, project: string, group: HomeGroup, operator?: string, at = '2026-01-02T00:00:00.000Z'): HomeTask => ({
  taskId, shortId: taskId.replace(/^TASK-/, ''), title: `title ${taskId}`, project, group, rule: 1, reason: { code: 'active' },
  idleDays: 1, unreadable: false, busy: false, answered: null, lastMove: operator ? { operator, at } : null,
});
const project = (name: string, open: number) => ({ name, prefixes: [], open, listed: true });
/** Alpha: claude and grok stand; Beta is empty; codex rests. */
const model = (): OfficeModel => buildOffice({
  projects: [project('Alpha', 3), project('Beta', 0)],
  tasks: [task('TASK-AL-1', 'Alpha', 'you', 'claude'), task('TASK-AL-2', 'Alpha', 'close', 'cursor'), task('TASK-AL-3', 'Alpha', 'hold')],
});
const colors = colorsFrom((n) => (n === '--tone-pick' ? '#b7a2ff' : n === '--tool-claude' ? '#a78bfa' : '#404040'));
const input = (m: OfficeModel, over: Partial<SceneInput> = {}): SceneInput => ({
  model: m, layout: layoutOffice(m), boards: new Map(m.rooms.filter((r) => r.size === 'full').map((r) => [r.key, layoutBoard(r)])), colors, boardCanvas: () => null, ...over,
});
const named = (s: OfficeScene, name: string): THREE.Object3D => {
  const found = s.scene.getObjectByName(name);
  if (!found) throw new Error(`no ${name}`);
  return found;
};
const worldOf = (o: THREE.Object3D) => o.getWorldPosition(new THREE.Vector3());

describe('office scene', () => {
  it('the scene has one group per room, one board per full room, and one robot per place', () => {
    const s = buildOfficeScene(input(model()));
    const names: string[] = [];
    s.scene.traverse((o) => { if (o.name) names.push(o.name); });
    expect(names.filter((n) => /^(room|board|robot):/.test(n)).sort()).toEqual(['board:Alpha', 'robot:claude:Alpha', 'robot:codex:rest', 'robot:grok:Alpha', 'room:Alpha', 'room:Beta']);
  });

  it('pickTarget reads a room, a board and a robot from any child of it', () => {
    const s = buildOfficeScene(input(model()));
    const seen = (name: string) => {
      const out = new Set<string>();
      named(s, name).traverse((o) => out.add(JSON.stringify(pickTarget(o))));
      return [...out].map((t) => JSON.parse(t));
    };
    expect(seen('robot:claude:Alpha')).toEqual([{ kind: 'robot', tool: 'claude', roomKey: 'Alpha' }]);
    expect(seen('robot:codex:rest')).toEqual([{ kind: 'robot', tool: 'codex', roomKey: null }]);
    expect(seen('board:Alpha')).toEqual([{ kind: 'board', roomKey: 'Alpha' }]);
    expect(named(s, 'room:Beta').children.length).toBeGreaterThan(0);
    expect(seen('room:Beta')).toEqual([{ kind: 'room', roomKey: 'Beta' }]);
    expect(pickTarget(s.scene)).toBeNull();
    expect(s.pickables.map((o) => pickTarget(o)?.kind).sort()).toEqual(['board', 'robot', 'robot', 'robot', 'room', 'room']);
  });

  it('a project called rest does not turn its robot into a resting one', () => {
    const m = buildOffice({ projects: [project('rest', 1)], tasks: [task('TASK-RE-1', 'rest', 'you', 'claude')] });
    expect(pickTarget(named(buildOfficeScene(input(m)), 'robot:claude:rest'))).toEqual({ kind: 'robot', tool: 'claude', roomKey: 'rest' });
  });

  it('bounds(null) holds every room and the rest spot; bounds(key) holds that room only', () => {
    // Alpha: x -3.7..3.7, z -6.45..-2.25, 4.7 high. Beta: x -4.95..-2.25, z -1.1..1.1, 1.9 high. Rest spot: radius 1.25 at the origin.
    const s = buildOfficeScene(input(model()));
    const box = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) => new THREE.Box3(new THREE.Vector3(x0, y0, z0), new THREE.Vector3(x1, y1, z1));
    const alpha = box(-3.7, 0, -6.45, 3.7, 4.7, -2.25);
    const beta = box(-4.95, 0, -1.1, -2.25, 1.9, 1.1);
    const rest = box(-1.25, 0, -1.25, 1.25, 1.5, 1.25);
    const all = s.bounds(null);
    expect([alpha, beta, rest].map((b) => all.containsBox(b))).toEqual([true, true, true]);
    const loose = (b: THREE.Box3) => b.clone().expandByScalar(0.001);
    expect(loose(s.bounds('Alpha')).containsBox(alpha)).toBe(true);
    expect([s.bounds('Alpha').intersectsBox(beta), s.bounds('Alpha').intersectsBox(rest)]).toEqual([false, false]);
    expect(loose(s.bounds('Beta')).containsBox(beta)).toBe(true);
    expect([s.bounds('Beta').intersectsBox(alpha), s.bounds('Beta').intersectsBox(rest)]).toEqual([false, false]);
    expect(s.bounds('Nowhere').equals(all)).toBe(true);
  });

  it('anchors carry one label per room and per robot', () => {
    const s = buildOfficeScene(input(model()));
    expect(s.anchors.map((a) => [a.id, a.kind, a.text, a.tool ?? null]).sort()).toEqual([
      ['robot:claude:Alpha', 'robot', 'Claude Code', 'claude'], ['robot:codex:rest', 'robot', 'Codex', 'codex'], ['robot:grok:Alpha', 'robot', 'Grok Build', 'grok'],
      ['room:Alpha', 'room', 'Alpha', null], ['room:Beta', 'room', 'Beta', null],
    ]);
    // A full room is named above its back wall, where only the board's own top is; a small one below its front edge, clear of the robots behind it.
    const spot = (id: string) => { const a = s.anchors.find((x) => x.id === id)!; return [...a.position.toArray().map((n) => Number(n.toFixed(3))), a.below]; };
    expect(spot('room:Alpha')).toEqual([0, 4.7, -6.45, false]);
    expect(spot('room:Beta')).toEqual([-3.6, 0, 1.1, true]);
    s.scene.updateMatrixWorld(true);
    for (const a of s.anchors.filter((x) => x.kind === 'robot')) {
      const at = worldOf(named(s, a.id));
      // On the ground, just in front of the robot's ring, so the label does not cover the board.
      expect([a.position.x, a.position.y]).toEqual([at.x, at.y]);
      expect(a.position.z - at.z).toBeCloseTo(0.6, 5);
      expect(a.below).toBe(true);
    }
  });

  it('a robot stands in front of the board under its chip, with a line up to it', () => {
    const s = buildOfficeScene(input(model()));
    s.scene.updateMatrixWorld(true);
    const board = named(s, 'board:Alpha');
    const face = new THREE.Box3().setFromObject(board);
    const robot = named(s, 'robot:claude:Alpha');
    const at = worldOf(robot);
    // AL-1 is the first chip of the first column: its middle is 108 of 1280 pixels from the left edge.
    expect((at.x - face.min.x) / (face.max.x - face.min.x)).toBeCloseTo(108 / 1280, 3);
    expect(at.z).toBeGreaterThan(face.max.z + 0.5);
    const line = robot.children.find((o): o is THREE.Line => o instanceof THREE.Line && !(o instanceof THREE.LineSegments))!;
    const end = new THREE.Vector3().fromBufferAttribute(line.geometry.getAttribute('position'), 1).applyMatrix4(line.matrixWorld);
    // The line ends inside the first row of chips: 156 to 202 of 720 pixels from the top.
    const v = (face.max.y - end.y) / (face.max.y - face.min.y);
    expect(v).toBeGreaterThanOrEqual(156 / 720);
    expect(v).toBeLessThanOrEqual(202 / 720 + 1e-6);
    expect(end.x).toBeCloseTo(at.x, 5);
    expect(named(s, 'robot:codex:rest').children.some((o) => o instanceof THREE.Line && !(o instanceof THREE.LineSegments))).toBe(false);
  });

  it('moving a robot takes its label along and leaves the end of its line on the chip', () => {
    const s = buildOfficeScene(input(model()));
    const id = 'robot:claude:Alpha';
    const robot = named(s, id);
    const line = robot.children.find((o): o is THREE.Line => o instanceof THREE.Line && !(o instanceof THREE.LineSegments))!;
    const end = () => { s.scene.updateMatrixWorld(true); return new THREE.Vector3().fromBufferAttribute(line.geometry.getAttribute('position'), 1).applyMatrix4(line.matrixWorld); };
    const before = end();
    const home = s.robots.get(id)!;
    s.moveRobot(id, home.clone().add(new THREE.Vector3(2, 0, 1)));
    expect(worldOf(robot).x - home.x).toBeCloseTo(2, 5);
    expect(s.anchors.find((a) => a.id === id)!.position.z - home.z).toBeCloseTo(1.6, 5);
    expect(end().distanceTo(before)).toBeLessThan(1e-5);
    expect(s.robots.get(id)!.x).toBe(home.x);
  });

  it('showing one room hides the other rooms, the rest spot and the plinth', () => {
    const s = buildOfficeScene(input(model()));
    const shown = () => ['room:Alpha', 'board:Alpha', 'robot:claude:Alpha', 'robot:grok:Alpha', 'room:Beta', 'robot:codex:rest'].filter((n) => isShown(named(s, n)));
    const solids = () => { let n = 0; s.scene.traverse((o) => { if (o instanceof THREE.Mesh && isShown(o) && pickTarget(o) === null) n++; }); return n; };
    s.show('Alpha', null);
    expect(shown()).toEqual(['room:Alpha', 'board:Alpha', 'robot:claude:Alpha', 'robot:grok:Alpha']);
    expect(solids()).toBe(0);
    s.show('Beta', null);
    expect(shown()).toEqual(['room:Beta']);
    s.show(null, null);
    expect(shown().length).toBe(6);
    expect(solids()).toBeGreaterThan(0);
  });

  it('zooming to a room in a back row clears the full rooms standing in front of it, and nothing else', () => {
    // Five full rooms: A, B, C in the front row of full rooms, D and E behind them; F is a small room in front of all.
    const keys = ['A', 'B', 'C', 'D', 'E'];
    const m = buildOffice({ projects: [...keys.map((k) => project(k, 1)), project('F', 0)], tasks: keys.map((k) => task(`TASK-${k}-1`, k, 'you')) });
    const s = buildOfficeScene(input(m));
    const shown = () => [...keys, 'F'].filter((k) => isShown(named(s, `room:${k}`)));
    s.show(null, 'D');
    expect(shown()).toEqual(['D', 'E', 'F']);
    s.show(null, 'B');
    expect(shown()).toEqual(['A', 'B', 'C', 'D', 'E', 'F']);
    s.show(null, 'E');
    s.show(null, 'F');
    expect(shown()).toEqual(['A', 'B', 'C', 'D', 'E', 'F']);
  });

  it('the selection is marked in the pick colour at the room, the robot or the chip, and nowhere else', () => {
    const s = buildOfficeScene(input(model()));
    /** Centre of everything visible that is painted in the pick colour. */
    const marked = (): THREE.Box3 => {
      s.scene.updateMatrixWorld(true);
      const box = new THREE.Box3();
      s.scene.traverse((o) => {
        const mat = (o as THREE.Mesh).material as THREE.MeshBasicMaterial | undefined;
        if (mat?.color?.getHexString() === 'b7a2ff' && isShown(o)) box.expandByObject(o);
      });
      return box;
    };
    expect(marked().isEmpty()).toBe(true);
    s.select({ kind: 'room', roomKey: 'Beta' });
    expect(marked().getCenter(new THREE.Vector3()).x).toBeCloseTo(-3.6, 1);
    s.select({ kind: 'robot', tool: 'codex', roomKey: null });
    expect(marked().getCenter(new THREE.Vector3()).x).toBeCloseTo(0, 5);
    expect(marked().getSize(new THREE.Vector3()).x).toBeLessThan(2);
    s.select({ kind: 'robot', tool: 'grok', roomKey: 'Alpha' });
    expect(marked().getCenter(new THREE.Vector3()).x).toBeCloseTo(worldOf(named(s, 'robot:grok:Alpha')).x, 5);
    s.select({ kind: 'task', roomKey: 'Alpha', taskId: 'TASK-AL-1' });
    const face = new THREE.Box3().setFromObject(named(s, 'board:Alpha'));
    const mid = marked().getCenter(new THREE.Vector3());
    expect((mid.x - face.min.x) / (face.max.x - face.min.x)).toBeCloseTo(108 / 1280, 3);
    expect((face.max.y - mid.y) / (face.max.y - face.min.y)).toBeCloseTo(179 / 720, 3);
    s.select(null);
    expect(marked().isEmpty()).toBe(true);
  });

  it('a selected task the board has no place for is marked at the number box of its column', () => {
    const tasks = Array.from({ length: 11 }, (_, i) => task(`TASK-AL-${i + 1}`, 'Alpha', 'you'));
    const s = buildOfficeScene(input(buildOffice({ projects: [project('Alpha', 11)], tasks })));
    s.select({ kind: 'task', roomKey: 'Alpha', taskId: 'TASK-AL-11' });
    s.scene.updateMatrixWorld(true);
    const face = new THREE.Box3().setFromObject(named(s, 'board:Alpha'));
    const mid = new THREE.Box3().setFromObject(named(s, 'mark:chip:Alpha')).getCenter(new THREE.Vector3());
    // Eighth place: second chip of the fourth row, middle at 248, 353 pixels.
    expect((mid.x - face.min.x) / (face.max.x - face.min.x)).toBeCloseTo(248 / 1280, 3);
    expect((face.max.y - mid.y) / (face.max.y - face.min.y)).toBeCloseTo(353 / 720, 3);
  });

  it('dispose frees every geometry and material', () => {
    const s = buildOfficeScene(input(model(), { boardCanvas: () => ({ width: 4, height: 4 }) as HTMLCanvasElement }));
    const spies = new Map<object, ReturnType<typeof vi.spyOn>>();
    const watch = (o: { dispose: () => void }) => { if (!spies.has(o)) spies.set(o, vi.spyOn(o, 'dispose')); };
    let textures = 0;
    s.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) watch(m.geometry);
      for (const mat of m.material ? [m.material].flat() : []) {
        watch(mat);
        const map = (mat as THREE.MeshBasicMaterial).map;
        if (map) { textures++; watch(map); }
      }
    });
    expect(textures).toBe(1);
    expect(spies.size).toBeGreaterThan(10);
    s.dispose();
    expect([...spies.values()].map((x) => x.mock.calls.length)).toEqual([...spies.values()].map(() => 1));
    expect(s.scene.children).toEqual([]);
  });
});
