import { describe, expect, it } from 'vitest';
import { angleAround, closestOnAxis, matrixToOrientation, moveDrafts, rayPlane, rotateDrafts, scaleDrafts, snap, wrapDeg } from '../src/gizmo';
import { emptyWorld, makePart, rotationMatrix } from '../src/model';

describe('gizmo math', () => {
  it('projects a ray onto an axis', () => {
    // ray looking down -Z from (3, 0, 10) should hit the X axis at t = 3
    expect(closestOnAxis({ o: [3, 0, 10], d: [0, 0, -1] }, [0, 0, 0], [1, 0, 0])).toBeCloseTo(3);
    // parallel ray is undefined
    expect(closestOnAxis({ o: [0, 0, 10], d: [1, 0, 0] }, [0, 0, 0], [1, 0, 0])).toBeNull();
  });
  it('hits planes', () => {
    expect(rayPlane({ o: [0, 10, 0], d: [0, -1, 0] }, [0, 2, 0], [0, 1, 0])).toEqual([0, 2, 0]);
    expect(rayPlane({ o: [0, 10, 0], d: [0, 1, 0] }, [0, 2, 0], [0, 1, 0])).toBeNull();
  });
  it('measures signed angles', () => {
    expect(angleAround([0, 0, 0], [0, 1, 0], [1, 0, 0], [0, 0, -1])).toBeCloseTo(90);
    expect(angleAround([0, 0, 0], [0, 1, 0], [1, 0, 0], [0, 0, 1])).toBeCloseTo(-90);
  });
  it('snaps and wraps', () => {
    expect(snap(1.26, 0.25)).toBe(1.25);
    expect(snap(1.26, 0.25, false)).toBe(1.26);
    expect(wrapDeg(190)).toBe(-170);
    expect(wrapDeg(-180)).toBe(180);
  });
  it('round-trips orientation through matrices', () => {
    for (const o of [[10, 20, 30], [-45, 135, 60], [0, -90, 0], [89, 0, 12]] as [number, number, number][]) {
      const back = matrixToOrientation(rotationMatrix(o));
      const m1 = rotationMatrix(o), m2 = rotationMatrix(back);
      m1.forEach((v, i) => expect(m2[i]).toBeCloseTo(v, 4));
    }
  });
});

describe('drag drafts', () => {
  const w = emptyWorld();
  it('moves along an axis', () => {
    const p = makePart('Block', 'Workspace', { position: [0, 1, 0] });
    expect(moveDrafts(w, [p], 0, 2)[0].after!.props!.position).toEqual([2, 1, 0]);
    expect(moveDrafts(w, [p], 0, 0)).toEqual([]);
  });
  it('scales one face, keeping the opposite face fixed', () => {
    const p = makePart('Block', 'Workspace', { position: [0, 0, 0], size: [4, 1, 2] });
    const after = scaleDrafts(w, [p], 0, 1, 2)[0].after!.props!;
    expect(after.size[0]).toBe(6);
    expect(after.position[0]).toBeCloseTo(1); // min face stays at -2
    const neg = scaleDrafts(w, [p], 0, -1, 2)[0].after!.props!;
    expect(neg.position[0]).toBeCloseTo(-1);
  });
  it('scales along the local axis of a rotated part', () => {
    const p = makePart('Block', 'Workspace', { position: [0, 0, 0], size: [4, 1, 2], orientation: [0, 90, 0] });
    const after = scaleDrafts(w, [p], 0, 1, 2)[0].after!.props!;
    expect(after.position[2]).toBeCloseTo(-1); // local +X points to world -Z at Y=90
  });
  it('never scales below the minimum size', () => {
    const p = makePart('Block', 'Workspace', { size: [1, 1, 1] });
    expect(scaleDrafts(w, [p], 1, 1, -10)[0].after!.props!.size[1]).toBe(0.001);
  });
  it('rotates about a pivot', () => {
    const p = makePart('Block', 'Workspace', { position: [2, 0, 0] });
    const after = rotateDrafts(w, [p], 1, 90, [0, 0, 0])[0].after!.props!;
    expect(after.position[0]).toBeCloseTo(0);
    expect(after.position[2]).toBeCloseTo(-2);
    expect(after.orientation[1]).toBeCloseTo(90);
  });
});
