import { describe, expect, it } from 'vitest';
import { GRAVITY, JUMP_HEIGHT, JUMP_VELOCITY, STEP, Sim, WALK_SPEED, matToQuat } from '../src/physics';
import { emptyWorld, insert, makePart, rotationMatrix, starterWorld } from '../src/model';

const idle = { move: [0, 0] as [number, number], jump: false };

function run(sim: Sim, seconds: number, input = idle, onStep?: () => void) {
  const n = Math.round(seconds / STEP);
  for (let i = 0; i < n; i++) { sim.update(STEP, input); onStep?.(); }
}

describe('physics calibration', () => {
  it('free fall matches 196.2 studs/s^2', () => {
    let w = emptyWorld();
    w = insert(w, makePart('Block', 'Workspace', { position: [0, 1000, 0], anchored: false }));
    const sim = new Sim(w);
    const id = sim.dynamicIds[0];
    run(sim, 0.5);
    const v = -sim.bodies.get(id)!.velocity.y;
    expect(v).toBeGreaterThan(GRAVITY * 0.5 * 0.97);
    expect(v).toBeLessThan(GRAVITY * 0.5 * 1.01);
  });

  it('jump apex is close to JumpHeight 7.2 and walk speed is 16', () => {
    const sim = new Sim(starterWorld());
    run(sim, 1); // settle on the spawn
    expect(sim.grounded).toBe(true);
    const y0 = sim.charPosition()[1];
    let apex = y0;
    sim.update(STEP, { move: [0, 0], jump: true });
    run(sim, 1, idle, () => { apex = Math.max(apex, sim.charPosition()[1]); });
    expect(JUMP_VELOCITY).toBeCloseTo(53.15, 1);
    expect(apex - y0).toBeGreaterThan(JUMP_HEIGHT * 0.9);
    expect(apex - y0).toBeLessThan(JUMP_HEIGHT * 1.1);

    const x0 = sim.charPosition()[0];
    run(sim, 1, { move: [1, 0], jump: false });
    const speed = sim.charPosition()[0] - x0;
    expect(speed).toBeGreaterThan(WALK_SPEED * 0.95);
    expect(speed).toBeLessThan(WALK_SPEED * 1.05);
  });

  it('anchored parts stay put, unanchored parts land and fall asleep', () => {
    let w = starterWorld();
    w = insert(w, makePart('Block', 'Workspace', { position: [20, 10, 20], anchored: false }));
    w = insert(w, makePart('Wedge', 'Workspace', { position: [30, 10, 20], anchored: false }));
    w = insert(w, makePart('Cylinder', 'Workspace', { position: [40, 10, 20], anchored: false, size: [2, 2, 2] }));
    w = insert(w, makePart('CornerWedge', 'Workspace', { position: [50, 10, 20], anchored: false, size: [2, 2, 2] }));
    w = insert(w, makePart('Block', 'Workspace', { position: [0, 50, 40], anchored: true }));
    const sim = new Sim(w);
    run(sim, 4);
    const ys = sim.dynamicIds.map((id) => sim.bodies.get(id)!.position.y);
    for (const y of ys) { expect(y).toBeGreaterThan(0); expect(y).toBeLessThan(2); }
    expect(sim.sleepingCount()).toBeGreaterThanOrEqual(3); // the cylinder lies on its side and may still be rolling
    expect([...sim.bodies.values()].find((b) => b.position.y === 50)).toBeDefined();
  });

  it('respawns after falling below FallenPartsDestroyHeight', () => {
    const sim = new Sim(emptyWorld());
    run(sim, 3);
    expect(sim.charPosition()[1]).toBeGreaterThan(-500);
  });

  it('quaternion conversion matches the rotation matrix', () => {
    const q = matToQuat(rotationMatrix([0, 90, 0]));
    expect(q[1]).toBeCloseTo(Math.SQRT1_2);
    expect(q[3]).toBeCloseTo(Math.SQRT1_2);
  });
});
