// Runs the 3D stage on a real page: renderer, labels, pointer and moves. Draws only when something changed; no loop of its own.
import * as THREE from 'three';
import { GROUP_LABEL } from '../../home/homeText';
import { BOARD, layoutBoard, type BoardLayout } from './officeBoard';
import { layoutOffice } from './officeLayout';
import type { OfficeModel } from './officeModel';
import type { OfficeAction, OfficeView } from './officeState';
import { EMPTY_COLUMN, roomOpenLine, roomTitle } from './officeText';
import { drawBoard } from './scene/boardTexture';
import { buildOfficeScene, isShown, pickTarget, robotId, roomId, type OfficeScene } from './scene/buildScene';
import { VIEW, clampYaw, fitOrtho, marginFor } from './scene/camera';
import { spreadLabels } from './scene/labels';
import { boxBetween, progress, robotStarts } from './scene/motion';
import type { OfficeColors } from './scene/officeColors';
import { clickAction, hitsAlong, type Hit } from './scene/picking';
import { takesPointer } from './officePhone';

/** only = the single room to draw; null = the whole office. */
export interface StageInput { model: OfficeModel; view: OfficeView; only: string | null }
export interface StageEngine { update: (input: StageInput) => void; dispose: () => void }

/** Canvas pixels per board pixel, so a zoomed board stays sharp. */
const BOARD_SCALE = 2;
/** Stage width in pixels from which the whole office also names its robots. */
const ROBOT_NAMES_FROM = 560;
const DRAG_START = 5;
const DRAG_TURN = 0.004;

/** The fonts the board is drawn with; a canvas does not ask for them by itself. */
async function boardFonts(colors: OfficeColors): Promise<void> {
  const thai = Object.values(GROUP_LABEL).join('') + EMPTY_COLUMN;
  const wanted = [`600 38px ${colors.fontSans}`, `500 26px ${colors.fontSans}`, `400 24px ${colors.fontSans}`, `500 22px ${colors.fontMono}`];
  await Promise.all(wanted.map((font) => document.fonts.load(font, `${thai} Aa0`))).catch(() => undefined);
  await document.fonts.ready;
}

