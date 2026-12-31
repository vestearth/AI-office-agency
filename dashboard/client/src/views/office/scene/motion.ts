// How long a move takes and where a robot starts from after new data. Pure apart from three's vectors.
import * as THREE from 'three';

export const MOVE_MS = 280;

/** 0..1 along a move that eases out, for the milliseconds since it started. */
export function progress(ms: number): number {
  const k = Math.min(1, Math.max(0, ms / MOVE_MS));
  return 1 - (1 - k) ** 3;
}

/** The box k of the way from one to the other. The start may be empty (nothing framed yet) when k is 1. */
export function boxBetween(from: THREE.Box3, to: THREE.Box3, k: number): THREE.Box3 {
  if (k >= 1) return to.clone();
  return new THREE.Box3(from.min.clone().lerp(to.min, k), from.max.clone().lerp(to.max, k));
}

const toolIn = (id: string): string => id.split(':')[1];

/**
 * Robots (by object name) that have to move, with the place each one starts from: its own old place, or,
 * when its tool left exactly one place for exactly one new one, the place it left. Others just appear.
 */
export function robotStarts(before: Map<string, THREE.Vector3>, after: Map<string, THREE.Vector3>): Map<string, THREE.Vector3> {
  const starts = new Map<string, THREE.Vector3>();
  for (const [id, to] of after) {
    let from = before.get(id);
    if (from === undefined) {
      const same = (other: string): boolean => toolIn(other) === toolIn(id);
      const left = [...before.keys()].filter((o) => same(o) && !after.has(o));
      const came = [...after.keys()].filter((o) => same(o) && !before.has(o));
      if (left.length === 1 && came.length === 1) from = before.get(left[0]);
    }
    if (from !== undefined && !from.equals(to)) starts.set(id, from.clone());
  }
  return starts;
}
