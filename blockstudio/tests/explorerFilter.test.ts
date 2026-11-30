import { describe, expect, it } from 'vitest';
import { parse, pathMatches, search, tokenize } from '../src/explorerFilter';
import { Instance, World, emptyWorld, insert, makeContainer, makePart } from '../src/model';

function world() {
  let w: World = emptyWorld();
  const cart = { ...makeContainer('Model', 'Workspace', 'Cart'), id: 'cart' };
  const barrier = { ...makeContainer('Model', 'cart', 'Barrier'), id: 'barrier' };
  const add = (i: Instance) => { w = insert(w, i); };
  add(cart);
  add(barrier);
  add({ ...makePart('Block', 'barrier', { anchored: true, material: 'SmoothPlastic' }, 'Trim'), id: 'trim' });
  add({ ...makePart('Block', 'cart', { anchored: false, canCollide: false, material: 'Plastic', transparency: 0.5 }, 'Seat'), id: 'seat' });
  add({ ...makePart('Ball', 'Workspace', { anchored: true, material: 'Neon' }, 'Light Source'), id: 'light' });
  add({ ...makePart('Block', 'ServerStorage', {}, 'Fence'), id: 'fence' });
  add({ ...makePart('Block', 'Workspace', {}, 'SpawnLocation'), className: 'SpawnLocation', id: 'spawn' });
  return w;
}
const ids = (s: Set<string> | null) => (s ? [...s].sort() : null);

describe('explorer search', () => {
  const w = world();
  it('empty query is no filter', () => { expect(search(w, '   ')).toBeNull(); });
  it('matches names case-insensitively, quoted names with spaces', () => {
    expect(ids(search(w, 'fen'))).toEqual(['fence']);
    expect(ids(search(w, '"light source"'))).toEqual(['light']);
  });
  it('compares properties with partial values and spacing', () => {
    expect(ids(search(w, 'Material == plas'))).toEqual(['fence', 'seat', 'spawn', 'trim']); // Plastic + SmoothPlastic
    expect(ids(search(w, 'Material == smooth'))).toEqual(['trim']);
    expect(ids(search(w, 'Anchored=true'))).toEqual(['light', 'trim']);
    expect(ids(search(w, 'Transparency > 0.2'))).toEqual(['seat']);
    expect(ids(search(w, 'ClassName = Model'))).toEqual(['barrier', 'cart']);
  });
  it('supports is: with subclasses', () => {
    expect(ids(search(w, 'is:BasePart'))).toEqual(['fence', 'light', 'seat', 'spawn', 'trim']);
    expect(ids(search(w, 'is:Model'))).toEqual(['barrier', 'cart']);
  });
  it('combines with and / or / parentheses', () => {
    expect(ids(search(w, 'Anchored=true CanCollide=true'))).toEqual(['light', 'trim']);
    expect(ids(search(w, 'Anchored=true and is:Ball'))).toEqual([]);
    expect(ids(search(w, 'Seat or Fence'))).toEqual(['fence', 'seat']);
    expect(ids(search(w, '(Anchored=true Material=neon) or (CanCollide=false)'))).toEqual(['light', 'seat']);
  });
  it('matches ancestry paths with * and **', () => {
    expect(ids(search(w, 'workspace.Cart'))).toEqual(['cart']);
    expect(ids(search(w, 'Cart.*'))).toEqual(['barrier', 'seat']);
    expect(ids(search(w, 'Cart.*.*'))).toEqual(['trim']);
    expect(ids(search(w, 'Cart.**'))).toEqual(['barrier', 'seat', 'trim']);
    expect(ids(search(w, 'Cart.*.Trim'))).toEqual(['trim']);
  });
  it('tag: matches nothing until tags exist', () => { expect(ids(search(w, 'tag:Lamp'))).toEqual([]); });
  it('tokenizes operators with spaces', () => {
    expect(tokenize('Material == plas  is:Part')).toEqual(['Material==plas', 'is:Part']);
    expect(parse('a or')).toEqual({ t: 'name', v: 'a' });
  });
  it('path suffix rules', () => {
    expect(pathMatches(['workspace', 'cart', 'seat'], ['cart', '*'])).toBe(true);
    expect(pathMatches(['workspace', 'cart'], ['cart', '*'])).toBe(false);
  });
});
