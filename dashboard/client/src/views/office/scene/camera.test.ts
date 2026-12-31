import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { VIEW, clampYaw, fitOrtho, marginFor } from './camera';

const box = new THREE.Box3(new THREE.Vector3(-9, -0.4, -7), new THREE.Vector3(5, 5, 3));
const corners = [-9, 5].flatMap((x) => [-0.4, 5].flatMap((y) => [-7, 3].map((z) => new THREE.Vector3(x, y, z))));

describe('office camera', () => {
  it('fitOrtho keeps all eight corners of the box inside the view at any aspect', () => {
    for (const aspect of [16 / 10, 1, 3 / 4.3]) {
      for (const yaw of [VIEW.yaw - VIEW.yawLimit, VIEW.yaw, VIEW.yaw + VIEW.yawLimit]) {
        const cam = new THREE.OrthographicCamera();
        fitOrtho(cam, box, aspect, yaw, VIEW.pitch);
        const seen = corners.map((c) => c.clone().project(cam));
        const widest = Math.max(...seen.map((p) => Math.max(Math.abs(p.x), Math.abs(p.y))));
        expect(widest).toBeLessThanOrEqual(1);
        expect(widest).toBeGreaterThan(0.85);
        expect(seen.every((p) => Math.abs(p.z) < 1)).toBe(true);
        expect((cam.right - cam.left) / (cam.top - cam.bottom)).toBeCloseTo(aspect, 6);
      }
    }
  });

  it('fitOrtho looks down at the front of the office and turns with yaw', () => {
    const cam = new THREE.OrthographicCamera();
    fitOrtho(cam, box, 1, 0, 0.5);
    const middle = new THREE.Vector3(-2, 2.3, -2);
    const away = cam.position.clone().sub(middle).normalize();
    expect([away.x, away.y, away.z].map((n) => Number(n.toFixed(3)))).toEqual([0, 0.479, 0.878]);
    fitOrtho(cam, box, 1, 0.4, 0.5);
    expect(cam.position.x).toBeGreaterThan(middle.x);
  });

  it('a smaller margin shows the box larger', () => {
    const near = new THREE.OrthographicCamera();
    const far = new THREE.OrthographicCamera();
    fitOrtho(near, box, 1, 0.4, 0.5, 1);
    fitOrtho(far, box, 1, 0.4, 0.5, 1.5);
    expect((far.right - far.left) / (near.right - near.left)).toBeCloseTo(1.5, 6);
  });

  it('a large box fills the view, and a small room keeps ground around it', () => {
    const sized = (w: number, h: number, d: number) => new THREE.Box3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(w, h, d));
    expect(marginFor(sized(18, 5, 11))).toBe(1.05);
    expect(marginFor(sized(7.4, 4.7, 4.2))).toBe(1.05);
    expect(marginFor(sized(2, 1, 2))).toBeCloseTo(3, 6);
  });

  it('clampYaw stops a drag at the limit on each side', () => {
    expect(VIEW.yawLimit).toBe(0.4);
    expect([clampYaw(-3), clampYaw(0.1), clampYaw(3)]).toEqual([-0.4, 0.1, 0.4]);
  });
});
