import { describe, expect, it } from 'vitest';
import * as E from '../src/edits';
import {
  COMPACT_TRIGGER, canRedo, commitTx, compact, current, deserializeJournal, newJournal, redo, replay, serializeJournal, undo,
} from '../src/journal';
import { children, emptyWorld, makePart, starterWorld, workspaceParts } from '../src/model';

function setup() {
  const j = newJournal(starterWorld());
  return { j, w: current(j) };
}

describe('journal', () => {
  it('commits, undoes and redoes one tx at a time', () => {
    let { j, w } = setup();
    const a = makePart('Block');
    const b = makePart('Ball');
    let r = commitTx(j, w, E.createInstances([a, b]).drafts, 'Insert')!;
    expect(r.journal.ops).toHaveLength(2);
    expect(r.journal.ops[0].tx).toBe(r.journal.ops[1].tx);
    ({ journal: j, world: w } = r);
    r = commitTx(j, w, E.patchProps(w, [a.id], { color: '#ff0000' }).drafts, 'Color')!;
    ({ journal: j, world: w } = r);
    expect(w.byId[a.id].props!.color).toBe('#ff0000');

    let u = undo(j, w);
    expect(u.world.byId[a.id].props!.color).not.toBe('#ff0000');
    expect(u.label).toBe('Color');
    u = undo(u.journal, u.world);
    expect(u.world.byId[a.id]).toBeUndefined();
    expect(u.world.byId[b.id]).toBeUndefined();
    expect(u.journal.cursor).toBe(0);
    // incremental undo must equal full replay
    expect(u.world).toEqual(current(u.journal));

    const rd = redo(u.journal, u.world);
    expect(rd.world.byId[a.id]).toBeDefined();
    expect(rd.world).toEqual(current(rd.journal));
    expect(canRedo(rd.journal)).toBe(true);
  });

  it('drops the redo tail on a new edit', () => {
    let { j, w } = setup();
    ({ journal: j, world: w } = commitTx(j, w, E.createInstances([makePart()]).drafts)!);
    const u = undo(j, w);
    const r = commitTx(u.journal, u.world, E.createInstances([makePart()]).drafts)!;
    expect(r.journal.ops).toHaveLength(1);
    expect(canRedo(r.journal)).toBe(false);
  });

  it('ignores no-op updates and rejects invalid ops atomically', () => {
    const { j, w } = setup();
    expect(commitTx(j, w, E.patchProps(w, ['spawn'], {}).drafts)).toBeNull();
    const p = makePart();
    const bad = [...E.createInstances([p]).drafts, ...E.createInstances([p]).drafts]; // duplicate id
    expect(commitTx(j, w, bad)).toBeNull();
  });

  it('round-trips through serialize/deserialize', () => {
    let { j, w } = setup();
    ({ journal: j, world: w } = commitTx(j, w, E.createInstances([makePart(), makePart('Wedge')]).drafts)!);
    ({ journal: j, world: w } = undo(j, w));
    const back = deserializeJournal(serializeJournal(j))!;
    expect(back.cursor).toBe(0);
    expect(back.ops).toHaveLength(2);
    expect(current(back)).toEqual(w);
  });

  it('migrates v1 saves', () => {
    const v1 = JSON.stringify({ v: 1, parts: [{ id: 'x', name: 'Step', shape: 'sphere', pos: [1, 2, 3], size: [2, 2, 2], rotY: 45, color: '#fb8c00', anchored: true }] });
    const j = deserializeJournal(v1)!;
    const w = current(j);
    expect(w.byId.x.props).toMatchObject({ shape: 'Ball', position: [1, 2, 3], orientation: [0, 45, 0], anchored: true });
    expect(w.byId.x.parent).toBe('Workspace');
  });

  it('rejects garbage', () => {
    expect(deserializeJournal('not json')).toBeNull();
    expect(deserializeJournal('{"format":"other"}')).toBeNull();
  });

  it('compacts without changing the world or splitting a tx', () => {
    let { j, w } = setup();
    for (let i = 0; i < 10; i++) ({ journal: j, world: w } = commitTx(j, w, E.createInstances([makePart(), makePart()]).drafts)!);
    const c = compact(j, 5);
    expect(c.ops.length).toBe(6); // keeping 5 would split a 2-op tx, so it keeps 6
    expect(current(c)).toEqual(w);
    expect(replay(c.base, c.ops)).toEqual(w);
  });

  it('auto-compacts past the trigger', () => {
    let { j, w } = setup();
    const p = makePart();
    ({ journal: j, world: w } = commitTx(j, w, E.createInstances([p]).drafts)!);
    for (let i = 0; i <= COMPACT_TRIGGER; i++) {
      ({ journal: j, world: w } = commitTx(j, w, E.patchProps(w, [p.id], { transparency: (i % 10) / 10 + 0.01 }).drafts)!);
    }
    expect(j.ops.length).toBeLessThanOrEqual(COMPACT_TRIGGER);
    expect(current(j)).toEqual(w);
  });
});

