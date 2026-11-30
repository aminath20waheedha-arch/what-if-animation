/**
 * World model: a Roblox-style instance tree. Pure TypeScript, no React, no three.js.
 * Units are studs, Y is up. Orientation is in degrees and is applied Y, then X, then Z,
 * the same order Roblox uses for BasePart.Orientation.
 */
export type Vec3 = [number, number, number];

/** Services in the order the desktop Explorer lists them (VoiceChatService is hidden there too). */
export const SERVICES = [
  'Workspace', 'Players', 'Lighting', 'MaterialService', 'ReplicatedFirst', 'ReplicatedStorage',
  'ServerScriptService', 'ServerStorage', 'StarterGui', 'StarterPack', 'StarterPlayer', 'Teams',
  'SoundService', 'TextChatService',
] as const;
export type ServiceName = (typeof SERVICES)[number];
/** Fixed folders Studio creates inside StarterPlayer; like services they can't be deleted or renamed. */
export const FIXED_FOLDERS = ['StarterPlayerScripts', 'StarterCharacterScripts'] as const;
export const SCRIPT_CLASSES = ['Script', 'LocalScript', 'ModuleScript'] as const;
export type ScriptClass = (typeof SCRIPT_CLASSES)[number];
/** Non-part objects that can be inserted from the Explorer (no 3D presence). */
export const OBJECT_CLASSES = [...SCRIPT_CLASSES, 'RemoteEvent', 'RemoteFunction', 'BindableEvent', 'ClickDetector'] as const;
export type ObjectClass = (typeof OBJECT_CLASSES)[number];
export type ClassName = ServiceName | (typeof FIXED_FOLDERS)[number] | ObjectClass | 'Part' | 'SpawnLocation' | 'Model' | 'Folder';
export const ALL_CLASSES: readonly string[] = [...SERVICES, ...FIXED_FOLDERS, ...OBJECT_CLASSES, 'Part', 'SpawnLocation', 'Model', 'Folder'];

/** Studio's default contents for a new script. */
export const DEFAULT_SOURCE: Record<ScriptClass, string> = {
  Script: 'print("Hello world!")\n',
  LocalScript: 'print("Hello world!")\n',
  ModuleScript: 'local module = {}\n\nreturn module\n',
};

export const SHAPES = ['Block', 'Ball', 'Cylinder', 'Wedge', 'CornerWedge'] as const;
export type Shape = (typeof SHAPES)[number];

/** All 43 base materials, in the order of the Creator Docs materials table. */
export const MATERIALS = [
  'Asphalt', 'Basalt', 'Brick', 'Cardboard', 'Carpet', 'CeramicTiles', 'ClayRoofTiles', 'Cobblestone',
  'Concrete', 'CorrodedMetal', 'CrackedLava', 'DiamondPlate', 'Fabric', 'Foil', 'ForceField', 'Glacier',
  'Glass', 'Granite', 'Grass', 'Ground', 'Ice', 'LeafyGrass', 'Leather', 'Limestone', 'Marble', 'Metal',
  'Mud', 'Neon', 'Pavement', 'Pebble', 'Plaster', 'Plastic', 'Rock', 'RoofShingles', 'Rubber', 'Salt',
  'Sand', 'Sandstone', 'Slate', 'SmoothPlastic', 'Snow', 'Wood', 'WoodPlanks',
] as const;
export type Material = (typeof MATERIALS)[number];

export interface PartProps {
  shape: Shape;
  size: Vec3;
  position: Vec3;
  orientation: Vec3;
  color: string; // #rrggbb
  material: Material;
  transparency: number; // 0..1
  anchored: boolean;
  canCollide: boolean;
  locked: boolean; // BasePart.Locked: not selectable in the 3D view
}

export interface Instance {
  id: string;
  name: string;
  className: ClassName;
  parent: string | null; // null only for services
  props?: PartProps; // present for Part and SpawnLocation
  /** Script / LocalScript / ModuleScript code. */
  source?: string;
  /** Script.Enabled = false (stored inverted so existing saves default to enabled). */
  disabled?: boolean;
}

/** The whole world. `order` keeps creation order, which is also the child order. */
export interface World {
  byId: Record<string, Instance>;
  order: string[];
}

