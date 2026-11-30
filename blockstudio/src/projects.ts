import type { Thumb } from './thumbs';

/**
 * Project index: the list of experiences shown on the start page. Pure functions; persistence
 * lives in persist.ts. Each project's journal is stored in its own file.
 */
export interface ProjectMeta {
  id: string;
  name: string;
  created: number;
  modified: number;
  archived: boolean;
  template: string; // template it was created from
  partCount: number;
  thumb?: Thumb;
}

export interface ProjectIndex { v: 1; projects: ProjectMeta[] }

export const emptyIndex = (): ProjectIndex => ({ v: 1, projects: [] });

let n = 0;
export const newProjectId = () => `w${Date.now().toString(36)}${(n = (n + 1) % 1296).toString(36)}`;

export function addProject(ix: ProjectIndex, meta: ProjectMeta): ProjectIndex {
  return { ...ix, projects: [meta, ...ix.projects.filter((p) => p.id !== meta.id)] };
}

export function updateProject(ix: ProjectIndex, id: string, patch: Partial<ProjectMeta>): ProjectIndex {
  return { ...ix, projects: ix.projects.map((p) => (p.id === id ? { ...p, ...patch } : p)) };
}

export function removeProject(ix: ProjectIndex, id: string): ProjectIndex {
  return { ...ix, projects: ix.projects.filter((p) => p.id !== id) };
}

/** Most recently modified first. */
export function recent(ix: ProjectIndex, archived = false): ProjectMeta[] {
  return ix.projects.filter((p) => p.archived === archived).sort((a, b) => b.modified - a.modified);
}

/** "Baseplate", "Baseplate (2)", ... so new files don't collide. */
export function uniqueName(ix: ProjectIndex, base: string): string {
  const names = new Set(ix.projects.map((p) => p.name));
  if (!names.has(base)) return base;
  for (let i = 2; ; i++) if (!names.has(`${base} (${i})`)) return `${base} (${i})`;
}

export function sanitizeIndex(raw: any): ProjectIndex {
  if (!raw || !Array.isArray(raw.projects)) return emptyIndex();
  const projects: ProjectMeta[] = [];
  for (const p of raw.projects) {
    if (!p || typeof p.id !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(p.id)) continue;
    projects.push({
      id: p.id,
      name: typeof p.name === 'string' && p.name.trim() ? p.name.slice(0, 60) : 'Untitled',
      created: Number.isFinite(p.created) ? p.created : Date.now(),
      modified: Number.isFinite(p.modified) ? p.modified : Date.now(),
      archived: p.archived === true,
      template: typeof p.template === 'string' ? p.template : 'baseplate',
      partCount: Number.isFinite(p.partCount) ? p.partCount : 0,
      thumb: sanitizeThumb(p.thumb),
    });
  }
  return { v: 1, projects };
}

export function formatModified(t: number): string {
  const d = new Date(t);
  const pad = (x: number) => String(x).padStart(2, '0');
  let h = d.getHours();
  const ampm = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `Modified ${pad(d.getMonth() + 1)}/${pad(d.getDate())}/${d.getFullYear()} ${h}:${pad(d.getMinutes())} ${ampm}`;
}

function sanitizeThumb(t: any): Thumb | undefined {
  if (!t || !Array.isArray(t.boxes)) return undefined;
  const boxes = t.boxes
    .filter((b: any) => Array.isArray(b) && b.length === 7 && b.slice(0, 6).every((n: any) => Number.isFinite(n)) && typeof b[6] === 'string')
    .slice(0, 200);
  return { ground: typeof t.ground === 'string' ? t.ground : null, boxes };
}
