export type Shape = 'block' | 'sphere' | 'cylinder' | 'wedge';
export type Vec3 = [number, number, number];

export interface Part {
  id: string;
  name: string;
  shape: Shape;
  pos: Vec3;
  size: Vec3;
  rotY: number; // degrees
  color: string;
  anchored: boolean;
}

export interface Doc {
  parts: Part[];
}

export const PALETTE = [
  '#e53935', '#fb8c00', '#fdd835', '#43a047', '#00acc1',
  '#1e88e5', '#8e24aa', '#6d4c41', '#bdbdbd', '#424242',
];

let counter = 0;
export function newId(): string {
  counter += 1;
  return `p${Date.now().toString(36)}${counter}`;
}

export function makePart(shape: Shape, at: Vec3 = [0, 2, 0]): Part {
  const size: Vec3 = shape === 'sphere' ? [2, 2, 2] : shape === 'cylinder' ? [2, 2, 2] : [4, 1.2, 2];
  return {
    id: newId(),
    name: shape[0].toUpperCase() + shape.slice(1),
    shape,
    pos: [at[0], at[1], at[2]],
    size,
    rotY: 0,
    color: PALETTE[5],
    anchored: true,
  };
}

export function starterDoc(): Doc {
  const ground: Part = {
    ...makePart('block', [0, -0.5, 0]),
    name: 'Baseplate',
    size: [60, 1, 60],
    color: '#43a047',
  };
  const step: Part = { ...makePart('block', [4, 0.6, 0]), name: 'Step', size: [4, 1.2, 4], color: '#fb8c00' };
  return { parts: [ground, step] };
}

export function updatePart(doc: Doc, id: string, patch: Partial<Part>): Doc {
  return { parts: doc.parts.map((p) => (p.id === id ? { ...p, ...patch } : p)) };
}

export function addPart(doc: Doc, part: Part): Doc {
  return { parts: [...doc.parts, part] };
}

export function removePart(doc: Doc, id: string): Doc {
  return { parts: doc.parts.filter((p) => p.id !== id) };
}

export function duplicatePart(doc: Doc, id: string): { doc: Doc; newId: string | null } {
  const src = doc.parts.find((p) => p.id === id);
  if (!src) return { doc, newId: null };
  const copy: Part = { ...src, id: newId(), name: src.name + ' Copy', pos: [src.pos[0] + 1, src.pos[1], src.pos[2] + 1] };
  return { doc: addPart(doc, copy), newId: copy.id };
}

/** Undo/redo history of immutable Docs. */
export interface History {
  past: Doc[];
  present: Doc;
  future: Doc[];
}

export const newHistory = (doc: Doc): History => ({ past: [], present: doc, future: [] });

export function commit(h: History, next: Doc, limit = 100): History {
  if (next === h.present) return h;
  return { past: [...h.past, h.present].slice(-limit), present: next, future: [] };
}

export function undo(h: History): History {
  if (!h.past.length) return h;
  const prev = h.past[h.past.length - 1];
  return { past: h.past.slice(0, -1), present: prev, future: [h.present, ...h.future] };
}

export function redo(h: History): History {
  if (!h.future.length) return h;
  const [next, ...rest] = h.future;
  return { past: [...h.past, h.present], present: next, future: rest };
}

export const serialize = (doc: Doc): string => JSON.stringify({ v: 1, parts: doc.parts });

export function deserialize(text: string): Doc | null {
  try {
    const raw = JSON.parse(text);
    if (!raw || !Array.isArray(raw.parts)) return null;
    const parts: Part[] = [];
    for (const p of raw.parts) {
      if (!p || typeof p.id !== 'string' || !['block', 'sphere', 'cylinder', 'wedge'].includes(p.shape)) continue;
      const v3 = (v: unknown, d: Vec3): Vec3 =>
        Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && isFinite(n)) ? [v[0], v[1], v[2]] : d;
      parts.push({
        id: p.id,
        name: typeof p.name === 'string' ? p.name : 'Part',
        shape: p.shape,
        pos: v3(p.pos, [0, 0, 0]),
        size: v3(p.size, [2, 2, 2]).map((n) => Math.max(0.2, n)) as Vec3,
        rotY: typeof p.rotY === 'number' && isFinite(p.rotY) ? p.rotY : 0,
        color: typeof p.color === 'string' ? p.color : PALETTE[5],
        anchored: p.anchored !== false,
      });
    }
    return { parts };
  } catch {
    return null;
  }
}
