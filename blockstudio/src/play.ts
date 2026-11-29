import type { Part, Vec3 } from './model';

export interface Player {
  pos: Vec3; // center of the 1 x 2 x 1 body
  vel: Vec3;
  onGround: boolean;
}

export const PLAYER_HALF: Vec3 = [0.5, 1, 0.5];
const SPEED = 9;
const JUMP = 11;
const GRAVITY = 30;

/** Axis-aligned bounds of a part (rotation about Y is approximated by its rotated box bounds). */
export function bounds(p: Part): { min: Vec3; max: Vec3 } {
  const r = (p.rotY * Math.PI) / 180;
  const c = Math.abs(Math.cos(r));
  const s = Math.abs(Math.sin(r));
  const hx = (p.size[0] * c + p.size[2] * s) / 2;
  const hz = (p.size[0] * s + p.size[2] * c) / 2;
  const hy = p.size[1] / 2;
  return { min: [p.pos[0] - hx, p.pos[1] - hy, p.pos[2] - hz], max: [p.pos[0] + hx, p.pos[1] + hy, p.pos[2] + hz] };
}

function overlaps(pos: Vec3, b: { min: Vec3; max: Vec3 }): boolean {
  for (let i = 0; i < 3; i++) {
    if (pos[i] + PLAYER_HALF[i] <= b.min[i] || pos[i] - PLAYER_HALF[i] >= b.max[i]) return false;
  }
  return true;
}

export function stepPlayer(pl: Player, parts: Part[], move: [number, number], jump: boolean, dt: number): Player {
  const boxes = parts.map(bounds);
  const vel: Vec3 = [move[0] * SPEED, pl.vel[1] - GRAVITY * dt, move[1] * SPEED];
  if (jump && pl.onGround) vel[1] = JUMP;
  const pos: Vec3 = [...pl.pos];
  let onGround = false;
  for (const axis of [0, 2, 1]) {
    pos[axis] += vel[axis] * dt;
    for (const b of boxes) {
      if (!overlaps(pos, b)) continue;
      if (vel[axis] > 0) pos[axis] = b.min[axis] - PLAYER_HALF[axis];
      else pos[axis] = b.max[axis] + PLAYER_HALF[axis];
      if (axis === 1 && vel[axis] < 0) onGround = true;
      vel[axis] = 0;
    }
  }
  // fell out of the world: respawn
  if (pos[1] < -50) return { pos: [0, 5, 0], vel: [0, 0, 0], onGround: false };
  return { pos, vel, onGround };
}
