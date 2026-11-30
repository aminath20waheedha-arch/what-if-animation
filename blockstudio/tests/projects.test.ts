import { describe, expect, it } from 'vitest';
import { addProject, emptyIndex, recent, removeProject, sanitizeIndex, uniqueName, updateProject, type ProjectMeta } from '../src/projects';
import { TEMPLATES } from '../src/templates';
import { layoutThumb, makeThumb } from '../src/thumbs';
import { insert, makePart, workspaceParts } from '../src/model';

const meta = (id: string, name: string, modified: number, archived = false): ProjectMeta =>
  ({ id, name, created: 0, modified, archived, template: 'baseplate', partCount: 0 });

describe('project index', () => {
  it('adds, updates, archives, removes and sorts by recency', () => {
    let ix = emptyIndex();
    ix = addProject(ix, meta('a', 'A', 1));
    ix = addProject(ix, meta('b', 'B', 3));
    ix = updateProject(ix, 'a', { modified: 5 });
    expect(recent(ix).map((p) => p.id)).toEqual(['a', 'b']);
    ix = updateProject(ix, 'b', { archived: true });
    expect(recent(ix).map((p) => p.id)).toEqual(['a']);
    expect(recent(ix, true).map((p) => p.id)).toEqual(['b']);
    ix = removeProject(ix, 'a');
    expect(ix.projects).toHaveLength(1);
  });
  it('makes unique names', () => {
    let ix = addProject(emptyIndex(), meta('a', 'Baseplate', 1));
    expect(uniqueName(ix, 'Baseplate')).toBe('Baseplate (2)');
    ix = addProject(ix, meta('b', 'Baseplate (2)', 1));
    expect(uniqueName(ix, 'Baseplate')).toBe('Baseplate (3)');
    expect(uniqueName(ix, 'Other')).toBe('Other');
  });
  it('sanitizes garbage', () => {
    expect(sanitizeIndex(null).projects).toEqual([]);
    const ix = sanitizeIndex({ projects: [{ id: '../evil', name: 'x' }, { id: 'ok1', name: '', thumb: { boxes: [[1, 2, 3, 4, 5, 6, '#fff'], ['bad']] } }] });
    expect(ix.projects).toHaveLength(1);
    expect(ix.projects[0].name).toBe('Untitled');
    expect(ix.projects[0].thumb!.boxes).toHaveLength(1);
  });
});

describe('templates and thumbnails', () => {
  it('every template has a baseplate and a spawn', () => {
    for (const t of TEMPLATES) {
      const w = t.build();
      expect(workspaceParts(w).length).toBe(2);
      expect(w.byId.spawn.className).toBe('SpawnLocation');
    }
  });
  it('draws the baseplate as ground and parts as boxes that fit the frame', () => {
    let w = TEMPLATES[0].build();
    w = insert(w, makePart('Block', 'Workspace', { position: [10, 2, 0], color: '#ff0000' }));
    const t = makeThumb(w);
    expect(t.ground).toBe('#6b6b6b');
    expect(t.boxes).toHaveLength(2); // spawn + new part
    const polys = layoutThumb(t, 100, 80);
    expect(polys).toHaveLength(6);
    for (const p of polys) for (const [x, y] of p.points) {
      expect(x).toBeGreaterThanOrEqual(-0.01); expect(x).toBeLessThanOrEqual(100.01);
      expect(y).toBeGreaterThanOrEqual(-0.01); expect(y).toBeLessThanOrEqual(80.01);
    }
  });
});