/** Throws when the browser cannot give a WebGL context. */
export function createStageEngine(host: HTMLElement, colors: OfficeColors, act: (action: OfficeAction) => void): StageEngine {
  const canvas = document.createElement('canvas');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setClearAlpha(0);
  const labelLayer = document.createElement('div');
  labelLayer.className = 'office-labels';
  host.append(canvas, labelLayer);

  const camera = new THREE.OrthographicCamera();
  const still = window.matchMedia('(prefers-reduced-motion: reduce)');
  const ray = new THREE.Raycaster();
  let input: StageInput | null = null;
  let modelKey = '';
  let fontsIn = false;
  let gone = false;
  let office: OfficeScene | null = null;
  let boards = new Map<string, BoardLayout>();
  let labels: { el: HTMLElement; w: number; h: number }[] = [];
  /** What the camera frames now; it lags behind the target while a move runs. */
  let box = new THREE.Box3();
  const robotsAt = new Map<string, THREE.Vector3>();
  let turn = 0;
  let frame = 0;

  const zoomed = (): string | null => (input === null ? null : input.only ?? input.view.focus);

  function placeLabels(w: number, h: number): void {
    if (office === null) return;
    const { scene, anchors } = office;
    const room = zoomed();
    const shown = anchors.flatMap((a, i) => {
      const { el, w: lw, h: lh } = labels[i];
      const at = a.position.clone().project(camera);
      const object = scene.getObjectByName(a.id);
      // While one room is framed only its own names show; its neighbours are just background.
      // On a small stage the whole office has room for the rooms' names only; the robots' colours and the panel tell the tools apart.
      if (a.kind === 'robot' && room === null && w < ROBOT_NAMES_FROM) { el.hidden = true; return []; }
      const wanted = object !== undefined && isShown(object) && (room === null || pickTarget(object)?.roomKey === room);
      const inside = wanted && Math.abs(at.x) <= 1 && Math.abs(at.y) <= 1;
      el.hidden = !inside;
      return inside ? [{ id: String(i), x: ((at.x + 1) / 2) * w - lw / 2, y: ((1 - at.y) / 2) * h + (a.below ? 2 : -lh - 2), w: lw, h: lh }] : [];
    });
    for (const spot of spreadLabels(shown, { w, h })) labels[Number(spot.id)].el.style.transform = `translate(${Math.round(spot.x)}px, ${Math.round(spot.y)}px)`;
  }

  function render(): void {
    const w = host.clientWidth;
    const h = host.clientHeight;
    if (office === null || w === 0 || h === 0) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    if (renderer.getPixelRatio() !== ratio) renderer.setPixelRatio(ratio);
    const size = renderer.getSize(new THREE.Vector2());
    if (size.x !== w || size.y !== h) renderer.setSize(w, h, false);
    fitOrtho(camera, box, w / h, VIEW.yaw + turn, VIEW.pitch, marginFor(box));
    renderer.render(office.scene, camera);
    placeLabels(w, h);
  }

  /** Brings the camera and every robot to where they belong, in one short move or at once. */
  function settle(instant: boolean): void {
    cancelAnimationFrame(frame);
    if (office === null) return;
    const { bounds, robots, moveRobot } = office;
    const from = box;
    const to = bounds(zoomed());
    const starts = robotStarts(robotsAt, robots);
    const put = (k: number): void => {
      box = boxBetween(from, to, k);
      robotsAt.clear();
      for (const [id, home] of robots) {
        const start = starts.get(id);
        const at = start === undefined ? home.clone() : start.clone().lerp(home, k);
        moveRobot(id, at);
        robotsAt.set(id, at);
      }
      render();
    };
    if (instant || still.matches || document.hidden || (starts.size === 0 && from.equals(to))) { put(1); return; }
    const began = performance.now();
    const step = (now: number): void => {
      const k = progress(now - began);
      put(k);
      if (k < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
  }

  function boardCanvas(model: OfficeModel, key: string): HTMLCanvasElement | null {
    const sheet = document.createElement('canvas');
    sheet.width = BOARD.width * BOARD_SCALE;
    sheet.height = BOARD.height * BOARD_SCALE;
    const ctx = sheet.getContext('2d');
    const room = model.rooms.find((r) => r.key === key);
    const board = boards.get(key);
    if (ctx === null || room === undefined || board === undefined) return null;
    ctx.scale(BOARD_SCALE, BOARD_SCALE);
    drawBoard(ctx, board, { title: roomTitle(room), openLine: roomOpenLine(room.open), empty: EMPTY_COLUMN, labels: GROUP_LABEL }, colors);
    return sheet;
  }

  function makeLabels(): void {
    const els = (office?.anchors ?? []).map((a) => {
      const el = document.createElement('div');
      el.className = 'office-label';
      el.dataset.kind = a.kind;
      if (a.tool !== undefined) {
        const dot = document.createElement('span');
        dot.className = 'office-dot';
        dot.dataset.tool = a.tool;
        el.append(dot);
      }
      el.append(a.text);
      return el;
    });
    labelLayer.replaceChildren(...els);
    labels = els.map((el) => ({ el, w: el.offsetWidth, h: el.offsetHeight }));
  }

  function mark(): void {
    if (office === null || input === null) return;
    const { selection } = input.view;
    office.select(selection);
    const picked = selection === null || selection.kind === 'task' ? null : selection.kind === 'room' ? roomId(selection.roomKey) : robotId(selection.tool, selection.roomKey);
    office.anchors.forEach((a, i) => { labels[i].el.toggleAttribute('data-picked', a.id === picked); });
  }

  function rebuild(): void {
    if (input === null || !fontsIn) return;
    const { model, only } = input;
    const first = office === null;
    office?.dispose();
    boards = new Map(model.rooms.filter((r) => r.size === 'full').map((r) => [r.key, layoutBoard(r)]));
    office = buildOfficeScene({ model, layout: layoutOffice(model), boards, colors, boardCanvas: (key) => boardCanvas(model, key) });
    office.show(only, zoomed());
    makeLabels();
    mark();
    settle(first);
  }

  function hitsAt(x: number, y: number): Hit[] {
    const area = canvas.getBoundingClientRect();
    if (office === null || x < area.left || x > area.right || y < area.top || y > area.bottom) return [];
    ray.setFromCamera(new THREE.Vector2(((x - area.left) / area.width) * 2 - 1, 1 - ((y - area.top) / area.height) * 2), camera);
    return hitsAlong(ray, office);
  }

  let down: { id: number; x: number; y: number; turn: number; moved: boolean } | null = null;
  const onDown = (e: PointerEvent): void => {
    // One room drawn alone is a picture: no drag, no click.
    if (input !== null && !takesPointer(input.only)) return;
    if (e.isPrimary && e.button === 0) down = { id: e.pointerId, x: e.clientX, y: e.clientY, turn, moved: false };
  };
  const onMove = (e: PointerEvent): void => {
    if (down === null || e.pointerId !== down.id) return;
    // The button was let go where the page could not see it.
    if (e.buttons === 0) { down = null; return; }
    if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > DRAG_START) down.moved = true;
    if (!down.moved) return;
    const next = clampYaw(down.turn - (e.clientX - down.x) * DRAG_TURN);
    if (next === turn) return;
    turn = next;
    render();
  };
  const onUp = (e: PointerEvent): void => {
    if (down === null || e.pointerId !== down.id) return;
    const { moved } = down;
    down = null;
    if (moved || (input !== null && !takesPointer(input.only))) return;
    const action = clickAction(hitsAt(e.clientX, e.clientY), zoomed(), boards);
    if (action !== null) act(action);
  };
  const onCancel = (): void => { down = null; };
  host.addEventListener('pointerdown', onDown);
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onCancel);
  canvas.addEventListener('webglcontextrestored', render);
  const resized = new ResizeObserver(render);
  resized.observe(host);
  void boardFonts(colors).then(() => {
    if (gone) return;
    fontsIn = true;
    rebuild();
  });

  return {
    update(next) {
      const before = input;
      input = next;
      if (!takesPointer(next.only)) { turn = 0; down = null; }
      // The page reloads its data often; the same picture is not built again.
      const key = JSON.stringify(next.model);
      if (key !== modelKey) { modelKey = key; rebuild(); return; }
      if (office === null || before === null || (next.view === before.view && next.only === before.only)) return;
      office.show(next.only, zoomed());
      mark();
      settle(next.only !== before.only);
    },
    dispose() {
      gone = true;
      cancelAnimationFrame(frame);
      resized.disconnect();
      host.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      canvas.removeEventListener('webglcontextrestored', render);
      office?.dispose();
      office = null;
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
      labelLayer.remove();
    },
  };
}
