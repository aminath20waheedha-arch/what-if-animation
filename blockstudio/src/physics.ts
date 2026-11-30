/**
 * Play-mode physics on cannon-es (pure JS; Hermes has no WebAssembly, so WASM engines like
 * Rapier are out). Units are studs and seconds. Constants are calibrated against Roblox's
 * documented defaults; see docs/CALIBRATION.md.
 *
 * - Fixed 1/60 s step with interpolation-free catch-up (max 4 substeps per frame).
 * - Anchored parts are static bodies (mass 0). Unanchored parts are dynamic, with mass from volume.
 * - Sleeping is on, so resting piles cost almost nothing.
 * - The character is a fixed-rotation capsule (3 spheres). Its horizontal velocity is set
 *   directly, and ground is checked by a downward raycast.
 */
import * as C from 'cannon-es';
import { Instance, Vec3, World, rotationMatrix, workspaceParts } from './model';

export const GRAVITY = 196.2; // studs/s^2 (Workspace.Gravity default)
export const WALK_SPEED = 16; // studs/s (Humanoid.WalkSpeed default)
export const JUMP_HEIGHT = 7.2; // studs (StarterPlayer.CharacterJumpHeight default)
export const JUMP_VELOCITY = Math.sqrt(2 * GRAVITY * JUMP_HEIGHT); // ~53.15 studs/s
export const FALLEN_PARTS_Y = -500; // Workspace.FallenPartsDestroyHeight default
export const STEP = 1 / 60;
export const MAX_SUBSTEPS = 4;
export const DENSITY = 0.7; // Plastic density (Roblox units); only ratios matter here
export const CHAR_RADIUS = 1;
export const CHAR_HALF_HEIGHT = 2.5; // 5-stud-tall character, like an R6 rig
export const CHAR_MASS = 15;

const GROUP_WORLD = 1;
const GROUP_CHAR = 2;

/** Quaternion [x, y, z, w] from a row-major rotation matrix. */
export function matToQuat(m: number[]): [number, number, number, number] {
  const tr = m[0] + m[4] + m[8];
  let x, y, z, w;
  if (tr > 0) {
    const s = Math.sqrt(tr + 1) * 2;
    w = 0.25 * s; x = (m[7] - m[5]) / s; y = (m[2] - m[6]) / s; z = (m[3] - m[1]) / s;
  } else if (m[0] > m[4] && m[0] > m[8]) {
    const s = Math.sqrt(1 + m[0] - m[4] - m[8]) * 2;
    w = (m[7] - m[5]) / s; x = 0.25 * s; y = (m[1] + m[3]) / s; z = (m[2] + m[6]) / s;
  } else if (m[4] > m[8]) {
    const s = Math.sqrt(1 + m[4] - m[0] - m[8]) * 2;
    w = (m[2] - m[6]) / s; x = (m[1] + m[3]) / s; y = 0.25 * s; z = (m[5] + m[7]) / s;
  } else {
    const s = Math.sqrt(1 + m[8] - m[0] - m[4]) * 2;
    w = (m[3] - m[1]) / s; x = (m[2] + m[6]) / s; y = (m[5] + m[7]) / s; z = 0.25 * s;
  }
  return [x, y, z, w];
}

function wedgeShape(s: Vec3): C.ConvexPolyhedron {
  const [hx, hy, hz] = [s[0] / 2, s[1] / 2, s[2] / 2];
  // Roblox wedge: full bottom, vertical back face at +Z, slope rising from front-bottom (-Z) to back-top.
  const v = [
    [-hx, -hy, -hz], [hx, -hy, -hz], [hx, -hy, hz], [-hx, -hy, hz], // bottom 0..3
    [-hx, hy, hz], [hx, hy, hz], // top back edge 4,5
  ].map(([a, b, c]) => new C.Vec3(a, b, c));
  const faces = [
    [0, 1, 2, 3], // bottom (normal -Y)
    [3, 2, 5, 4], // back (+Z)
    [0, 4, 5, 1], // slope
    [0, 3, 4], // left (-X)
    [1, 5, 2], // right (+X)
  ];
  return new C.ConvexPolyhedron({ vertices: v, faces });
}

