/**
 * Start-page thumbnails: a small isometric drawing of the world, stored in the project index
 * so the start page never has to load whole journals. Pure (no React).
 */
import { World, workspaceParts, halfExtentsAABB } from './model';

/** [cx, cy, cz, hx, hy, hz, color] using axis-aligned bounds. */
export type ThumbBox = [number, number, number, number, number, number, string];
export interface Thumb { ground: string | null; boxes: ThumbBox[] }

const MAX_BOXES = 120;
const GROUND_MIN = 200; // parts wider than this are drawn as the ground fill

export function makeThumb(w: World): Thumb {
  let ground: string | null = null;
  const boxes: ThumbBox[] = [];
  for (const p of workspaceParts(w)) {
    const pr = p.props!;
    if (pr.transparency >= 0.95) continue;
    if (Math.max(pr.size[0], pr.size[2]) >= GROUND_MIN) { ground = ground ?? pr.color; continue; }
    const h = halfExtentsAABB(pr);
    const r = (v: number) => Math.round(v * 10) / 10;
    boxes.push([r(pr.position[0]), r(pr.position[1]), r(pr.position[2]), r(h[0]), r(h[1]), r(h[2]), pr.color]);
  }
  // keep the biggest boxes when there are too many
  boxes.sort((a, b) => b[3] * b[4] * b[5] - a[3] * a[4] * a[5]);
  return { ground, boxes: boxes.slice(0, MAX_BOXES) };
}

const C30 = Math.cos(Math.PI / 6), S30 = 0.5;
export const iso = (x: number, y: number, z: number): [number, number] => [(x - z) * C30, (x + z) * S30 - y];

export interface Poly { points: [number, number][]; fill: string }

function shade(hex: string, k: number): string {
  const n = parseInt(hex.slice(1), 16);
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v * k)));
  return `rgb(${c((n >> 16) & 255)},${c((n >> 8) & 255)},${c(n & 255)})`;
}

/** Polygons (back to front) fitted into a w x h box, plus the transform used. */
export function layoutThumb(t: Thumb, w: number, h: number): Poly[] {
  const polys: Poly[] = [];
  const sorted = [...t.boxes].sort((a, b) => (a[0] + a[2] + a[1]) - (b[0] + b[2] + b[1]));
  const raw: Poly[] = [];
  for (const [x, y, z, hx, hy, hz, col] of sorted) {
    const P = (dx: number, dy: number, dz: number) => iso(x + dx * hx, y + dy * hy, z + dz * hz);
    raw.push({ fill: shade(col, 1.0), points: [P(-1, 1, -1), P(1, 1, -1), P(1, 1, 1), P(-1, 1, 1)] }); // top
    raw.push({ fill: shade(col, 0.78), points: [P(-1, 1, 1), P(1, 1, 1), P(1, -1, 1), P(-1, -1, 1)] }); // +z face
    raw.push({ fill: shade(col, 0.62), points: [P(1, 1, -1), P(1, 1, 1), P(1, -1, 1), P(1, -1, -1)] }); // +x face
  }
  if (!raw.length) return polys;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of raw) for (const [px, py] of p.points) { minX = Math.min(minX, px); maxX = Math.max(maxX, px); minY = Math.min(minY, py); maxY = Math.max(maxY, py); }
  const pad = 0.12;
  const s = Math.min((w * (1 - 2 * pad)) / Math.max(1e-3, maxX - minX), (h * (1 - 2 * pad)) / Math.max(1e-3, maxY - minY));
  const ox = (w - (maxX - minX) * s) / 2 - minX * s;
  const oy = (h - (maxY - minY) * s) / 2 - minY * s;
  return raw.map((p) => ({ fill: p.fill, points: p.points.map(([px, py]) => [px * s + ox, py * s + oy] as [number, number]) }));
}
