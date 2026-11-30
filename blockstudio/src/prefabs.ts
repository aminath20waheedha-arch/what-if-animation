/**
 * Toolbox prefabs. Each returns plain instances (containers first, then children) with fresh ids,
 * ready to insert as one transaction. Pure: no store, no UI.
 */
import { Instance, PartProps, Shape, Vec3, makeContainer, makePart } from './model';

type Out = Instance[];

function part(out: Out, parent: string, name: string, shape: Shape, size: Vec3, position: Vec3, extra: Partial<PartProps> = {}): Instance {
  const p = makePart(shape, parent, { size, position, anchored: true, ...extra }, name);
  out.push(p);
  return p;
}

function container(out: Out, cls: 'Model' | 'Folder', parent: string, name: string): string {
  const c = makeContainer(cls, parent, name);
  out.push(c);
  return c.id;
}

const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];

export function wall(at: Vec3, parent = 'Workspace'): Out {
  const out: Out = [];
  part(out, parent, 'Wall', 'Block', [16, 8, 1], add(at, [0, 4, 0]), { color: '#a3a2a5', material: 'Brick' });
  return out;
}

export function floor(at: Vec3, parent = 'Workspace'): Out {
  const out: Out = [];
  part(out, parent, 'Floor', 'Block', [32, 1, 32], add(at, [0, 0.5, 0]), { color: '#7c5c46', material: 'WoodPlanks' });
  return out;
}

export function stairs(at: Vec3, parent = 'Workspace', steps = 6): Out {
  const out: Out = [];
  const m = container(out, 'Model', parent, 'Stairs');
  for (let i = 0; i < steps; i++) part(out, m, `Step${i + 1}`, 'Block', [6, 1, 2], add(at, [0, 0.5 + i, i * 2]), { color: '#a3a2a5', material: 'Concrete' });
  return out;
}

export function spawnLocation(at: Vec3, parent = 'Workspace'): Out {
  const s = makePart('Block', parent, { size: [6, 1, 6], position: add(at, [0, 0.5, 0]), anchored: true }, 'SpawnLocation');
  return [{ ...s, className: 'SpawnLocation' }];
}

/**
 * A futsal goal facing +X (`facing` = 1) or -X (-1). The goal mouth is 12 wide and 7 tall.
 * GoalZone is an invisible, non-colliding trigger volume that the template place's scripts use
 * to detect goals.
 */
export function goal(at: Vec3, facing: 1 | -1, parent = 'Workspace', name = 'Goal'): Out {
  const out: Out = [];
  const m = container(out, 'Model', parent, name);
  const W = 12, H = 7, D = 4, t = 0.6;
  const white = { color: '#f2f3f3', material: 'Metal' as const };
  part(out, m, 'PostLeft', 'Block', [t, H, t], add(at, [0, H / 2, -W / 2]), white);
  part(out, m, 'PostRight', 'Block', [t, H, t], add(at, [0, H / 2, W / 2]), white);
  part(out, m, 'Crossbar', 'Block', [t, t, W + t], add(at, [0, H, 0]), white);
  part(out, m, 'Net', 'Block', [0.2, H, W], add(at, [-facing * D, H / 2, 0]), { color: '#f2f3f3', material: 'Fabric', transparency: 0.6 });
  part(out, m, 'NetTop', 'Block', [D, 0.2, W], add(at, [-facing * D / 2, H, 0]), { color: '#f2f3f3', material: 'Fabric', transparency: 0.6 });
  part(out, m, 'GoalZone', 'Block', [D - 0.5, H - 0.5, W - 0.5], add(at, [-facing * D / 2, H / 2, 0]), { transparency: 1, canCollide: false, color: '#00ffff' });
  return out;
}

/** A small 1v1 arena: floor, low walls, two pads. */
export function duelPod(at: Vec3, parent = 'Workspace', name = 'Pod'): Out {
  const out: Out = [];
  const m = container(out, 'Model', parent, name);
  const L = 28, Wd = 16;
  part(out, m, 'Floor', 'Block', [L, 1, Wd], add(at, [0, 0.5, 0]), { color: '#287f47', material: 'Grass' });
  for (const z of [-Wd / 2, Wd / 2]) part(out, m, 'Wall', 'Block', [L, 3, 1], add(at, [0, 2.5, z]), { color: '#1b2a35', material: 'SmoothPlastic' });
  for (const x of [-L / 2, L / 2]) part(out, m, 'Wall', 'Block', [1, 3, Wd], add(at, [x, 2.5, 0]), { color: '#1b2a35', material: 'SmoothPlastic' });
  part(out, m, 'PadA', 'Cylinder', [0.4, 4, 4], add(at, [-L / 2 + 4, 1.2, 0]), { color: '#c4281c', material: 'Neon', canCollide: false, orientation: [0, 0, 90] });
  part(out, m, 'PadB', 'Cylinder', [0.4, 4, 4], add(at, [L / 2 - 4, 1.2, 0]), { color: '#0d69ac', material: 'Neon', canCollide: false, orientation: [0, 0, 90] });
  part(out, m, 'MiniGoalA', 'Block', [1, 3, 4], add(at, [-L / 2 + 1, 2.5, 0]), { color: '#f2f3f3', transparency: 0.5, canCollide: false });
  part(out, m, 'MiniGoalB', 'Block', [1, 3, 4], add(at, [L / 2 - 1, 2.5, 0]), { color: '#f2f3f3', transparency: 0.5, canCollide: false });
  return out;
}

