/**
 * Pure math for transform handles: ray/axis projection, ray/plane hits, angles, snapping, and
 * turning a drag into journal drafts. No three.js dependency, so it is unit-testable.
 */
import { Draft, updateDraft } from './journal';
import { Instance, Vec3, World, clampSize, halfExtentsAABB, rotationMatrix } from './model';

export type Axis = 0 | 1 | 2;
export interface Ray { o: Vec3; d: Vec3 }

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const addS = (a: Vec3, b: Vec3, s = 1): Vec3 => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: Vec3): Vec3 => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

export const AXES: Vec3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];

/**
 * Parameter t of the point on the line (p + t*axis) closest to the ray. Returns null when the
 * ray is (nearly) parallel to the axis, where the drag is ill-defined.
 */
export function closestOnAxis(ray: Ray, p: Vec3, axis: Vec3): number | null {
  const d = norm(ray.d);
  const a = norm(axis);
  const w0 = sub(p, ray.o);
  const b = dot(a, d);
  const denom = 1 - b * b;
  if (denom < 1e-4) return null;
  return (b * dot(w0, d) - dot(w0, a)) / denom;
}

export function rayPlane(ray: Ray, point: Vec3, normal: Vec3): Vec3 | null {
  const denom = dot(ray.d, normal);
  if (Math.abs(denom) < 1e-6) return null;
  const t = dot(sub(point, ray.o), normal) / denom;
  if (t < 0) return null;
  return addS(ray.o, ray.d, t);
}

/** Signed angle (degrees) from a to b, both measured around `axis` through `center`. */
export function angleAround(center: Vec3, axis: Vec3, a: Vec3, b: Vec3): number {
  const n = norm(axis);
  const va = sub(a, center);
  const vb = sub(b, center);
  const pa = addS(va, n, -dot(va, n));
  const pb = addS(vb, n, -dot(vb, n));
  const ang = Math.atan2(dot(cross(pa, pb), n), dot(pa, pb));
  return (ang * 180) / Math.PI;
}

export const snap = (v: number, step: number, enabled = true) => (enabled && step > 0 ? Math.round(v / step) * step : v);

/** Normalise degrees to (-180, 180]. */
export const wrapDeg = (d: number) => { const x = ((d + 180) % 360 + 360) % 360 - 180; return x === -180 ? 180 : x; };

// ---------- orientation helpers ----------

/** Convert a row-major rotation matrix to Roblox-order (Y, X, Z) Euler degrees. */
export function matrixToOrientation(m: number[]): Vec3 {
  // R = Ry*Rx*Rz -> m[5] = -sin(x)
  const sx = Math.max(-1, Math.min(1, -m[5]));
  const x = Math.asin(sx);
  let y: number, z: number;
  if (Math.abs(sx) < 0.99999) {
    y = Math.atan2(m[2], m[8]);
    z = Math.atan2(m[3], m[4]);
  } else {
    y = Math.atan2(-m[6], m[0]);
    z = 0;
  }
  const r = (v: number) => Math.round(((v * 180) / Math.PI) * 1000) / 1000;
  return [r(x), r(y), r(z)];
}

function mul(a: number[], b: number[]): number[] {
  const o = new Array(9).fill(0);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) for (let k = 0; k < 3; k++) o[r * 3 + c] += a[r * 3 + k] * b[k * 3 + c];
  return o;
}

function axisAngle(axis: Vec3, deg: number): number[] {
  const [x, y, z] = norm(axis);
  const a = (deg * Math.PI) / 180;
  const c = Math.cos(a), s = Math.sin(a), t = 1 - c;
  return [t * x * x + c, t * x * y - s * z, t * x * z + s * y, t * x * y + s * z, t * y * y + c, t * y * z - s * x, t * x * z - s * y, t * y * z + s * x, t * z * z + c];
}

const apply = (m: number[], v: Vec3): Vec3 => [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];

// ---------- drags -> drafts ----------

