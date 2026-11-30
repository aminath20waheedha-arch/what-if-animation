/**
 * Event-sourced change journal. Every edit is an Op holding full before/after snapshots of one
 * instance. One user action is one transaction (`tx`) of one or more ops.
 *
 *   world = replay(base, ops.slice(0, cursor))
 *
 * Undo and redo move `cursor` across one whole tx. A new edit after an undo drops the redo tail.
 * Save/load persist {base, ops, cursor}. `compact` folds old ops into `base` to bound the size.
 */
import {
  ALL_CLASSES, FIXED_FOLDERS, Instance, MATERIALS, PALETTE, SHAPES, Shape, SERVICES, isScript, Vec3, World, defaultProps, emptyWorld, insert,
  isPartClass, remove, replace, starterWorld,
} from './model';

export type OpType = 'create' | 'delete' | 'update';

export interface Op {
  id: string;
  tx: string;
  type: OpType;
  targetId: string;
  before: Instance | null;
  after: Instance | null;
  time: number;
  label?: string; // human-readable action name, set on the first op of a tx
}

export interface Journal {
  base: World;
  ops: Op[];
  cursor: number;
}

export const JOURNAL_FORMAT = 'blockstudio.journal';
export const JOURNAL_VERSION = 2;
export const COMPACT_KEEP = 2000; // ops kept for undo after compaction
export const COMPACT_TRIGGER = 3000;

let opCounter = 0;
const nextOpId = () => `o${Date.now().toString(36)}${(opCounter = (opCounter + 1) % 1e6).toString(36)}`;
export const newTxId = () => `t${Date.now().toString(36)}${(opCounter = (opCounter + 1) % 1e6).toString(36)}`;

export function newJournal(base: World = starterWorld()): Journal {
  return { base, ops: [], cursor: 0 };
}

// ---------- applying ----------

export function applyOp(w: World, op: Op): World {
  switch (op.type) {
    case 'create': return insert(w, op.after!);
    case 'delete': return remove(w, op.targetId);
    case 'update': return replace(w, op.after!);
  }
}

export function invertOp(op: Op): Op {
  const type: OpType = op.type === 'create' ? 'delete' : op.type === 'delete' ? 'create' : 'update';
  return { ...op, type, before: op.after, after: op.before };
}

export function replay(base: World, ops: Op[]): World {
  let w = base;
  for (const op of ops) w = applyOp(w, op);
  return w;
}

export const current = (j: Journal): World => replay(j.base, j.ops.slice(0, j.cursor));

// ---------- building ops ----------

export type Draft = Omit<Op, 'id' | 'tx' | 'time'>;

export const createDraft = (inst: Instance): Draft => ({ type: 'create', targetId: inst.id, before: null, after: inst });
export const deleteDraft = (inst: Instance): Draft => ({ type: 'delete', targetId: inst.id, before: inst, after: null });
export const updateDraft = (before: Instance, after: Instance): Draft => ({ type: 'update', targetId: before.id, before, after });

/**
 * Validate drafts against `world`, stamp ids and append them as one tx.
 * Returns the new journal and the resulting world, or null if the drafts don't apply.
 */
export function commitTx(j: Journal, world: World, drafts: Draft[], label?: string, now = Date.now()): { journal: Journal; world: World } | null {
  const real = drafts.filter((d) => d.type !== 'update' || JSON.stringify(d.before) !== JSON.stringify(d.after));
  if (!real.length) return null;
  const tx = newTxId();
  let w = world;
  const ops: Op[] = [];
  try {
    for (let i = 0; i < real.length; i++) {
      const op: Op = { ...real[i], id: nextOpId(), tx, time: now, ...(i === 0 && label ? { label } : {}) };
      w = applyOp(w, op);
      ops.push(op);
    }
  } catch {
    return null;
  }
  let journal: Journal = { base: j.base, ops: [...j.ops.slice(0, j.cursor), ...ops], cursor: j.cursor + ops.length };
  if (journal.ops.length > COMPACT_TRIGGER) journal = compact(journal, COMPACT_KEEP);
  return { journal, world: w };
}

export const canUndo = (j: Journal) => j.cursor > 0;
export const canRedo = (j: Journal) => j.cursor < j.ops.length;

/** Undo the last tx. Returns the moved journal and the new world (computed incrementally). */
export function undo(j: Journal, world: World): { journal: Journal; world: World; label?: string } {
  if (!canUndo(j)) return { journal: j, world };
  const tx = j.ops[j.cursor - 1].tx;
  let c = j.cursor;
  let w = world;
  let label: string | undefined;
  while (c > 0 && j.ops[c - 1].tx === tx) {
    const op = j.ops[c - 1];
    w = applyOp(w, invertOp(op));
    label = op.label ?? label;
    c--;
  }
  return { journal: { ...j, cursor: c }, world: w, label };
}

export function redo(j: Journal, world: World): { journal: Journal; world: World; label?: string } {
  if (!canRedo(j)) return { journal: j, world };
  const tx = j.ops[j.cursor].tx;
  let c = j.cursor;
  let w = world;
  const label = j.ops[c].label;
  while (c < j.ops.length && j.ops[c].tx === tx) {
    w = applyOp(w, j.ops[c]);
    c++;
  }
  return { journal: { ...j, cursor: c }, world: w, label };
}

