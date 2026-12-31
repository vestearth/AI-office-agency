// Builds the whole office as a three.js scene: plinth, glass rooms with boards, robots and the rest spot. No DOM, no renderer.
import * as THREE from 'three';
import type { UsageTool } from '../../../../../shared/usage';
import { TOOL_LABEL } from '../../../usage/usageText';
import { BOARD, type BoardLayout, type Rect } from '../officeBoard';
import { ROOM, restSpots, robotSpots, type OfficeLayout, type PlacedRoom } from '../officeLayout';
import type { OfficeModel, OfficeRoom } from '../officeModel';
import type { Selection } from '../officeState';
import { roomTitle } from '../officeText';
import { threeColor, type OfficeColors } from './officeColors';
import { FLOOR, ORDER, ROBOT, addGlassRoom, boxEdges, makeFrame, makeMaterials, makeRobot, mesh, sizeFrame } from './parts';

export type PickTarget = { kind: 'room'; roomKey: string } | { kind: 'board'; roomKey: string } | { kind: 'robot'; tool: UsageTool; roomKey: string | null };
export interface SceneInput { model: OfficeModel; layout: OfficeLayout; boards: Map<string, BoardLayout>; colors: OfficeColors; boardCanvas: (roomKey: string) => HTMLCanvasElement | null }
/** id = the name of the object the label belongs to; below = the label hangs under its point instead of sitting on it; roomKey = the room it is in (null = the rest spot) and row = that room's row in the layout. */
export interface SceneAnchor { id: string; kind: 'room' | 'robot'; roomKey: string | null; row: number; position: THREE.Vector3; text: string; tool?: UsageTool; below: boolean }
export interface OfficeScene {
  scene: THREE.Scene;
  bounds: (roomKey: string | null) => THREE.Box3;
  pickables: THREE.Object3D[];
  anchors: SceneAnchor[];
  /** Where each robot belongs, by object name; moveRobot does not change it. */
  robots: Map<string, THREE.Vector3>;
  /** Puts a robot at a point of the ground, with its label; the line's far end stays on the chip. */
  moveRobot: (id: string, to: THREE.Vector3) => void;
  /** Marks the selected room, robot or task in the pick colour; null clears the mark. */
  select: (selection: Selection | null) => void;
  /** only = one room and nothing else (null = the whole office); focus = the zoomed room, which clears the full rooms between it and the viewer. */
  show: (only: string | null, focus: string | null) => void;
  dispose: () => void;
}

const PLINTH_H = 0.36;
const PAD_H = 0.08;
/** The board's place on the back wall: bottom clears the robots' heads, top stays under the room's edge. */
const PANEL = { w: 6.8, h: (6.8 * BOARD.height) / BOARD.width, bottom: 0.82, off: 0.12 };
/** Board to the nearest robot. */
const STAND = 1.4;

export const roomId = (key: string): string => `room:${key}`;
export const boardId = (key: string): string => `board:${key}`;
export const robotId = (tool: UsageTool, key: string | null): string => `robot:${tool}:${key ?? 'rest'}`;

/** What an object belongs to: the nearest robot, board or room around it. */
export function pickTarget(object: THREE.Object3D): PickTarget | null {
  for (let o: THREE.Object3D | null = object; o !== null; o = o.parent) if (o.userData.target) return o.userData.target as PickTarget;
  return null;
}

/** False when the object or anything around it is hidden; a ray does not check this by itself. */
export function isShown(object: THREE.Object3D): boolean {
  for (let o: THREE.Object3D | null = object; o !== null; o = o.parent) if (!o.visible) return false;
  return true;
}

/** Where a task shows on the board: its chip, or the "+N" box of its area when it has no chip there. */
function placeOf(room: OfficeRoom, board: BoardLayout, taskId: string): Rect | null {
  const areas = [...board.columns, board.shelf];
  const chip = areas.flatMap((a) => a.chips).find((c) => c.chip.taskId === taskId);
  if (chip) return chip;
  const group = room.chips.find((c) => c.taskId === taskId)?.group;
  return areas.find((a) => group !== undefined && a.groups.includes(group))?.more ?? null;
}

