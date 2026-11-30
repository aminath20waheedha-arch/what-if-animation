/**
 * Groups parts into instanced batches. One batch = one InstancedMesh = one draw call.
 * The key is shape + material class + transparency bucket + spatial cell. The cell keeps each
 * batch compact, so three.js frustum culling (per InstancedMesh bounding sphere) can skip
 * off-screen batches. Pure: no three.js imports.
 */
import { Instance, Material, Shape, World, isAncestor, isPartClass } from './model';

export const CELL = 128; // studs

export type MatClass = 'matte' | 'smooth' | 'metal' | 'neon' | 'glass';

export function matClass(m: Material): MatClass {
  switch (m) {
    case 'SmoothPlastic': case 'Marble': case 'Ice': case 'Glacier': case 'CeramicTiles': return 'smooth';
    case 'Metal': case 'DiamondPlate': case 'CorrodedMetal': case 'Foil': return 'metal';
    case 'Neon': case 'CrackedLava': return 'neon';
    case 'Glass': case 'ForceField': return 'glass';
    default: return 'matte';
  }
}

export interface Batch {
  key: string;
  shape: Shape;
  mat: MatClass;
  opacity: number; // 1 = opaque
  big: boolean; // a single very large part (baseplate): drawn with the grid texture
  items: Instance[];
}

/** Opacity bucket: 0.1 steps. Fully transparent parts are not drawn at all. */
export function opacityBucket(transparency: number, mat: MatClass): number {
  const t = mat === 'glass' ? Math.max(transparency, 0.3) : transparency;
  return Math.round((1 - t) * 10) / 10;
}

export function buildBatches(w: World, hideIds?: Set<string>): Batch[] {
  const map = new Map<string, Batch>();
  const inWorkspace = new Map<string, boolean>();
  const visible = (inst: Instance) => {
    if (inst.parent === 'Workspace') return true;
    let v = inWorkspace.get(inst.parent!);
    if (v === undefined) { v = isAncestor(w, 'Workspace', inst.id); inWorkspace.set(inst.parent!, v); }
    return v;
  };
  for (const id of w.order) {
    const inst = w.byId[id];
    if (!inst.props || !isPartClass(inst.className) || hideIds?.has(id) || !visible(inst)) continue;
    const p = inst.props;
    const mat = matClass(p.material);
    const opacity = opacityBucket(p.transparency, mat);
    if (opacity <= 0) continue;
    const cx = Math.floor(p.position[0] / CELL);
    const cz = Math.floor(p.position[2] / CELL);
    // Very large parts (baseplates) get their own cell so they don't inflate a batch's bounds.
    const big = Math.max(p.size[0], p.size[2]) > CELL;
    const key = `${p.shape}|${mat}|${opacity}|${big ? 'big:' + id : cx + ',' + cz}`;
    let b = map.get(key);
    if (!b) { b = { key, shape: p.shape, mat, opacity, big, items: [] }; map.set(key, b); }
    b.items.push(inst);
  }
  return [...map.values()];
}

/** True if both lists hold the same instance objects in the same order (cheap change check). */
export function sameItems(a: Instance[], b: Instance[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