/** Move: shift parts along a world axis by `amount` studs. */
export function moveDrafts(w: World, parts: Instance[], axis: Axis, amount: number): Draft[] {
  if (!amount) return [];
  return parts.map((p) => {
    const pos: Vec3 = [...p.props!.position];
    pos[axis] += amount;
    return updateDraft(p, { ...p, props: { ...p.props!, position: pos } });
  });
}

/** Move along any unit direction (Local space uses the part's own axis). */
export function moveAlongDrafts(w: World, parts: Instance[], dir: Vec3, amount: number): Draft[] {
  if (!amount) return [];
  return parts.map((p) => updateDraft(p, { ...p, props: { ...p.props!, position: addS(p.props!.position, dir, amount).map((v) => Math.round(v * 1000) / 1000) as Vec3 } }));
}

/**
 * Scale one face of a single part along its local axis (`sign` +1/-1 = which face). The
 * opposite face stays put, as in Studio. Multi-part selections scale each part the same way.
 */
export function scaleDrafts(w: World, parts: Instance[], axis: Axis, sign: 1 | -1, amount: number): Draft[] {
  if (!amount) return [];
  const out: Draft[] = [];
  for (const p of parts) {
    const pr = p.props!;
    const newSize = clampSize(pr.size[axis] + amount);
    const grow = newSize - pr.size[axis];
    const m = rotationMatrix(pr.orientation);
    const localAxis: Vec3 = [m[axis], m[3 + axis], m[6 + axis]]; // column = local axis in world space
    const size: Vec3 = [...pr.size];
    size[axis] = newSize;
    out.push(updateDraft(p, { ...p, props: { ...pr, size, position: addS(pr.position, localAxis, (sign * grow) / 2) } }));
  }
  return out;
}

/** Rotate parts by `deg` around a world axis through `pivot` (the selection centre). */
export function rotateDrafts(w: World, parts: Instance[], axis: Axis, deg: number, pivot: Vec3): Draft[] {
  if (!deg) return [];
  const R = axisAngle(AXES[axis], deg);
  return parts.map((p) => {
    const pr = p.props!;
    const m = mul(R, rotationMatrix(pr.orientation));
    const rel = sub(pr.position, pivot);
    const pos = addS(pivot, apply(R, rel));
    return updateDraft(p, { ...p, props: { ...pr, orientation: matrixToOrientation(m), position: pos.map((v) => Math.round(v * 1000) / 1000) as Vec3 } });
  });
}

/**
 * Move amount snapped to the WORLD grid (cells of `inc` studs): along a world axis the moved
 * selection's lower face lands on a grid line, so parts line up with the grid on the baseplate
 * and with each other. In local space (tilted axes) steps are counted from the start instead.
 * `dir` is the handle direction (sign included); `raw` is the drag distance along it.
 */
export function gridMoveAmount(parts: Instance[], dir: Vec3, raw: number, inc: number, world: boolean): number {
  if (!(inc > 0)) return raw;
  const axis = [0, 1, 2].find((a) => Math.abs(Math.abs(dir[a]) - 1) < 1e-9);
  if (!world || axis === undefined || !parts.length) return snap(raw, inc);
  const sign = dir[axis];
  let lo = Infinity;
  for (const p of parts) {
    const h = halfExtentsAABB(p.props!);
    lo = Math.min(lo, p.props!.position[axis] - h[axis]);
  }
  const target = Math.round((lo + raw * sign) / inc) * inc;
  return Math.round((target - lo) * sign * 1e6) / 1e6;
}

/** Scale amount so the resulting size is a whole number of grid cells (at least one). */
export function gridScaleAmount(part: Instance, axis: Axis, raw: number, inc: number): number {
  if (!(inc > 0) || !part?.props) return raw;
  const s0 = part.props.size[axis];
  const target = Math.max(inc, Math.round((s0 + raw) / inc) * inc);
  return Math.round((target - s0) * 1e6) / 1e6;
}
