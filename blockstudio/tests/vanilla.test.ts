import { describe, expect, it } from 'vitest';
import { gridCells, manifestSource, matchIcons, normalize, pngSize } from '../scripts/vanilla-lib.mjs';

describe('vanilla icon mapping', () => {
  it('reads PNG headers', () => {
    const b = Buffer.alloc(24);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
    b.write('IHDR', 12, 'ascii');
    b.writeUInt32BE(32, 16);
    b.writeUInt32BE(16, 20);
    expect(pngSize(b)).toEqual({ width: 32, height: 16 });
    expect(pngSize(Buffer.from('nope'))).toBeNull();
  });
  it('normalizes names', () => {
    expect(normalize('Move-Tool@2x.png')).toBe('movetool');
  });
  it('matches exact names first and prefers @2x', () => {
    const m = matchIcons(['icons/Move.png', 'icons/Move@2x.png', 'icons/MoveTool.png', 'x/Workspace.png', 'Undo_Arrow.png']);
    expect(m.move).toBe('icons/Move@2x.png');
    expect(m.workspace).toBe('x/Workspace.png');
    expect(m.undo).toBe('Undo_Arrow.png');
    expect(m.rotate).toBeUndefined();
  });
  it('honours overrides', () => {
    expect(matchIcons(['a.png'], { rotate: 'a.png' }).rotate).toBe('a.png');
  });
  it('slices grids in reading order', () => {
    const c = gridCells(64, 32, 16, 0, 0);
    expect(c).toHaveLength(8);
    expect(c[4]).toEqual({ x: 0, y: 16, w: 16, h: 16 });
  });
  it('emits static requires', () => {
    expect(manifestSource({ move: 'a/b.png' })).toContain('"move": require("./a/b.png")');
  });
});