/** Full-size futsal pitch (84 x 48 studs) with lines, two goals, walls and a ball. */
export function futsalPitch(at: Vec3, parent = 'Workspace'): Out {
  const out: Out = [];
  const m = container(out, 'Model', parent, 'Pitch');
  const L = 84, Wd = 48;
  part(out, m, 'Field', 'Block', [L, 1, Wd], add(at, [0, 0.5, 0]), { color: '#287f47', material: 'Grass' });
  const line = { color: '#f2f3f3', material: 'SmoothPlastic' as const, canCollide: false };
  part(out, m, 'HalfwayLine', 'Block', [0.4, 0.05, Wd], add(at, [0, 1.03, 0]), line);
  part(out, m, 'CenterSpot', 'Cylinder', [0.05, 2, 2], add(at, [0, 1.03, 0]), { ...line, orientation: [0, 0, 90] });
  for (const z of [-Wd / 2 + 0.2, Wd / 2 - 0.2]) part(out, m, 'TouchLine', 'Block', [L, 0.05, 0.4], add(at, [0, 1.03, z]), line);
  for (const x of [-L / 2 + 0.2, L / 2 - 0.2]) part(out, m, 'GoalLine', 'Block', [0.4, 0.05, Wd], add(at, [x, 1.03, 0]), line);
  const wallC = { color: '#1b2a35', material: 'Glass' as const, transparency: 0.7 };
  for (const z of [-Wd / 2 - 0.5, Wd / 2 + 0.5]) part(out, m, 'SideWall', 'Block', [L + 10, 6, 1], add(at, [0, 4, z]), wallC);
  for (const x of [-L / 2 - 5, L / 2 + 5]) part(out, m, 'EndWall', 'Block', [1, 6, Wd + 2], add(at, [x, 4, 0]), wallC);
  out.push(...goal(add(at, [-L / 2, 1, 0]), 1, m, 'GoalA'));
  out.push(...goal(add(at, [L / 2, 1, 0]), -1, m, 'GoalB'));
  part(out, m, 'Ball', 'Ball', [2, 2, 2], add(at, [0, 3, 0]), { anchored: false, color: '#f2f3f3', material: 'SmoothPlastic' });
  return out;
}

export function lobby(at: Vec3, parent = 'Workspace'): Out {
  const out: Out = [];
  const m = container(out, 'Model', parent, 'Lobby');
  part(out, m, 'Floor', 'Block', [60, 1, 60], add(at, [0, 0.5, 0]), { color: '#a3a2a5', material: 'Marble' });
  const s = makePart('Block', m, { size: [8, 1, 8], position: add(at, [0, 1.5, 0]), anchored: true, color: '#f5cd30' }, 'SpawnLocation');
  out.push({ ...s, className: 'SpawnLocation' });
  part(out, m, 'QueuePad', 'Cylinder', [0.4, 10, 10], add(at, [0, 1.2, 20]), { color: '#4b974b', material: 'Neon', canCollide: false, orientation: [0, 0, 90] });
  part(out, m, 'Sign', 'Block', [16, 6, 1], add(at, [0, 4, 29]), { color: '#0d69ac' });
  return out;
}

/**
 * The acceptance-test layout: lobby, six duel pods (2 rows of 3) and a pitch with two goals.
 * Names are the contract with the template place's game scripts (see roblox/README.md).
 */
export function futsalSetup(): Out {
  const out: Out = [];
  out.push(...lobby([0, 0, 0]));
  const pods = container(out, 'Folder', 'Workspace', 'DuelPods');
  let n = 1;
  for (const row of [0, 1]) for (const col of [0, 1, 2]) out.push(...duelPod([-40 + col * 40, 0, 70 + row * 26], pods, `Pod${n++}`));
  out.push(...futsalPitch([0, 0, -90]));
  return out;
}

export const PREFABS: { key: string; label: string; build: (at: Vec3) => Out }[] = [
  { key: 'spawn', label: 'Spawn', build: (at) => spawnLocation(at) },
  { key: 'wall', label: 'Wall', build: (at) => wall(at) },
  { key: 'floor', label: 'Floor', build: (at) => floor(at) },
  { key: 'stairs', label: 'Stairs', build: (at) => stairs(at) },
  { key: 'goal', label: 'Goal', build: (at) => goal(at, 1) },
  { key: 'pod', label: 'Duel pod', build: (at) => duelPod(at) },
  { key: 'pitch', label: 'Futsal pitch', build: (at) => futsalPitch(at) },
  { key: 'futsal', label: 'Futsal setup', build: () => futsalSetup() },
];
