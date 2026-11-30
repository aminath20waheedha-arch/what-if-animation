import { describe, expect, it } from 'vitest';
import * as E from '../src/edits';
import { DATASTORE_VALUE_LIMIT, Chunk, chunkInstances, exportWorld, planPublish, reassemble } from '../src/exporter';
import { commitTx, current, newJournal } from '../src/journal';
import { starterWorld } from '../src/model';
import { futsalSetup } from '../src/prefabs';

function futsalWorld() {
  const j = newJournal(starterWorld());
  const r = commitTx(j, current(j), E.createInstances(futsalSetup()).drafts, 'Insert Futsal setup')!;
  return r.world;
}

describe('exporter', () => {
  it('exports parents before children with no services', () => {
    const f = exportWorld(futsalWorld(), 'Futsal');
    const seen = new Set(['Workspace', 'Lighting', 'ReplicatedStorage', 'ServerScriptService', 'StarterGui']);
    for (const i of f.instances) {
      expect(seen.has(i.parent)).toBe(true);
      seen.add(i.id);
    }
    expect(f.instances.find((i) => i.class === 'Workspace')).toBeUndefined();
  });

  it('chunks under the limit and reassembles exactly', () => {
    const f = exportWorld(futsalWorld());
    const limit = 2000; // force many chunks
    const chunks = chunkInstances(f.instances, limit);
    expect(chunks.length).toBeGreaterThan(3);
    for (const c of chunks) expect(JSON.stringify(c).length).toBeLessThanOrEqual(limit);
    expect(chunks.flatMap((c) => c.i)).toEqual(f.instances);
  });

  it('plans keys within 50 chars and round-trips through a fake DataStore', () => {
    const f = exportWorld(futsalWorld());
    const plan = planPublish(f, 'futsal_1v1', 'abc123', 3000);
    const store = new Map<string, unknown>();
    for (const e of plan.entries) store.set(e.key, JSON.parse(JSON.stringify(e.value)));
    store.set('futsal_1v1', plan.manifest);
    for (const k of store.keys()) expect(k.length).toBeLessThanOrEqual(50);
    const back = reassemble(plan.manifest, (k) => store.get(k) as Chunk);
    expect(back).toEqual(f.instances);
  });

  it('default chunk target is under the documented DataStore limit', () => {
    const f = exportWorld(futsalWorld());
    const plan = planPublish(f, 'w', 'v1');
    expect(plan.entries).toHaveLength(1);
    expect(JSON.stringify(plan.entries[0].value).length).toBeLessThan(DATASTORE_VALUE_LIMIT);
  });

  it('rejects bad world ids', () => {
    expect(() => planPublish(exportWorld(starterWorld()), 'bad id!', 'v1')).toThrow();
  });
});

describe('futsal acceptance layout', () => {
  it('has a lobby, six duel pods and a pitch with two goals', () => {
    const f = exportWorld(futsalWorld());
    const byName = (n: string) => f.instances.filter((i) => i.name === n);
    expect(byName('Lobby')).toHaveLength(1);
    const pods = f.instances.filter((i) => /^Pod\d$/.test(i.name));
    expect(pods).toHaveLength(6);
    const podFolder = byName('DuelPods')[0];
    for (const p of pods) expect(p.parent).toBe(podFolder.id);
    expect(byName('Pitch')).toHaveLength(1);
    expect(byName('GoalA')).toHaveLength(1);
    expect(byName('GoalB')).toHaveLength(1);
    expect(byName('GoalZone')).toHaveLength(2);
    expect(byName('Ball')[0].anchored).toBe(false);
    expect(f.instances.some((i) => i.class === 'SpawnLocation')).toBe(true);
  });
});