describe('edits', () => {
  it('groups, ungroups and deletes subtrees with a correct undo', () => {
    let { j, w } = setup();
    const a = makePart();
    const b = makePart();
    ({ journal: j, world: w } = commitTx(j, w, E.createInstances([a, b]).drafts)!);
    const g = E.group(w, [a.id, b.id]);
    ({ journal: j, world: w } = commitTx(j, w, g.drafts)!);
    const model = g.select![0];
    expect(children(w, model).map((c) => c.id)).toEqual([a.id, b.id]);

    ({ journal: j, world: w } = commitTx(j, w, E.deleteInstances(w, [model]).drafts)!);
    expect(w.byId[model]).toBeUndefined();
    expect(w.byId[a.id]).toBeUndefined();
    const u = undo(j, w);
    expect(children(u.world, model)).toHaveLength(2);

    const ug = E.ungroup(u.world, [model]);
    const r = commitTx(u.journal, u.world, ug.drafts)!;
    expect(r.world.byId[model]).toBeUndefined();
    expect(r.world.byId[a.id].parent).toBe('Workspace');
  });

  it('copy/paste makes fresh ids and keeps the hierarchy', () => {
    let { j, w } = setup();
    const a = makePart();
    ({ journal: j, world: w } = commitTx(j, w, E.createInstances([a]).drafts)!);
    const g = E.group(w, [a.id]);
    ({ journal: j, world: w } = commitTx(j, w, g.drafts)!);
    const clip = E.copy(w, g.select!);
    const p = E.paste(clip, 'ReplicatedStorage', [0, 5, 0]);
    const r = commitTx(j, w, p.drafts)!;
    const newModel = p.select![0];
    expect(newModel).not.toBe(g.select![0]);
    expect(r.world.byId[newModel].parent).toBe('ReplicatedStorage');
    const kid = children(r.world, newModel)[0];
    expect(kid.id).not.toBe(a.id);
    expect(kid.props!.position[1]).toBeCloseTo(a.props!.position[1] + 5);
    // pasted into ReplicatedStorage, so not rendered
    expect(workspaceParts(r.world).some((x) => x.id === kid.id)).toBe(false);
  });

  it('duplicate lifts the copy on top', () => {
    const w0 = emptyWorld();
    const a = makePart('Block', 'Workspace', { position: [0, 0.5, 0] });
    const w = commitTx(newJournal(w0), w0, E.createInstances([a]).drafts)!.world;
    const d = E.duplicate(w, [a.id]);
    const created = d.drafts[0].after!;
    expect(created.props!.position[1]).toBeCloseTo(1.5);
  });

  it('translate moves every part in a model', () => {
    let { j, w } = setup();
    const a = makePart('Block', 'Workspace', { position: [0, 0, 0] });
    const b = makePart('Block', 'Workspace', { position: [4, 0, 0] });
    ({ journal: j, world: w } = commitTx(j, w, E.createInstances([a, b]).drafts)!);
    const g = E.group(w, [a.id, b.id]);
    ({ journal: j, world: w } = commitTx(j, w, g.drafts)!);
    w = commitTx(j, w, E.translate(w, g.select!, [1, 2, 3]).drafts)!.world;
    expect(w.byId[a.id].props!.position).toEqual([1, 2, 3]);
    expect(w.byId[b.id].props!.position).toEqual([5, 2, 3]);
  });

  it('refuses to reparent into own descendant', () => {
    let { j, w } = setup();
    const a = makePart();
    ({ journal: j, world: w } = commitTx(j, w, E.createInstances([a]).drafts)!);
    const g = E.group(w, [a.id]);
    w = commitTx(j, w, g.drafts)!.world;
    expect(E.reparent(w, g.select!, a.id).drafts).toHaveLength(0);
  });
});
