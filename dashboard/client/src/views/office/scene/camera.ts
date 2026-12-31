// The office camera: orthographic, from above and to the right, always framing one box.
import * as THREE from 'three';

/** Radians. yawLimit is how far a drag may turn the office to each side of yaw. */
export const VIEW: { yaw: number; pitch: number; yawLimit: number } = { yaw: 0.42, pitch: 0.58, yawLimit: 0.4 };

const DISTANCE = 80;
/** A box with a shorter diagonal than this is not blown up to fill the view. */
const CLOSEST = 9;

export const clampYaw = (turn: number): number => Math.max(-VIEW.yawLimit, Math.min(VIEW.yawLimit, turn));

export const marginFor = (box: THREE.Box3): number => Math.max(1.05, CLOSEST / box.min.distanceTo(box.max));

/** Points the camera at the box and sizes its view so the whole box fits at this aspect; margin 1 is an exact fit. */
export function fitOrtho(camera: THREE.OrthographicCamera, box: THREE.Box3, aspect: number, yaw: number, pitch: number, margin = 1.05): void {
  const middle = box.getCenter(new THREE.Vector3());
  camera.position.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)).multiplyScalar(DISTANCE).add(middle);
  camera.lookAt(middle);
  camera.updateMatrixWorld(true);

  const seen = new THREE.Box3();
  const corner = new THREE.Vector3();
  for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
    seen.expandByPoint(corner.set(x, y, z).applyMatrix4(camera.matrixWorldInverse));
  }
  let w = (seen.max.x - seen.min.x) * margin;
  let h = (seen.max.y - seen.min.y) * margin;
  if (w / h < aspect) w = h * aspect; else h = w / aspect;
  const cx = (seen.min.x + seen.max.x) / 2;
  const cy = (seen.min.y + seen.max.y) / 2;
  camera.left = cx - w / 2;
  camera.right = cx + w / 2;
  camera.top = cy + h / 2;
  camera.bottom = cy - h / 2;
  camera.near = 0.1;
  camera.far = DISTANCE * 3;
  camera.updateProjectionMatrix();
}
