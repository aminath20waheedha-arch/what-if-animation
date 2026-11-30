/**
 * World export and DataStore chunking. Pure TS: used by the app and by the Worker tests.
 *
 * World JSON (format "blockstudio.world", version 1) is a flat instance list in parent-first
 * order, which the Luau loader rebuilds in one pass.
 *
 * DataStore layout (all keys <= 50 chars, values <= 4,194,304 chars of serialized JSON):
 *   "<worldId>"               -> Manifest  (written LAST, so readers never see a half-written version)
 *   "<worldId>/<version>/<n>" -> Chunk n   ({ i: ExportedInstance[] })
 */
import { World, isService } from './model';

export const WORLD_FORMAT = 'blockstudio.world';
export const WORLD_VERSION = 1;
export const DATASTORE_VALUE_LIMIT = 4_194_304; // characters of serialized JSON, per Roblox docs
export const CHUNK_TARGET = 4_000_000; // safety margin under the limit
export const KEY_LIMIT = 50;

export interface ExportedInstance {
  id: string;
  name: string;
  class: string;
  parent: string; // service name or another instance id
  shape?: string;
  size?: [number, number, number];
  position?: [number, number, number];
  orientation?: [number, number, number];
  color?: string;
  material?: string;
  transparency?: number;
  anchored?: boolean;
  canCollide?: boolean;
  locked?: boolean;
}

export interface WorldFile {
  format: typeof WORLD_FORMAT;
  version: number;
  units: 'studs';
  name: string;
  exportedAt: string;
  instances: ExportedInstance[];
}

export interface Manifest {
  format: 'blockstudio.manifest';
  version: number; // manifest format version
  worldId: string;
  publishVersion: string; // identifies this publish; chunk keys include it
  chunkCount: number;
  instanceCount: number;
  publishedAt: string;
}

export interface Chunk { i: ExportedInstance[] }

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const v3 = (v: [number, number, number]): [number, number, number] => [r3(v[0]), r3(v[1]), r3(v[2])];

const EXPORTED_CLASSES = new Set(['Part', 'SpawnLocation', 'Model', 'Folder']);

/** Export every non-service instance, parents before children. */
export function exportWorld(w: World, name = 'Untitled', now = new Date()): WorldFile {
  const out: ExportedInstance[] = [];
  const emitted = new Set<string>();
  const kids = new Map<string, string[]>();
  for (const id of w.order) {
    const p = w.byId[id].parent;
    if (p) (kids.get(p) ?? kids.set(p, []).get(p)!).push(id);
  }
  const walk = (id: string) => {
    for (const k of kids.get(id) ?? []) {
      const inst = w.byId[k];
      if (emitted.has(k)) continue;
      emitted.add(k);
      // Fixed folders (StarterPlayerScripts...) exist in every place; scripts and other
      // objects can't be recreated by the in-game loader (Script.Source is not writable at
      // runtime), so only geometry and its containers are exported.
      if (isService(inst.className)) { walk(k); continue; }
      if (!EXPORTED_CLASSES.has(inst.className)) continue; // skip the whole subtree
      const e: ExportedInstance = { id: inst.id, name: inst.name, class: inst.className, parent: inst.parent! };
      if (inst.props) {
        const p = inst.props;
        Object.assign(e, {
          shape: p.shape, size: v3(p.size), position: v3(p.position), orientation: v3(p.orientation), color: p.color,
          material: p.material, transparency: r3(p.transparency), anchored: p.anchored, canCollide: p.canCollide, locked: p.locked,
        });
      }
      out.push(e);
      walk(k);
    }
  };
  for (const id of w.order) if (isService(w.byId[id].className)) walk(id);
  return { format: WORLD_FORMAT, version: WORLD_VERSION, units: 'studs', name, exportedAt: now.toISOString(), instances: out };
}

/** Pack instances greedily into chunks whose serialized JSON stays under `limit` characters. */
export function chunkInstances(insts: ExportedInstance[], limit = CHUNK_TARGET): Chunk[] {
  const overhead = JSON.stringify({ i: [] }).length;
  const chunks: Chunk[] = [];
  let cur: ExportedInstance[] = [];
  let len = overhead;
  for (const inst of insts) {
    const sz = JSON.stringify(inst).length;
    if (overhead + sz > limit) throw new Error(`instance ${inst.id} alone exceeds the chunk limit`);
    if (cur.length && len + 1 + sz > limit) {
      chunks.push({ i: cur });
      cur = [];
      len = overhead;
    }
    len += sz + (cur.length ? 1 : 0); // +1 for the comma between array items
    cur.push(inst);
  }
  if (cur.length || !chunks.length) chunks.push({ i: cur });
  return chunks;
}

export function validateWorldId(id: string): string | null {
  if (!/^[A-Za-z0-9_-]{1,32}$/.test(id)) return 'World id must be 1-32 letters, digits, - or _';
  return null;
}

export const chunkKey = (worldId: string, publishVersion: string, n: number) => `${worldId}/${publishVersion}/${n}`;

export interface PublishPlan { manifest: Manifest; entries: { key: string; value: Chunk }[] }

/** Everything the Worker must write, in order (chunks first, manifest last). */
export function planPublish(file: WorldFile, worldId: string, publishVersion: string, limit = CHUNK_TARGET): PublishPlan {
  const err = validateWorldId(worldId);
  if (err) throw new Error(err);
  if (!/^[A-Za-z0-9]{1,12}$/.test(publishVersion)) throw new Error('bad publish version');
  const chunks = chunkInstances(file.instances, limit);
  const entries = chunks.map((value, n) => ({ key: chunkKey(worldId, publishVersion, n), value }));
  for (const e of entries) if (e.key.length > KEY_LIMIT) throw new Error(`key too long: ${e.key}`);
  const manifest: Manifest = {
    format: 'blockstudio.manifest', version: 1, worldId, publishVersion,
    chunkCount: chunks.length, instanceCount: file.instances.length, publishedAt: file.exportedAt,
  };
  return { manifest, entries };
}

/** Inverse of chunking, as the Luau loader does it. Used by tests. */
export function reassemble(manifest: Manifest, get: (key: string) => Chunk | undefined): ExportedInstance[] {
  const out: ExportedInstance[] = [];
  for (let n = 0; n < manifest.chunkCount; n++) {
    const c = get(chunkKey(manifest.worldId, manifest.publishVersion, n));
    if (!c) throw new Error(`missing chunk ${n}`);
    out.push(...c.i);
  }
  if (out.length !== manifest.instanceCount) throw new Error('instance count mismatch');
  return out;
}
