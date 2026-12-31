// The pieces the scene is made of: materials, glass rooms, robots and selection frames.
import * as THREE from 'three';
import { USAGE_TOOLS, type UsageTool } from '../../../../../shared/usage';
import type { Rgba } from '../../../home/tokens';
import { threeColor, type OfficeColors } from './officeColors';

/** Drawing order of see-through things: glass first, then boards, then what lies on a board. */
export const ORDER = { board: 2, onBoard: 3, mark: 4 };
/** head = top of a robot's head above the ground; label = how far in front of its middle its label hangs, clear of the board. */
export const ROBOT = { scale: 1.25, head: 1.5, label: 0.6 };
export const FLOOR = 0.12;

const mixed = (a: Rgba, b: Rgba, share: number): THREE.Color => threeColor(a).lerp(threeColor(b), share);

export type Materials = ReturnType<typeof makeMaterials>;

export function makeMaterials(colors: OfficeColors) {
  const lit = (color: THREE.Color, roughness: number, metalness = 0.1) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
  const glass = (opacity: number) => new THREE.MeshBasicMaterial({ color: threeColor(colors.rim), transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false });
  const edge = (opacity: number) => new THREE.LineBasicMaterial({ color: threeColor(colors.rim), transparent: true, opacity });
  const perTool = <T>(make: (color: THREE.Color) => T) => Object.fromEntries(USAGE_TOOLS.map((t) => [t, make(threeColor(colors.tool[t]))])) as Record<UsageTool, T>;
  return {
    plinth: lit(threeColor(colors.solid), 0.75), plinthEdge: edge(0.4),
    floorFull: lit(mixed(colors.raised, colors.text3, 0.1), 0.4, 0.2), floorSmall: lit(mixed(colors.raised, colors.text3, 0.06), 0.4, 0.2),
    wallBack: glass(0.1), wallLeft: glass(0.08), wallRight: glass(0.035), wallSmall: glass(0.05),
    edgeFull: edge(0.65), edgeSmall: edge(0.32),
    pad: lit(threeColor(colors.raised), 0.5), padRim: new THREE.MeshBasicMaterial({ color: threeColor(colors.text3) }),
    body: lit(mixed(colors.solid, colors.text3, 0.6), 0.5, 0.15), head: lit(threeColor(colors.text1), 0.3),
    tool: perTool((color) => new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide })),
    line: perTool((color) => new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.75 })),
    mark: new THREE.MeshBasicMaterial({ color: threeColor(colors.pick), transparent: true, side: THREE.DoubleSide }),
    markEdge: new THREE.LineBasicMaterial({ color: threeColor(colors.pick), transparent: true }),
    hidden: new THREE.MeshBasicMaterial({ visible: false }),
  };
}

export function mesh(geometry: THREE.BufferGeometry, material: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh {
  const m = new THREE.Mesh(geometry, material);
  m.position.set(x, y, z);
  return m;
}

export function boxEdges(w: number, h: number, d: number, material: THREE.LineBasicMaterial): THREE.LineSegments {
  const box = new THREE.BoxGeometry(w, h, d);
  const lines = new THREE.LineSegments(new THREE.EdgesGeometry(box), material);
  box.dispose();
  return lines;
}

/** A room's floor, glass walls and lit edges, around its middle at ground level. */
export function addGlassRoom(to: THREE.Group, size: { w: number; h: number; d: number }, full: boolean, mats: Materials): void {
  const { w, h, d } = size;
  const back = mesh(new THREE.PlaneGeometry(w, h), full ? mats.wallBack : mats.wallSmall, 0, h / 2, -d / 2);
  const left = mesh(new THREE.PlaneGeometry(d, h), full ? mats.wallLeft : mats.wallSmall, -w / 2, h / 2, 0);
  const right = mesh(new THREE.PlaneGeometry(d, h), mats.wallRight, w / 2, h / 2, 0);
  left.rotation.y = Math.PI / 2;
  right.rotation.y = Math.PI / 2;
  const edges = boxEdges(w, h, d, full ? mats.edgeFull : mats.edgeSmall);
  edges.position.y = h / 2;
  to.add(mesh(new THREE.BoxGeometry(w, FLOOR, d), full ? mats.floorFull : mats.floorSmall, 0, FLOOR / 2, 0), back, left, right, edges);
}

/** Four bars around a w by h rectangle in the xy plane, hidden until something is selected. */
export function makeFrame(name: string, w: number, h: number, thick: number, mats: Materials): THREE.Group {
  const frame = new THREE.Group();
  frame.name = name;
  frame.visible = false;
  for (let i = 0; i < 4; i++) {
    const bar = mesh(new THREE.PlaneGeometry(1, 1), mats.mark);
    bar.renderOrder = ORDER.mark;
    frame.add(bar);
  }
  sizeFrame(frame, w, h, thick);
  return frame;
}

export function sizeFrame(frame: THREE.Group, w: number, h: number, thick: number): void {
  const [top, bottom, left, right] = frame.children;
  for (const [bar, side] of [[top, 1], [bottom, -1]] as const) { bar.position.set(0, (side * h) / 2, 0); bar.scale.set(w + thick, thick, 1); }
  for (const [bar, side] of [[left, -1], [right, 1]] as const) { bar.position.set((side * w) / 2, 0, 0); bar.scale.set(thick, h + thick, 1); }
}

/** A small robot standing at the origin: `mark` is the ring shown when it is selected, `hit` the simple shape a click is tested against. */
export function makeRobot(tool: UsageTool, mats: Materials): { robot: THREE.Group; hit: THREE.Mesh; mark: THREE.Mesh } {
  const robot = new THREE.Group();
  const figure = new THREE.Group();
  figure.scale.setScalar(ROBOT.scale);
  const flat = (geometry: THREE.BufferGeometry, material: THREE.Material, y: number): THREE.Mesh => {
    const m = mesh(geometry, material, 0, y, 0);
    m.rotation.x = -Math.PI / 2;
    return m;
  };
  const head = mesh(new THREE.SphereGeometry(0.2, 28, 18), mats.head, 0, 1.02, 0);
  head.scale.y = 0.86;
  const mark = flat(new THREE.RingGeometry(0.44, 0.54, 48), mats.mark, 0.014);
  mark.visible = false;
  const hit = mesh(new THREE.CylinderGeometry(0.42, 0.42, 1.3, 12), mats.hidden, 0, 0.65, 0);
  figure.add(
    mesh(new THREE.CapsuleGeometry(0.2, 0.38, 6, 18), mats.body, 0, 0.5, 0), head,
    flat(new THREE.TorusGeometry(0.2, 0.036, 10, 36), mats.tool[tool], 1.02), flat(new THREE.TorusGeometry(0.205, 0.02, 8, 36), mats.tool[tool], 0.58),
    flat(new THREE.RingGeometry(0.32, 0.4, 44), mats.tool[tool], 0.012), mark, hit,
  );
  robot.add(figure);
  return { robot, hit, mark };
}
