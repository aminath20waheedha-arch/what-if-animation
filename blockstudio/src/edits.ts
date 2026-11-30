/**
 * High-level editor actions. Each returns journal drafts (and any new selection); nothing here
 * mutates. The store commits the drafts as one transaction.
 */
import { Draft, createDraft, deleteDraft, updateDraft } from './journal';
import {
  Instance, PartProps, Vec3, World, boundsOf, children, descendants, isAncestor, isService,
  makeContainer, newId,
} from './model';

export interface EditResult { drafts: Draft[]; select?: string[] }

/** Remove ids that are descendants of other ids in the list, and the services. */
export function topLevel(w: World, ids: string[]): string[] {
  const set = ids.filter((id) => w.byId[id] && !isService(w.byId[id].className));
  return set.filter((id) => !set.some((other) => other !== id && isAncestor(w, other, id)));
}

export function createInstances(insts: Instance[]): EditResult {
  return { drafts: insts.map(createDraft), select: insts.filter((i) => i.parent && !insts.some((o) => o.id === i.parent)).map((i) => i.id) };
}

/** Delete with descendants. Deepest first, so undo (applied in reverse) recreates parents first. */
export function deleteInstances(w: World, ids: string[]): EditResult {
  const drafts: Draft[] = [];
  for (const id of topLevel(w, ids)) {
    const all = [w.byId[id], ...descendants(w, id)];
    for (let i = all.length - 1; i >= 0; i--) drafts.push(deleteDraft(all[i]));
  }
  return { drafts, select: [] };
}

export function patchProps(w: World, ids: string[], patch: Partial<PartProps> | ((p: PartProps) => Partial<PartProps>)): EditResult {
  const drafts: Draft[] = [];
  for (const id of ids) {
    const inst = w.byId[id];
    if (!inst?.props) continue;
    const pt = typeof patch === 'function' ? patch(inst.props) : patch;
    drafts.push(updateDraft(inst, { ...inst, props: { ...inst.props, ...pt } }));
  }
  return { drafts };
}

export function rename(w: World, id: string, name: string): EditResult {
  const inst = w.byId[id];
  if (!inst || isService(inst.className)) return { drafts: [] };
  const clean = name.trim().slice(0, 100) || inst.className;
  return { drafts: [updateDraft(inst, { ...inst, name: clean })] };
}

/** Every part in the selection, including parts inside selected Models/Folders. */
export function partsIn(w: World, ids: string[]): Instance[] {
  const out = new Map<string, Instance>();
  for (const id of topLevel(w, ids)) {
    for (const i of [w.byId[id], ...descendants(w, id)]) if (i.props) out.set(i.id, i);
  }
  return [...out.values()];
}

/** Translate everything in the selection (Models move all their parts). */
export function translate(w: World, ids: string[], delta: Vec3): EditResult {
  return patchProps(w, partsIn(w, ids).map((p) => p.id), (p) => ({
    position: [p.position[0] + delta[0], p.position[1] + delta[1], p.position[2] + delta[2]],
  }));
}

export function reparent(w: World, ids: string[], parent: string): EditResult {
  const drafts: Draft[] = [];
  for (const id of topLevel(w, ids)) {
    const inst = w.byId[id];
    if (id === parent || isAncestor(w, id, parent) || inst.parent === parent) continue;
    drafts.push(updateDraft(inst, { ...inst, parent }));
  }
  return { drafts };
}

/** Group: new Model under the first item's parent, containing the selection. */
export function group(w: World, ids: string[], className: 'Model' | 'Folder' = 'Model'): EditResult {
  const top = topLevel(w, ids);
  if (!top.length) return { drafts: [] };
  const parent = w.byId[top[0]].parent ?? 'Workspace';
  const model = makeContainer(className, parent);
  const drafts: Draft[] = [createDraft(model)];
  for (const id of top) drafts.push(updateDraft(w.byId[id], { ...w.byId[id], parent: model.id }));
  return { drafts, select: [model.id] };
}

export function ungroup(w: World, ids: string[]): EditResult {
  const drafts: Draft[] = [];
  const select: string[] = [];
  for (const id of topLevel(w, ids)) {
    const m = w.byId[id];
    if (m.className !== 'Model' && m.className !== 'Folder') continue;
    for (const c of children(w, id)) {
      drafts.push(updateDraft(c, { ...c, parent: m.parent }));
      select.push(c.id);
    }
    drafts.push(deleteDraft(m));
  }
  return { drafts, select };
}

// ---------- clipboard ----------

/** A clipboard is a self-contained subtree list: roots have parent === null. */
export interface Clipboard { items: Instance[] }

export function copy(w: World, ids: string[]): Clipboard {
  const items: Instance[] = [];
  for (const id of topLevel(w, ids)) {
    items.push({ ...w.byId[id], parent: null });
    for (const d of descendants(w, id)) items.push(d);
  }
  return { items: JSON.parse(JSON.stringify(items)) };
}

/**
 * Paste with fresh ids. Roots go to `parent`. When `offset` is set, everything is shifted, e.g.
 * so pasted copies sit on top of the originals' bounding box rather than inside them.
 */
export function paste(clip: Clipboard, parent: string, offset: Vec3 = [0, 0, 0]): EditResult {
  const map = new Map<string, string>();
  for (const i of clip.items) map.set(i.id, newId(i.className === 'Model' ? 'm' : i.className === 'Folder' ? 'f' : 'p'));
  const insts: Instance[] = clip.items.map((i) => ({
    ...i,
    id: map.get(i.id)!,
    parent: i.parent === null ? parent : map.get(i.parent) ?? parent,
    ...(i.props ? { props: { ...i.props, position: [i.props.position[0] + offset[0], i.props.position[1] + offset[1], i.props.position[2] + offset[2]] as Vec3 } } : {}),
  }));
  return createInstances(insts);
}

/** Duplicate = copy + paste into the same parent, raised to sit on top (Studio behaviour). */
export function duplicate(w: World, ids: string[]): EditResult {
  const top = topLevel(w, ids);
  if (!top.length) return { drafts: [] };
  const b = boundsOf(w, top);
  const lift = b ? b.max[1] - b.min[1] : 0;
  return paste(copy(w, top), w.byId[top[0]].parent ?? 'Workspace', [0, lift, 0]);
}
