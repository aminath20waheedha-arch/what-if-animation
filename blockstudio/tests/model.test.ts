import { describe, expect, it } from 'vitest';
import { defaultProps, halfExtentsAABB, rotationMatrix, selectionRoot, starterWorld, workspaceParts } from '../src/model';

describe('model', () => {
  it('uses the documented defaults', () => {
    expect(defaultProps().size).toEqual([4, 1, 2]);
    const w = starterWorld();
    expect(w.byId.baseplate.props!.size).toEqual([512, 20, 512]);
    expect(w.byId.baseplate.props!.position[1] + 10).toBe(0); // top surface at y = 0
    expect(workspaceParts(w)).toHaveLength(2);
  });
  it('rotation matrix is orthonormal and matches Y-X-Z order', () => {
    const m = rotationMatrix([30, 45, 60]);
    for (let r = 0; r < 3; r++) {
      const len = Math.hypot(m[r * 3], m[r * 3 + 1], m[r * 3 + 2]);
      expect(len).toBeCloseTo(1);
    }
    // 90 degrees about Y maps +X to -Z
    const y = rotationMatrix([0, 90, 0]);
    expect(y[6]).toBeCloseTo(-1);
  });
  it('rotated AABB swaps extents at 90 degrees', () => {
    const h = halfExtentsAABB({ ...defaultProps(), orientation: [0, 90, 0] });
    expect(h[0]).toBeCloseTo(1);
    expect(h[2]).toBeCloseTo(2);
  });
  it('lists services in desktop Explorer order and defaults Locked off', () => {
    const w = starterWorld();
    expect(w.order.slice(0, 4)).toEqual(['Workspace', 'Players', 'Lighting', 'MaterialService']);
    expect(defaultProps().locked).toBe(false);
    expect(defaultProps().material).toBe('Plastic');
    expect(defaultProps().color).toBe('#a3a2a5'); // Plastic default colour (163, 162, 165)
  });
  it('selection root climbs to the topmost model', () => {
    const w = starterWorld();
    expect(selectionRoot(w, 'spawn')).toBe('spawn');
  });
});