/** Fold all but the last `keep` applied ops into base. Never splits a tx. Drops the redo tail. */
export function compact(j: Journal, keep: number): Journal {
  const applied = j.ops.slice(0, j.cursor);
  let cut = Math.max(0, applied.length - keep);
  while (cut > 0 && cut < applied.length && applied[cut].tx === applied[cut - 1].tx) cut--;
  if (cut === 0) return { ...j, ops: applied, cursor: applied.length };
  const base = replay(j.base, applied.slice(0, cut));
  const rest = applied.slice(cut);
  return { base, ops: rest, cursor: rest.length };
}

// ---------- persistence ----------

export function serializeJournal(j: Journal): string {
  return JSON.stringify({ format: JOURNAL_FORMAT, v: JOURNAL_VERSION, base: j.base, ops: j.ops, cursor: j.cursor });
}

const isNum = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
const v3 = (v: unknown, d: Vec3): Vec3 => (Array.isArray(v) && v.length === 3 && v.every(isNum) ? [v[0], v[1], v[2]] : [...d]);

/** Sanitise an instance read from disk or the network. Returns null if it is unusable. */
export function sanitizeInstance(raw: any): Instance | null {
  if (!raw || typeof raw.id !== 'string' || typeof raw.className !== 'string') return null;
  if (!ALL_CLASSES.includes(raw.className)) return null;
  const inst: Instance = {
    id: raw.id,
    name: typeof raw.name === 'string' ? raw.name.slice(0, 100) : raw.className,
    className: raw.className,
    parent: typeof raw.parent === 'string' ? raw.parent : null,
  };
  if (isScript(inst.className)) inst.source = typeof raw.source === 'string' ? raw.source.slice(0, 500_000) : '';
  if (raw.disabled === true) inst.disabled = true;
  if (isPartClass(inst.className)) {
    const p = raw.props ?? {};
    const d = defaultProps();
    inst.props = {
      shape: (SHAPES as readonly string[]).includes(p.shape) ? p.shape : 'Block',
      size: v3(p.size, d.size),
      position: v3(p.position, d.position),
      orientation: v3(p.orientation, d.orientation),
      color: typeof p.color === 'string' && /^#[0-9a-f]{6}$/i.test(p.color) ? p.color.toLowerCase() : d.color,
      material: (MATERIALS as readonly string[]).includes(p.material) ? p.material : 'Plastic',
      transparency: isNum(p.transparency) ? Math.min(1, Math.max(0, p.transparency)) : 0,
      anchored: p.anchored === true,
      canCollide: p.canCollide !== false,
      locked: p.locked === true,
    };
  }
  return inst;
}

function sanitizeWorld(raw: any): World | null {
  if (!raw || typeof raw.byId !== 'object' || !Array.isArray(raw.order)) return null;
  let w = emptyWorld();
  for (const id of raw.order) {
    if (SERVICES.includes(id) || (FIXED_FOLDERS as readonly string[]).includes(id)) continue;
    const inst = sanitizeInstance(raw.byId[id]);
    if (!inst || w.byId[inst.id] || !inst.parent || !w.byId[inst.parent]) continue; // parents come first in order
    w = insert(w, inst);
  }
  return w;
}

/** Load a saved journal. Accepts the v2 journal format and the old v1 `{v:1, parts}` save. */
export function deserializeJournal(text: string): Journal | null {
  let raw: any;
  try { raw = JSON.parse(text); } catch { return null; }
  if (raw?.v === 1 && Array.isArray(raw.parts)) return newJournal(migrateV1(raw.parts));
  if (raw?.format !== JOURNAL_FORMAT) return null;
  const base = sanitizeWorld(raw.base);
  if (!base || !Array.isArray(raw.ops)) return null;
  const ops: Op[] = [];
  let w = base;
  for (const o of raw.ops) {
    if (!o || !['create', 'delete', 'update'].includes(o.type) || typeof o.tx !== 'string') break;
    const op: Op = {
      id: String(o.id), tx: o.tx, type: o.type, targetId: String(o.targetId), time: isNum(o.time) ? o.time : 0,
      before: o.before ? sanitizeInstance(o.before) : null,
      after: o.after ? sanitizeInstance(o.after) : null,
      ...(typeof o.label === 'string' ? { label: o.label } : {}),
    };
    try { w = applyOp(w, op); } catch { break; } // stop at the first op that no longer applies
    ops.push(op);
  }
  const cursor = isNum(raw.cursor) ? Math.min(Math.max(0, Math.floor(raw.cursor)), ops.length) : ops.length;
  return { base, ops, cursor };
}

/** v1 saves: flat parts with rotY and lowercase shapes. */
export function migrateV1(rawParts: any[]): World {
  let w = emptyWorld();
  const shapeMap: Record<string, Shape> = { block: 'Block', sphere: 'Ball', cylinder: 'Cylinder', wedge: 'Wedge' };
  for (const p of rawParts) {
    if (!p || typeof p.id !== 'string' || w.byId[p.id]) continue;
    const d = defaultProps(shapeMap[p.shape] ?? 'Block');
    w = insert(w, {
      id: p.id, name: typeof p.name === 'string' ? p.name : 'Part', className: 'Part', parent: 'Workspace',
      props: {
        ...d,
        position: v3(p.pos, d.position),
        size: v3(p.size, d.size),
        orientation: [0, isNum(p.rotY) ? p.rotY : 0, 0],
        color: typeof p.color === 'string' ? p.color : PALETTE[0],
        anchored: p.anchored !== false,
      },
    });
  }
  return w;
}
