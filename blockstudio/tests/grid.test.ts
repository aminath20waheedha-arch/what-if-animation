import { describe, expect, it } from 'vitest';
import { gridMoveAmount, gridScaleAmount } from '../src/gizmo';
import { makePart } from '../src/model';
describe('grid snapping', () => {
  it('lands the lower face on the world grid', () => {
    const p = makePart('Block', 'Workspace', { position: [0.3, 0.5, 0], size: [4, 1, 2] }); // x face at -1.7
    const a = gridMoveAmount([p], [1, 0, 0], 2.2, 1, true);
    expect(Math.round((-1.7 + a) * 1000) / 1000).toBe(1);
    expect(gridMoveAmount([p], [-1, 0, 0], 0.6, 1, true)).toBeCloseTo(0.3); // face -1.7 -> -2
  });
  it('counts steps from the start in local space', () => {
    const p = makePart('Block');
    expect(gridMoveAmount([p], [1, 0, 0], 2.4, 1, false)).toBe(2);
  });
  it('scales to whole cells, never below one', () => {
    const p = makePart('Block', 'Workspace', { size: [4, 1, 2] });
    expect(gridScaleAmount(p, 0, 1.4, 1)).toBe(1);
    expect(gridScaleAmount(p, 1, -3, 1)).toBe(0);
  });
});