export const DEFAULT_PART_SIZE: Vec3 = [4, 1, 2];
export const BASEPLATE_SIZE: Vec3 = [512, 20, 512];
export const MIN_SIZE = 0.001; // BasePart.Size lower bound per the Creator Docs
export const MAX_SIZE = 2048;

export const PALETTE = [
  '#a3a2a5', '#f2f3f3', '#1b2a35', '#c4281c', '#da8541', '#f5cd30', '#4b974b', '#287f47',
  '#0d69ac', '#6e99ca', '#6b327c', '#aa5500', '#7c5c46', '#e8bac8', '#ff00bf', '#00ffff',
];

let counter = 0;
export function newId(prefix = 'i'): string {
  counter = (counter + 1) % 1e6;
  return `${prefix}${Date.now().toString(36)}${counter.toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
}

export const isPartClass = (c: ClassName) => c === 'Part' || c === 'SpawnLocation';
export const isService = (c: ClassName) => (SERVICES as readonly string[]).includes(c) || (FIXED_FOLDERS as readonly string[]).includes(c);
export const isScript = (c: ClassName): c is ScriptClass => (SCRIPT_CLASSES as readonly string[]).includes(c);
export const isContainer = (c: ClassName) => !isPartClass(c);

export function defaultProps(shape: Shape = 'Block'): PartProps {
  const size: Vec3 = shape === 'Ball' ? [2, 2, 2] : shape === 'Cylinder' ? [2, 2, 2] : shape === 'CornerWedge' ? [2, 2, 2] : [...DEFAULT_PART_SIZE];
  return {
    shape,
    size,
    position: [0, size[1] / 2, 0],
    orientation: [0, 0, 0],
    color: PALETTE[0],
    material: 'Plastic',
    transparency: 0,
    anchored: false, // Roblox default: new Parts are unanchored
    canCollide: true,
    locked: false,
  };
}

export function makePart(shape: Shape = 'Block', parent = 'Workspace', patch: Partial<PartProps> = {}, name?: string): Instance {
  return { id: newId('p'), name: name ?? 'Part', className: 'Part', parent, props: { ...defaultProps(shape), ...patch } };
}

export function makeObject(className: ObjectClass, parent: string, name?: string): Instance {
  const inst: Instance = { id: newId('o'), name: name ?? className, className, parent };
  if (isScript(className)) inst.source = DEFAULT_SOURCE[className];
  return inst;
}

export function makeContainer(className: 'Model' | 'Folder', parent = 'Workspace', name?: string): Instance {
  return { id: newId(className === 'Model' ? 'm' : 'f'), name: name ?? className, className, parent };
}

/** Services use their class name as their id so paths stay stable across saves. */
export function emptyWorld(): World {
  const byId: Record<string, Instance> = {};
  for (const s of SERVICES) byId[s] = { id: s, name: s, className: s, parent: null };
  for (const f of FIXED_FOLDERS) byId[f] = { id: f, name: f, className: f, parent: 'StarterPlayer' };
  return { byId, order: [...SERVICES, ...FIXED_FOLDERS] };
}

export function starterWorld(): World {
  let w = emptyWorld();
  w = insert(w, {
    id: 'baseplate', name: 'Baseplate', className: 'Part', parent: 'Workspace',
    props: { ...defaultProps('Block'), size: [...BASEPLATE_SIZE], position: [0, -10, 0], color: '#5b5b5b', anchored: true, material: 'Plastic' },
  });
  w = insert(w, {
    id: 'spawn', name: 'SpawnLocation', className: 'SpawnLocation', parent: 'Workspace',
    props: { ...defaultProps('Block'), size: [12, 1, 12], position: [0, 0.5, 0], color: '#a3a2a5', anchored: true },
  });
  return w;
}

// ---------- low-level, immutable mutations (used by the journal) ----------

export function insert(w: World, inst: Instance): World {
  if (w.byId[inst.id]) throw new Error(`duplicate id ${inst.id}`);
  return { byId: { ...w.byId, [inst.id]: inst }, order: [...w.order, inst.id] };
}

export function replace(w: World, inst: Instance): World {
  if (!w.byId[inst.id]) throw new Error(`missing id ${inst.id}`);
  return { byId: { ...w.byId, [inst.id]: inst }, order: w.order };
}

export function remove(w: World, id: string): World {
  if (!w.byId[id]) throw new Error(`missing id ${id}`);
  const byId = { ...w.byId };
  delete byId[id];
  return { byId, order: w.order.filter((x) => x !== id) };
}

// ---------- queries ----------

export function children(w: World, id: string): Instance[] {
  const out: Instance[] = [];
  for (const k of w.order) if (w.byId[k].parent === id) out.push(w.byId[k]);
  return out;
}

/** Descendants in depth-first pre-order (parents before children). */
export function descendants(w: World, id: string): Instance[] {
  const out: Instance[] = [];
  const walk = (pid: string) => {
    for (const c of children(w, pid)) { out.push(c); walk(c.id); }
  };
  walk(id);
  return out;
}

export function isAncestor(w: World, ancestor: string, id: string): boolean {
  let cur = w.byId[id]?.parent ?? null;
  while (cur) {
    if (cur === ancestor) return true;
    cur = w.byId[cur]?.parent ?? null;
  }
  return false;
}

export function parts(w: World): Instance[] {
  const out: Instance[] = [];
  for (const k of w.order) {
    const i = w.byId[k];
    if (i.props && isPartClass(i.className)) out.push(i);
  }
  return out;
}

/** Parts that live under Workspace (only those are rendered and simulated). */
export function workspaceParts(w: World): Instance[] {
  return parts(w).filter((p) => p.parent === 'Workspace' || isAncestor(w, 'Workspace', p.id));
}

/** Topmost selectable: tapping a part inside a Model selects the Model, as in Studio. */
export function selectionRoot(w: World, id: string): string {
  let cur = id;
  for (;;) {
    const p = w.byId[cur]?.parent;
    if (!p || isService(w.byId[p].className) || w.byId[p].className === 'Folder') return cur;
    cur = p;
  }
}

/** Axis-aligned bounds of a set of parts, using each part's rotated corners. */
export function boundsOf(w: World, ids: string[]): { min: Vec3; max: Vec3 } | null {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  let any = false;
  const visit = (inst: Instance) => {
    if (!inst.props) return;
    any = true;
    const h = halfExtentsAABB(inst.props);
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i], inst.props.position[i] - h[i]);
      max[i] = Math.max(max[i], inst.props.position[i] + h[i]);
    }
  };
  for (const id of ids) {
    const inst = w.byId[id];
    if (!inst) continue;
    visit(inst);
    for (const d of descendants(w, id)) visit(d);
  }
  return any ? { min, max } : null;
}

// ---------- math ----------

const D2R = Math.PI / 180;

/** Row-major 3x3 rotation matrix for a Roblox-style orientation (Y, then X, then Z). */
export function rotationMatrix(o: Vec3): number[] {
  const [x, y, z] = [o[0] * D2R, o[1] * D2R, o[2] * D2R];
  const cx = Math.cos(x), sx = Math.sin(x), cy = Math.cos(y), sy = Math.sin(y), cz = Math.cos(z), sz = Math.sin(z);
  // R = Ry * Rx * Rz
  return [
    cy * cz + sy * sx * sz, -cy * sz + sy * sx * cz, sy * cx,
    cx * sz, cx * cz, -sx,
    -sy * cz + cy * sx * sz, sy * sz + cy * sx * cz, cy * cx,
  ];
}

export function halfExtentsAABB(p: PartProps): Vec3 {
  const m = rotationMatrix(p.orientation);
  const h = [p.size[0] / 2, p.size[1] / 2, p.size[2] / 2];
  return [0, 1, 2].map((r) => Math.abs(m[r * 3]) * h[0] + Math.abs(m[r * 3 + 1]) * h[1] + Math.abs(m[r * 3 + 2]) * h[2]) as Vec3;
}

export const clampSize = (v: number) => Math.min(MAX_SIZE, Math.max(MIN_SIZE, v));
export const round = (v: number, dp = 3) => Math.round(v * 10 ** dp) / 10 ** dp;