/**
 * Corner wedge: full bottom, one vertical edge at the (+X, -Z) corner rising to the apex, two
 * sloped triangles down to the opposite edges. The exact Roblox corner is not documented; this
 * matches the shared render geometry in Viewport.tsx (CORNER_WEDGE_FACES).
 */
export const CORNER_WEDGE_VERTS: Vec3[] = [[-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1], [1, 1, -1]];
export const CORNER_WEDGE_FACES: number[][] = [[0, 1, 2, 3], [0, 4, 1], [1, 4, 2], [0, 3, 4], [3, 2, 4]];

function cornerWedgeShape(s: Vec3): C.ConvexPolyhedron {
  const v = CORNER_WEDGE_VERTS.map(([a, b, c]) => new C.Vec3((a * s[0]) / 2, (b * s[1]) / 2, (c * s[2]) / 2));
  return new C.ConvexPolyhedron({ vertices: v, faces: CORNER_WEDGE_FACES });
}

export function shapeFor(inst: Instance): { shape: C.Shape; offset?: C.Quaternion } {
  const p = inst.props!;
  const s = p.size;
  switch (p.shape) {
    case 'Ball': return { shape: new C.Sphere(Math.min(s[0], s[1], s[2]) / 2) };
    case 'Cylinder': {
      const r = Math.min(s[1], s[2]) / 2;
      const q = new C.Quaternion();
      q.setFromAxisAngle(new C.Vec3(0, 0, 1), -Math.PI / 2); // cannon cylinders run along Y; Roblox's along X
      return { shape: new C.Cylinder(r, r, s[0], 12), offset: q };
    }
    case 'Wedge': return { shape: wedgeShape(s) };
    case 'CornerWedge': return { shape: cornerWedgeShape(s) };
    default: return { shape: new C.Box(new C.Vec3(s[0] / 2, s[1] / 2, s[2] / 2)) };
  }
}

export interface Input { move: [number, number]; jump: boolean; jumpHeld?: boolean } // move: camera-relative x (right), z (forward)

export class Sim {
  world = new C.World();
  bodies = new Map<string, C.Body>();
  dynamicIds: string[] = [];
  char: C.Body;
  grounded = false;
  spawn: Vec3 = [0, 5, 0];
  facing = 0; // character yaw, radians
  speed = 0; // horizontal speed, for animation
  private acc = 0;
  private jumpLatch = false;

  hasCharacter = true;

  /** `spawn` overrides the SpawnLocation (Test Here); `noCharacter` is Run mode. */
  constructor(w: World, opts: { spawn?: Vec3; noCharacter?: boolean } = {}) {
    this.world.gravity.set(0, -GRAVITY, 0);
    this.world.allowSleep = true;
    this.world.broadphase = new C.SAPBroadphase(this.world);
    (this.world.solver as C.GSSolver).iterations = 10;
    const worldMat = new C.Material('world');
    const charMat = new C.Material('char');
    this.world.defaultContactMaterial.friction = 0.4;
    this.world.defaultContactMaterial.restitution = 0.1;
    this.world.addContactMaterial(new C.ContactMaterial(worldMat, charMat, { friction: 0, restitution: 0 }));

    for (const inst of workspaceParts(w)) {
      const p = inst.props!;
      if (inst.className === 'SpawnLocation' && this.spawn[1] === 5 && this.spawn[0] === 0 && this.spawn[2] === 0) {
        this.spawn = [p.position[0], p.position[1] + p.size[1] / 2 + CHAR_HALF_HEIGHT + 0.5, p.position[2]];
      }
      if (!p.canCollide && p.anchored) continue; // anchored ghosts never move and never collide
      const { shape, offset } = shapeFor(inst);
      const mass = p.anchored ? 0 : Math.max(0.1, p.size[0] * p.size[1] * p.size[2] * DENSITY);
      const body = new C.Body({
        mass,
        material: worldMat,
        type: p.anchored ? C.Body.STATIC : C.Body.DYNAMIC,
        collisionFilterGroup: GROUP_WORLD,
        collisionFilterMask: p.canCollide ? GROUP_WORLD | GROUP_CHAR : 0,
        allowSleep: true,
        sleepSpeedLimit: 0.5,
        sleepTimeLimit: 0.5,
        linearDamping: 0.01,
        angularDamping: 0.05,
      });
      body.addShape(shape, undefined, offset);
      body.position.set(p.position[0], p.position[1], p.position[2]);
      const q = matToQuat(rotationMatrix(p.orientation));
      body.quaternion.set(q[0], q[1], q[2], q[3]);
      this.world.addBody(body);
      this.bodies.set(inst.id, body);
      if (!p.anchored) this.dynamicIds.push(inst.id);
    }

    this.char = new C.Body({
      mass: CHAR_MASS,
      material: charMat,
      fixedRotation: true,
      linearDamping: 0,
      allowSleep: false,
      collisionFilterGroup: GROUP_CHAR,
      collisionFilterMask: GROUP_WORLD,
    });
    const r = CHAR_RADIUS;
    for (const y of [-(CHAR_HALF_HEIGHT - r), 0, CHAR_HALF_HEIGHT - r]) this.char.addShape(new C.Sphere(r), new C.Vec3(0, y, 0));
    this.char.updateMassProperties();
    if (opts.spawn) this.spawn = [...opts.spawn];
    this.hasCharacter = !opts.noCharacter;
    if (this.hasCharacter) this.world.addBody(this.char);
    this.respawn();
  }