export function buildOfficeScene(input: SceneInput): OfficeScene {
  const { model, layout, boards, colors } = input;
  const mats = makeMaterials(colors);
  const scene = new THREE.Scene();
  const pickables: THREE.Object3D[] = [];
  const anchors: SceneAnchor[] = [];
  const robots = new Map<string, THREE.Vector3>();
  const parts = new Map<string, { group: THREE.Group; line: THREE.Line | null; lineEnd: THREE.Vector3; anchor: SceneAnchor; mark: THREE.Object3D }>();
  const rooms = new Map<string, { room: OfficeRoom; place: PlacedRoom; group: THREE.Group; marks: THREE.Object3D[]; chipMark: THREE.Group | null }>();

  scene.add(new THREE.HemisphereLight(threeColor(colors.text1), threeColor(colors.raised), 1.6));
  const sun = new THREE.DirectionalLight(threeColor(colors.text1), 1.5);
  sun.position.set(6, 10, 8);
  scene.add(sun);

  const { plinth, rest } = layout;
  const base = new THREE.Group();
  const baseEdge = boxEdges(plinth.w, PLINTH_H, plinth.d, mats.plinthEdge);
  baseEdge.position.set(plinth.x, -PLINTH_H / 2, plinth.z);
  base.add(mesh(new THREE.BoxGeometry(plinth.w, PLINTH_H, plinth.d), mats.plinth, plinth.x, -PLINTH_H / 2, plinth.z), baseEdge);
  const lounge = new THREE.Group();
  lounge.position.set(rest.x, 0, rest.z);
  const padRim = mesh(new THREE.TorusGeometry(rest.r, 0.025, 8, 64), mats.padRim, 0, PAD_H, 0);
  padRim.rotation.x = Math.PI / 2;
  lounge.add(mesh(new THREE.CylinderGeometry(rest.r, rest.r, PAD_H, 48), mats.pad, 0, PAD_H / 2, 0), padRim);
  scene.add(base, lounge);

  /** at and lineTo are in the parent's own coordinates. */
  function addRobot(parent: THREE.Group, tool: UsageTool, roomKey: string | null, row: number, at: THREE.Vector3, lineTo: THREE.Vector3 | null): void {
    const id = robotId(tool, roomKey);
    const { robot, hit, mark } = makeRobot(tool, mats);
    robot.name = id;
    robot.userData.target = { kind: 'robot', tool, roomKey } satisfies PickTarget;
    robot.position.copy(at);
    const home = at.clone().add(parent.position);
    const lineEnd = lineTo === null ? new THREE.Vector3() : lineTo.clone().sub(at);
    let line: THREE.Line | null = null;
    if (lineTo !== null) {
      line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, ROBOT.head, 0), lineEnd]), mats.line[tool]);
      line.renderOrder = ORDER.onBoard;
      line.frustumCulled = false;
      robot.add(line);
    }
    parent.add(robot);
    pickables.push(hit);
    const anchor: SceneAnchor = { id, kind: 'robot', roomKey, row, position: home.clone().setZ(home.z + ROBOT.label), text: TOOL_LABEL[tool], tool, below: true };
    anchors.push(anchor);
    robots.set(id, home);
    parts.set(id, { group: robot, line, lineEnd, anchor, mark });
  }

  function addBoard(group: THREE.Group, room: OfficeRoom, place: PlacedRoom, board: BoardLayout): THREE.Group {
    const canvas = input.boardCanvas(room.key);
    const map = canvas === null ? null : new THREE.CanvasTexture(canvas);
    if (map !== null) { map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8; }
    // Without a drawing the board is a plain sheet in the board's own colour.
    const material = map === null
      ? new THREE.MeshBasicMaterial({ color: threeColor(colors.solid), transparent: true })
      : new THREE.MeshBasicMaterial({ map, transparent: true, alphaTest: 0.05 });
    const z = -place.d / 2 + PANEL.off;
    const middle = PANEL.bottom + PANEL.h / 2;
    const panel = mesh(new THREE.PlaneGeometry(PANEL.w, PANEL.h), material, 0, middle, z);
    panel.name = boardId(room.key);
    panel.userData.target = { kind: 'board', roomKey: room.key } satisfies PickTarget;
    panel.renderOrder = ORDER.board;
    group.add(panel);
    pickables.push(panel);

    for (const spot of robotSpots(room, board)) {
      const chip = placeOf(room, board, spot.taskId);
      const at = new THREE.Vector3((spot.u - 0.5) * PANEL.w, FLOOR, z + STAND + spot.step * ROOM.step);
      const end = chip === null ? null : new THREE.Vector3(at.x, middle + (0.5 - (chip.y + chip.h) / BOARD.height) * PANEL.h, z + 0.03);
      addRobot(group, spot.tool, room.key, place.row, at, end);
    }
    const chipMark = makeFrame(`mark:chip:${room.key}`, 1, 1, 0.05, mats);
    chipMark.position.z = z + 0.04;
    group.add(chipMark);
    return chipMark;
  }

  for (const place of layout.rooms) {
    const room = model.rooms.find((r) => r.key === place.key);
    if (room === undefined) continue;
    const group = new THREE.Group();
    group.name = roomId(room.key);
    group.userData.target = { kind: 'room', roomKey: room.key } satisfies PickTarget;
    group.position.set(place.x, 0, place.z);
    addGlassRoom(group, place, place.size === 'full', mats);
    const hit = mesh(new THREE.BoxGeometry(place.w, place.h, place.d), mats.hidden, 0, place.h / 2, 0);
    pickables.push(hit);
    const markEdge = boxEdges(place.w, place.h, place.d, mats.markEdge);
    markEdge.position.y = place.h / 2;
    markEdge.visible = false;
    const markFloor = makeFrame(`mark:room:${room.key}`, place.w, place.d, place.size === 'full' ? 0.1 : 0.06, mats);
    markFloor.rotation.x = -Math.PI / 2;
    markFloor.position.y = FLOOR + 0.01;
    group.add(hit, markEdge, markFloor);
    // A small room is named at its front edge: above it the name would cover the robots of the row behind.
    const named = place.size === 'full' ? new THREE.Vector3(place.x, place.h, place.z - place.d / 2) : new THREE.Vector3(place.x, 0, place.z + place.d / 2);
    anchors.push({ id: roomId(room.key), kind: 'room', roomKey: room.key, row: place.row, position: named, text: roomTitle(room), below: place.size === 'small' });
    const board = boards.get(room.key);
    const chipMark = place.size === 'full' && board !== undefined ? addBoard(group, room, place, board) : null;
    rooms.set(room.key, { room, place, group, marks: [markEdge, markFloor], chipMark });
    scene.add(group);
  }
  for (const spot of restSpots(model.resting, rest)) addRobot(lounge, spot.tool, null, 0, new THREE.Vector3(spot.x - rest.x, PAD_H, spot.z - rest.z), null);

  return {
    scene, pickables, anchors, robots,
    bounds(roomKey) {
      const place = roomKey === null ? undefined : rooms.get(roomKey)?.place;
      const flat = place ?? plinth;
      const top = place ? place.h : Math.max(ROOM.small.h, ...layout.rooms.map((r) => r.h));
      return new THREE.Box3(
        new THREE.Vector3(flat.x - flat.w / 2, place ? 0 : -PLINTH_H, flat.z - flat.d / 2),
        new THREE.Vector3(flat.x + flat.w / 2, top, flat.z + flat.d / 2),
      );
    },
    moveRobot(id, to) {
      const home = robots.get(id);
      const part = parts.get(id);
      if (home === undefined || part === undefined) return;
      const parent = part.group.parent as THREE.Object3D;
      part.group.position.copy(to).sub(parent.position);
      part.anchor.position.copy(to).setZ(to.z + ROBOT.label);
      if (part.line === null) return;
      const points = part.line.geometry.getAttribute('position');
      points.setXYZ(1, part.lineEnd.x + home.x - to.x, part.lineEnd.y + home.y - to.y, part.lineEnd.z + home.z - to.z);
      points.needsUpdate = true;
    },
    select(selection) {
      for (const { mark } of parts.values()) mark.visible = false;
      for (const { marks, chipMark } of rooms.values()) {
        for (const m of marks) m.visible = false;
        if (chipMark !== null) chipMark.visible = false;
      }
      if (selection === null) return;
      if (selection.kind === 'robot') {
        const part = parts.get(robotId(selection.tool, selection.roomKey));
        if (part !== undefined) part.mark.visible = true;
        return;
      }
      const entry = rooms.get(selection.roomKey);
      if (entry === undefined) return;
      if (selection.kind === 'room') { for (const m of entry.marks) m.visible = true; return; }
      const board = boards.get(selection.roomKey);
      const chip = board === undefined ? null : placeOf(entry.room, board, selection.taskId);
      if (chip === null || entry.chipMark === null) return;
      const unit = PANEL.w / BOARD.width;
      entry.chipMark.position.x = (chip.x + chip.w / 2) * unit - PANEL.w / 2;
      entry.chipMark.position.y = PANEL.bottom + PANEL.h - (chip.y + chip.h / 2) * unit;
      sizeFrame(entry.chipMark, chip.w * unit + 0.06, chip.h * unit + 0.06, 0.05);
      entry.chipMark.visible = true;
    },
    show(only, focus) {
      const row = focus === null ? 0 : rooms.get(focus)?.place.row ?? 0;
      base.visible = only === null;
      lounge.visible = only === null;
      for (const [key, { group, place }] of rooms) group.visible = only === null ? place.row === 0 || place.row >= row : key === only;
    },
    dispose() {
      const used = new Set<{ dispose: () => void }>(Object.values(mats).flatMap((m) => (m instanceof THREE.Material ? [m] : Object.values(m))));
      scene.traverse((o) => {
        const { geometry, material } = o as THREE.Mesh;
        if (geometry) used.add(geometry);
        for (const m of material ? [material].flat() : []) {
          used.add(m);
          const { map } = m as THREE.MeshBasicMaterial;
          if (map) used.add(map);
        }
      });
      for (const thing of used) thing.dispose();
      scene.clear();
    },
  };
}