  respawn() {
    this.char.position.set(this.spawn[0], this.spawn[1], this.spawn[2]);
    this.char.velocity.set(0, 0, 0);
  }

  private checkGround(): boolean {
    const from = this.char.position;
    const to = new C.Vec3(from.x, from.y - CHAR_HALF_HEIGHT - 0.25, from.z);
    const res = new C.RaycastResult();
    this.world.raycastClosest(from, to, { collisionFilterMask: GROUP_WORLD, skipBackfaces: true }, res);
    return res.hasHit;
  }

  /** Advance by a frame of length `dt` using fixed steps. Returns the number of steps taken. */
  update(dt: number, input: Input): number {
    if (input.jump) this.jumpLatch = true;
    this.acc = Math.min(this.acc + dt, STEP * MAX_SUBSTEPS);
    let n = 0;
    while (this.acc >= STEP) {
      this.fixedStep(input);
      this.acc -= STEP;
      n++;
    }
    return n;
  }

  private fixedStep(input: Input) {
    this.grounded = this.checkGround();
    const [mx, mz] = input.move;
    const len = Math.min(1, Math.hypot(mx, mz));
    const vx = len > 0.05 ? (mx / (Math.hypot(mx, mz) || 1)) * len * WALK_SPEED : 0;
    const vz = len > 0.05 ? (mz / (Math.hypot(mx, mz) || 1)) * len * WALK_SPEED : 0;
    this.char.velocity.x = vx;
    this.char.velocity.z = vz;
    if (len > 0.05) this.facing = Math.atan2(vx, vz);
    this.speed = Math.hypot(vx, vz);
    if (this.jumpLatch && this.grounded && this.char.velocity.y <= 1) {
      this.char.velocity.y = JUMP_VELOCITY;
      this.grounded = false;
    }
    this.jumpLatch = false;
    this.world.step(STEP);
    if (this.char.position.y < FALLEN_PARTS_Y) this.respawn();
    for (const id of this.dynamicIds) {
      const b = this.bodies.get(id)!;
      if (b.position.y < FALLEN_PARTS_Y && b.type !== C.Body.STATIC) {
        // Roblox destroys fallen parts; we park them out of the simulation instead.
        b.type = C.Body.STATIC;
        b.velocity.set(0, 0, 0);
        b.sleep();
      }
    }
  }

  charPosition(): Vec3 { return [this.char.position.x, this.char.position.y, this.char.position.z]; }

  sleepingCount(): number {
    let n = 0;
    for (const id of this.dynamicIds) if (this.bodies.get(id)!.sleepState === C.Body.SLEEPING) n++;
    return n;
  }
}
