/**
 * Luau standard library: base functions, string (with Lua patterns), table, math (with Luau's
 * clamp/sign/round/noise), os, coroutine, task, bit32, utf8.
 */
import {
  Interp, LuaError, LuaFunction, LuaTable, LuaThread, YieldReq, fmtNum, isUserdata, luaType, luaTypeof, pairsIter, toNumber, truthy,
} from './interp';
import { PatternError, hasSpecials, patternFind } from './lpattern';
import { Scheduler } from './scheduler';

type Gen<T> = Generator<YieldReq, T, any>;

export function fn(name: string, f: (args: any[], I: Interp) => any): LuaFunction {
  return new LuaFunction(name, f);
}
export function tableFrom(obj: Record<string, any>): LuaTable {
  const t = new LuaTable();
  for (const k of Object.keys(obj)) t.set(k, obj[k]);
  return t;
}
export function arrayToTable(arr: any[]): LuaTable {
  const t = new LuaTable();
  for (let i = 0; i < arr.length; i++) t.set(i + 1, arr[i]);
  return t;
}

function argErr(I: Interp, n: number, fname: string, msg: string): never {
  return I.rt(`invalid argument #${n} to '${fname}' (${msg})`);
}
function checkNum(I: Interp, v: any, n: number, fname: string): number {
  const x = toNumber(v);
  if (x === undefined) argErr(I, n, fname, `number expected, got ${v === undefined ? 'no value' : luaTypeof(v)}`);
  return x!;
}
function optNum(I: Interp, v: any, n: number, fname: string, d: number): number {
  return v === undefined || v === null ? d : checkNum(I, v, n, fname);
}
function checkStr(I: Interp, v: any, n: number, fname: string): string {
  if (typeof v === 'string') return v;
  if (typeof v === 'number') return fmtNum(v);
  return argErr(I, n, fname, `string expected, got ${v === undefined ? 'no value' : luaTypeof(v)}`);
}
function checkTable(I: Interp, v: any, n: number, fname: string): LuaTable {
  if (!(v instanceof LuaTable)) argErr(I, n, fname, `table expected, got ${v === undefined ? 'no value' : luaTypeof(v)}`);
  return v;
}

// ---------------- string.format ----------------

function padTo(s: string, width: number, left: boolean, zero: boolean): string {
  if (s.length >= width) return s;
  if (left) return s + ' '.repeat(width - s.length);
  if (zero) {
    const sign = s[0] === '-' || s[0] === '+' ? s[0] : '';
    return sign + '0'.repeat(width - s.length) + s.slice(sign.length);
  }
  return ' '.repeat(width - s.length) + s;
}
function expForm(v: number, prec: number, upper: boolean): string {
  let s = v.toExponential(prec);
  s = s.replace(/e([+-])(\d)$/, 'e$10$2');
  return upper ? s.toUpperCase() : s;
}
function gForm(v: number, prec: number, alt: boolean, upper: boolean): string {
  if (!Number.isFinite(v)) return Number.isNaN(v) ? 'nan' : v > 0 ? 'inf' : '-inf';
  const P = prec === 0 ? 1 : prec;
  const X = v === 0 ? 0 : Math.floor(Math.log10(Math.abs(v)));
  let s: string;
  if (P > X && X >= -4) s = v.toFixed(Math.max(0, P - 1 - X));
  else s = expForm(v, P - 1, upper);
  if (!alt) {
    if (s.includes('e') || s.includes('E')) s = s.replace(/\.?0+([eE])/, '$1');
    else if (s.includes('.')) s = s.replace(/\.?0+$/, '');
  }
  return s;
}

function* format(I: Interp, args: any[]): Gen<string> {
  const f = checkStr(I, args[0], 1, 'format');
  let ai = 1;
  let out = '';
  for (let i = 0; i < f.length; i++) {
    const c = f[i];
    if (c !== '%') { out += c; continue; }
    const m = /^([-+ #0]*)(\d*)(?:\.(\d*))?([diouxXeEfgGqscaA%])/.exec(f.slice(i + 1));
    if (!m) I.rt(`invalid option '%${f[i + 1] ?? ''}' to 'format'`);
    i += m![0].length;
    const [, flags, w, p, conv] = m!;
    if (conv === '%') { out += '%'; continue; }
    const argn = ai + 1;
    const a = args[ai++];
    const width = w ? Number(w) : 0;
    const prec = p === undefined ? undefined : Number(p || 0);
    const left = flags.includes('-'), zero = flags.includes('0'), plus = flags.includes('+'), space = flags.includes(' '), alt = flags.includes('#');
    let s: string;
    const sign = (n: number, body: string) => (n >= 0 && !Object.is(n, -0) ? (plus ? '+' : space ? ' ' : '') : '') + body;
    switch (conv) {
      case 'd': case 'i': {
        const n = checkNum(I, a, argn, 'format');
        if (!Number.isInteger(n)) I.rt(`invalid argument #${argn} to 'format' (number has no integer representation)`);
        s = sign(n, String(Math.trunc(n)));
        if (prec !== undefined) s = s.replace(/\d+/, (d) => d.padStart(prec, '0'));
        break;
      }
      case 'u': s = String(Math.trunc(checkNum(I, a, argn, 'format')) >>> 0); break;
      case 'o': s = (Math.trunc(checkNum(I, a, argn, 'format')) >>> 0).toString(8); break;
      case 'x': case 'X': {
        const n = Math.trunc(checkNum(I, a, argn, 'format'));
        s = (n < 0 ? BigInt.asUintN(64, BigInt(n)) : BigInt(n)).toString(16);
        if (conv === 'X') s = s.toUpperCase();
        if (alt && n !== 0) s = (conv === 'X' ? '0X' : '0x') + s;
        break;
      }
      case 'c': s = String.fromCharCode(checkNum(I, a, argn, 'format')); break;
      case 'e': case 'E': { const n = checkNum(I, a, argn, 'format'); s = sign(n, expForm(n, prec ?? 6, conv === 'E')); break; }
      case 'f': {
        const n = checkNum(I, a, argn, 'format');
        s = Number.isFinite(n) ? sign(n, n.toFixed(prec ?? 6)) : Number.isNaN(n) ? 'nan' : n > 0 ? 'inf' : '-inf';
        break;
      }
      case 'g': case 'G': { const n = checkNum(I, a, argn, 'format'); s = sign(n, gForm(n, prec ?? 6, alt, conv === 'G')); break; }
      case 'a': case 'A': { const n = checkNum(I, a, argn, 'format'); s = n.toString(16); break; }
      case 'q': {
        const str = checkStr(I, a, argn, 'format');
        s = '"' + str.replace(/[\\"\n\r\0]/g, (ch) => (ch === '\n' ? '\\n' : ch === '\r' ? '\\r' : ch === '\0' ? '\\0' : '\\' + ch)) + '"';
        break;
      }
      case 's': {
        if (a === undefined && ai - 1 >= args.length) I.rt(`invalid argument #${argn} to 'format' (string expected, got no value)`);
        s = yield* I.tostring(a);
        if (prec !== undefined) s = s.slice(0, prec);
        break;
      }
      default: s = '';
    }
    out += padTo(s, width, left, zero && !left && conv !== 's');
  }
  return out;
}

// ---------------- string library ----------------

function strIndex(i: number, len: number): number {
  if (i >= 0) return i;
  return Math.max(0, len + i + 1);
}

function makeString(I: Interp): LuaTable {
  const S = new LuaTable();
  const pfn = (name: string, f: (args: any[]) => any) => S.set(name, fn(name, f));
  pfn('len', (a) => [checkStr(I, a[0], 1, 'len').length]);
  pfn('lower', (a) => [checkStr(I, a[0], 1, 'lower').toLowerCase()]);
  pfn('upper', (a) => [checkStr(I, a[0], 1, 'upper').toUpperCase()]);
  pfn('reverse', (a) => [checkStr(I, a[0], 1, 'reverse').split('').reverse().join('')]);
  pfn('rep', (a) => {
    const s = checkStr(I, a[0], 1, 'rep');
    const n = Math.floor(checkNum(I, a[1], 2, 'rep'));
    const sep = a[2] === undefined ? '' : checkStr(I, a[2], 3, 'rep');
    if (n <= 0) return [''];
    if ((s.length + sep.length) * n > 1e7) I.rt('resulting string too large');
    return [Array(n).fill(s).join(sep)];
  });
  pfn('sub', (a) => {
    const s = checkStr(I, a[0], 1, 'sub');
    const len = s.length;
    let i = strIndex(Math.floor(optNum(I, a[1], 2, 'sub', 1)), len);
    let j = strIndex(Math.floor(optNum(I, a[2], 3, 'sub', -1)), len);
    if (i < 1) i = 1;
    if (j > len) j = len;
    return [i > j ? '' : s.slice(i - 1, j)];
  });
  pfn('byte', (a) => {
    const s = checkStr(I, a[0], 1, 'byte');
    const i = strIndex(Math.floor(optNum(I, a[1], 2, 'byte', 1)), s.length);
    const j = strIndex(Math.floor(optNum(I, a[2], 3, 'byte', i)), s.length);
    const out: number[] = [];
    for (let k = Math.max(1, i); k <= Math.min(j, s.length); k++) out.push(s.charCodeAt(k - 1));
    return out;
  });
  pfn('char', (a) => [a.map((c, k) => String.fromCharCode(checkNum(I, c, k + 1, 'char'))).join('')]);
  pfn('format', (a) => (function* () { return [yield* format(I, a)]; })());
  const find = (a: any[], fname: string, isFind: boolean) => {
    const s = checkStr(I, a[0], 1, fname);
    const pat = checkStr(I, a[1], 2, fname);
    let init = strIndex(Math.floor(optNum(I, a[2], 3, fname, 1)), s.length);
    if (init < 1) init = 1;
    if (init > s.length + 1) return [undefined];
    if (isFind && (truthy(a[3]) || !hasSpecials(pat))) {
      const k = s.indexOf(pat, init - 1);
      return k < 0 ? [undefined] : [k + 1, k + pat.length];
    }
    try {
      const m = patternFind(s, pat, init - 1);
      if (!m) return [undefined];
      if (isFind) return [m.start + 1, m.end, ...(m.explicit ? m.captures : [])];
      return m.captures;
    } catch (e) {
      if (e instanceof PatternError) I.rt(`invalid argument #2 to '${fname}' (${e.message})`);
      throw e;
    }
  };
  pfn('find', (a) => find(a, 'find', true));
  pfn('match', (a) => find(a, 'match', false));
  pfn('gmatch', (a) => {
    const s = checkStr(I, a[0], 1, 'gmatch');
    const pat = checkStr(I, a[1], 2, 'gmatch');
    let pos = 0;
    let lastEnd = -1;
    return [fn('gmatch_iter', () => {
      while (pos <= s.length) {
        let m;
        try { m = patternFind(s, pat, pos); } catch (e) { if (e instanceof PatternError) I.rt(e.message); throw e; }
        if (!m) { pos = s.length + 1; return [undefined]; }
        if (m.end === m.start && m.end === lastEnd) { pos = m.start + 1; continue; }
        pos = m.end > m.start ? m.end : m.start + 1;
        lastEnd = m.end;
        return m.captures;
      }
      return [undefined];
    })];
  });
  pfn('gsub', (a) => (function* (): Gen<any[]> {
    const s = checkStr(I, a[0], 1, 'gsub');
    const pat = checkStr(I, a[1], 2, 'gsub');
    const repl = a[2];
    const maxN = a[3] === undefined ? Infinity : Math.floor(checkNum(I, a[3], 4, 'gsub'));
    const rt = luaType(repl);
    if (!['string', 'number', 'table', 'function'].includes(rt)) argErr(I, 3, 'gsub', `string/function/table expected, got ${luaTypeof(repl)}`);
    const anchor = pat[0] === '^';
    let pos = 0, n = 0, out = '';
    while (n < maxN) {
      let m;
      try { m = patternFind(s, pat, pos); } catch (e) { if (e instanceof PatternError) I.rt(`invalid argument #2 to 'gsub' (${e.message})`); throw e; }
      if (!m || (anchor && m.start !== pos)) break;
      if (m.start > pos) out += s.slice(pos, m.start);
      const whole = s.slice(m.start, m.end);
      n++;
      let rep: any;
      if (rt === 'string' || rt === 'number') {
        const r = typeof repl === 'number' ? fmtNum(repl) : repl;
        rep = r.replace(/%([0-9%])/g, (_: string, d: string) => {
          if (d === '%') return '%';
          if (d === '0') return whole;
          const cap = m!.captures[Number(d) - 1];
          if (cap === undefined) I.rt(`invalid capture index %${d} in replacement string`);
          return typeof cap === 'number' ? fmtNum(cap) : cap;
        });
      } else {
        const key = m.captures[0];
        rep = rt === 'table' ? yield* I.index(repl, key) : (yield* I.call(repl, m.captures))[0];
        if (rep === undefined || rep === false) rep = whole;
        else if (typeof rep === 'number') rep = fmtNum(rep);
        else if (typeof rep !== 'string') I.rt(`invalid replacement value (a ${luaTypeof(rep)})`);
      }
      out += rep;
      if (m.end > m.start) pos = m.end;
      else { if (m.start < s.length) out += s[m.start]; pos = m.start + 1; }
      if (pos > s.length || anchor) break;
    }
    if (pos < s.length) out += s.slice(pos);
    return [out, n];
  })());
  pfn('split', (a) => {
    const s = checkStr(I, a[0], 1, 'split');
    const sep = a[1] === undefined ? ',' : checkStr(I, a[1], 2, 'split');
    const parts = sep === '' ? s.split('') : s.split(sep);
    return [arrayToTable(parts)];
  });
  return S;
}

// ---------------- table library ----------------

function* mergeSort(arr: any[], less: (a: any, b: any) => Gen<boolean>): Gen<any[]> {
  if (arr.length < 2) return arr;
  const mid = arr.length >> 1;
  const l = yield* mergeSort(arr.slice(0, mid), less);
  const r = yield* mergeSort(arr.slice(mid), less);
  const out: any[] = [];
  let i = 0, j = 0;
  while (i < l.length && j < r.length) {
    if (yield* less(r[j], l[i])) out.push(r[j++]); else out.push(l[i++]);
  }
  while (i < l.length) out.push(l[i++]);
  while (j < r.length) out.push(r[j++]);
  return out;
}

function makeTable(I: Interp): LuaTable {
  const T = new LuaTable();
  const pfn = (name: string, f: (args: any[]) => any) => T.set(name, fn(name, f));
  const ro = (t: LuaTable) => { if (t.frozen) I.rt('attempt to modify a readonly table'); };
  pfn('insert', (a) => {
    const t = checkTable(I, a[0], 1, 'insert');
    ro(t);
    const n = t.length();
    if (a.length === 2) { t.set(n + 1, a[1]); return []; }
    if (a.length !== 3) I.rt("wrong number of arguments to 'insert'");
    const pos = Math.floor(checkNum(I, a[1], 2, 'insert'));
    if (pos < 1 || pos > n + 1) argErr(I, 2, 'insert', 'position out of bounds');
    for (let k = n; k >= pos; k--) t.set(k + 1, t.get(k));
    t.set(pos, a[2]);
    return [];
  });
  pfn('remove', (a) => {
    const t = checkTable(I, a[0], 1, 'remove');
    ro(t);
    const n = t.length();
    if (a.length < 2) { if (n === 0) return [undefined]; const v = t.get(n); t.set(n, undefined); return [v]; }
    const pos = Math.floor(checkNum(I, a[1], 2, 'remove'));
    if (n === 0 && (pos === 0 || pos === n)) return [t.get(pos)];
    if (pos < 1 || pos > n + 1) argErr(I, 2, 'remove', 'position out of bounds');
    const v = t.get(pos);
    for (let k = pos; k < n; k++) t.set(k, t.get(k + 1));
    t.set(n, undefined);
    return [v];
  });
  pfn('concat', (a) => {
    const t = checkTable(I, a[0], 1, 'concat');
    const sep = a[1] === undefined ? '' : checkStr(I, a[1], 2, 'concat');
    const i = optNum(I, a[2], 3, 'concat', 1), j = optNum(I, a[3], 4, 'concat', t.length());
    const out: string[] = [];
    for (let k = i; k <= j; k++) {
      const v = t.get(k);
      if (typeof v === 'string') out.push(v);
      else if (typeof v === 'number') out.push(fmtNum(v));
      else I.rt(`invalid value (at index ${k}) in table for 'concat'`);
    }
    return [out.join(sep)];
  });
  pfn('unpack', (a) => {
    const t = checkTable(I, a[0], 1, 'unpack');
    const i = optNum(I, a[1], 2, 'unpack', 1), j = optNum(I, a[2], 3, 'unpack', t.length());
    if (j - i >= 8000) I.rt('too many results to unpack');
    const out: any[] = [];
    for (let k = i; k <= j; k++) out.push(t.get(k));
    return out;
  });
  pfn('pack', (a) => { const t = arrayToTable(a); t.set('n', a.length); return [t]; });
  pfn('sort', (a) => (function* (): Gen<any[]> {
    const t = checkTable(I, a[0], 1, 'sort');
    ro(t);
    const cmp = a[1];
    const n = t.length();
    const arr: any[] = [];
    for (let k = 1; k <= n; k++) arr.push(t.get(k));
    const less = cmp !== undefined
      ? function* (x: any, y: any): Gen<boolean> { return truthy((yield* I.call(cmp, [x, y]))[0]); }
      : function* (x: any, y: any): Gen<boolean> { return yield* I.lt(x, y, '<'); };
    const sorted = yield* mergeSort(arr, less);
    for (let k = 0; k < n; k++) t.set(k + 1, sorted[k]);
    return [];
  })());
  pfn('find', (a) => {
    const t = checkTable(I, a[0], 1, 'find');
    const init = optNum(I, a[2], 3, 'find', 1);
    for (let k = init; k <= t.length(); k++) if (t.get(k) === a[1]) return [k];
    return [undefined];
  });
  pfn('clear', (a) => { const t = checkTable(I, a[0], 1, 'clear'); ro(t); t.arr = []; t.hash.clear(); return []; });
  pfn('clone', (a) => {
    const t = checkTable(I, a[0], 1, 'clone');
    const c = new LuaTable();
    c.arr = [...t.arr]; c.hash = new Map(t.hash); c.metatable = t.metatable;
    return [c];
  });
  pfn('freeze', (a) => { const t = checkTable(I, a[0], 1, 'freeze'); t.frozen = true; return [t]; });
  pfn('isfrozen', (a) => [checkTable(I, a[0], 1, 'isfrozen').frozen]);
  pfn('create', (a) => {
    const n = Math.floor(checkNum(I, a[0], 1, 'create'));
    const t = new LuaTable();
    if (a[1] !== undefined) for (let k = 1; k <= n; k++) t.set(k, a[1]);
    return [t];
  });
  pfn('maxn', (a) => {
    const t = checkTable(I, a[0], 1, 'maxn');
    let m = 0;
    for (const k of t.keys()) if (typeof k === 'number' && k > m) m = k;
    return [m];
  });
  pfn('move', (a) => {
    const src = checkTable(I, a[0], 1, 'move');
    const f = checkNum(I, a[1], 2, 'move'), e = checkNum(I, a[2], 3, 'move'), t = checkNum(I, a[3], 4, 'move');
    const dst = a[4] === undefined ? src : checkTable(I, a[4], 5, 'move');
    if (e >= f) {
      if (t > f || t > e || dst !== src) for (let k = 0; k <= e - f; k++) dst.set(t + k, src.get(f + k));
      else for (let k = e - f; k >= 0; k--) dst.set(t + k, src.get(f + k));
    }
    return [dst];
  });
  return T;
}

// ---------------- math ----------------

/** Seedable PRNG (mulberry32), so math.randomseed is repeatable. */
export function makeRng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Improved Perlin noise (Ken Perlin's reference permutation) for math.noise.
const PERM = (() => {
  const p = [151, 160, 137, 91, 90, 15, 131, 13, 201, 95, 96, 53, 194, 233, 7, 225, 140, 36, 103, 30, 69, 142, 8, 99, 37, 240, 21, 10, 23, 190, 6, 148, 247, 120, 234, 75, 0, 26, 197, 62, 94, 252, 219, 203, 117, 35, 11, 32, 57, 177, 33, 88, 237, 149, 56, 87, 174, 20, 125, 136, 171, 168, 68, 175, 74, 165, 71, 134, 139, 48, 27, 166, 77, 146, 158, 231, 83, 111, 229, 122, 60, 211, 133, 230, 220, 105, 92, 41, 55, 46, 245, 40, 244, 102, 143, 54, 65, 25, 63, 161, 1, 216, 80, 73, 209, 76, 132, 187, 208, 89, 18, 169, 200, 196, 135, 130, 116, 188, 159, 86, 164, 100, 109, 198, 173, 186, 3, 64, 52, 217, 226, 250, 124, 123, 5, 202, 38, 147, 118, 126, 255, 82, 85, 212, 207, 206, 59, 227, 47, 16, 58, 17, 182, 189, 28, 42, 223, 183, 170, 213, 119, 248, 152, 2, 44, 154, 163, 70, 221, 153, 101, 155, 167, 43, 172, 9, 129, 22, 39, 253, 19, 98, 108, 110, 79, 113, 224, 232, 178, 185, 112, 104, 218, 246, 97, 228, 251, 34, 242, 193, 238, 210, 144, 12, 191, 179, 162, 241, 81, 51, 145, 235, 249, 14, 239, 107, 49, 192, 214, 31, 181, 199, 106, 157, 184, 84, 204, 176, 115, 121, 50, 45, 127, 4, 150, 254, 138, 236, 205, 93, 222, 114, 67, 29, 24, 72, 243, 141, 128, 195, 78, 66, 215, 61, 156, 180];
  return [...p, ...p];
})();
function perlin(x: number, y: number, z: number): number {
  const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  const lerp = (t: number, a: number, b: number) => a + t * (b - a);
  const grad = (h: number, x: number, y: number, z: number) => {
    const hh = h & 15;
    const u = hh < 8 ? x : y, v = hh < 4 ? y : hh === 12 || hh === 14 ? x : z;
    return ((hh & 1) === 0 ? u : -u) + ((hh & 2) === 0 ? v : -v);
  };
  const X = Math.floor(x) & 255, Y = Math.floor(y) & 255, Z = Math.floor(z) & 255;
  x -= Math.floor(x); y -= Math.floor(y); z -= Math.floor(z);
  const u = fade(x), v = fade(y), w = fade(z);
  const P = PERM;
  const A = P[X] + Y, AA = P[A] + Z, AB = P[A + 1] + Z, B = P[X + 1] + Y, BA = P[B] + Z, BB = P[B + 1] + Z;
  return lerp(w, lerp(v, lerp(u, grad(P[AA], x, y, z), grad(P[BA], x - 1, y, z)), lerp(u, grad(P[AB], x, y - 1, z), grad(P[BB], x - 1, y - 1, z))),
    lerp(v, lerp(u, grad(P[AA + 1], x, y, z - 1), grad(P[BA + 1], x - 1, y, z - 1)), lerp(u, grad(P[AB + 1], x, y - 1, z - 1), grad(P[BB + 1], x - 1, y - 1, z - 1))));
}

function makeMath(I: Interp): LuaTable {
  const M = new LuaTable();
  let rng = makeRng(Date.now());
  const n1 = (name: string, f: (x: number) => number) => M.set(name, fn(name, (a) => [f(checkNum(I, a[0], 1, name))]));
  n1('abs', Math.abs); n1('ceil', Math.ceil); n1('floor', Math.floor); n1('sqrt', Math.sqrt); n1('sin', Math.sin);
  n1('cos', Math.cos); n1('tan', Math.tan); n1('asin', Math.asin); n1('acos', Math.acos); n1('exp', Math.exp);
  n1('sinh', Math.sinh); n1('cosh', Math.cosh); n1('tanh', Math.tanh); n1('log10', Math.log10);
  n1('deg', (x) => (x * 180) / Math.PI); n1('rad', (x) => (x * Math.PI) / 180);
  n1('sign', (x) => (x > 0 ? 1 : x < 0 ? -1 : 0));
  n1('round', (x) => (x < 0 ? -Math.round(-x) : Math.round(x)));
  M.set('atan', fn('atan', (a) => [a[1] === undefined ? Math.atan(checkNum(I, a[0], 1, 'atan')) : Math.atan2(checkNum(I, a[0], 1, 'atan'), checkNum(I, a[1], 2, 'atan'))]));
  M.set('atan2', fn('atan2', (a) => [Math.atan2(checkNum(I, a[0], 1, 'atan2'), checkNum(I, a[1], 2, 'atan2'))]));
  M.set('log', fn('log', (a) => {
    const x = checkNum(I, a[0], 1, 'log');
    if (a[1] === undefined) return [Math.log(x)];
    const b = checkNum(I, a[1], 2, 'log');
    return [b === 2 ? Math.log2(x) : b === 10 ? Math.log10(x) : Math.log(x) / Math.log(b)];
  }));
  M.set('pow', fn('pow', (a) => [Math.pow(checkNum(I, a[0], 1, 'pow'), checkNum(I, a[1], 2, 'pow'))]));
  M.set('fmod', fn('fmod', (a) => [checkNum(I, a[0], 1, 'fmod') % checkNum(I, a[1], 2, 'fmod')]));
  M.set('modf', fn('modf', (a) => { const x = checkNum(I, a[0], 1, 'modf'); const ip = x >= 0 ? Math.floor(x) : Math.ceil(x); return [ip, Number.isFinite(x) ? x - ip : 0]; }));
  M.set('frexp', fn('frexp', (a) => {
    const x = checkNum(I, a[0], 1, 'frexp');
    if (x === 0 || !Number.isFinite(x)) return [x, 0];
    const e = Math.floor(Math.log2(Math.abs(x))) + 1;
    return [x / 2 ** e, e];
  }));
  M.set('ldexp', fn('ldexp', (a) => [checkNum(I, a[0], 1, 'ldexp') * 2 ** checkNum(I, a[1], 2, 'ldexp')]));
  M.set('min', fn('min', (a) => { if (!a.length) argErr(I, 1, 'min', 'number expected, got no value'); return [Math.min(...a.map((v, k) => checkNum(I, v, k + 1, 'min')))]; }));
  M.set('max', fn('max', (a) => { if (!a.length) argErr(I, 1, 'max', 'number expected, got no value'); return [Math.max(...a.map((v, k) => checkNum(I, v, k + 1, 'max')))]; }));
  M.set('clamp', fn('clamp', (a) => {
    const x = checkNum(I, a[0], 1, 'clamp'), lo = checkNum(I, a[1], 2, 'clamp'), hi = checkNum(I, a[2], 3, 'clamp');
    if (lo > hi) I.rt("invalid argument #3 to 'clamp' (max must be greater than or equal to min)");
    return [Math.min(hi, Math.max(lo, x))];
  }));
  M.set('noise', fn('noise', (a) => [perlin(optNum(I, a[0], 1, 'noise', 0), optNum(I, a[1], 2, 'noise', 0), optNum(I, a[2], 3, 'noise', 0))]));
  M.set('random', fn('random', (a) => {
    const r = rng();
    if (a.length === 0) return [r];
    const lo = a.length >= 2 ? Math.floor(checkNum(I, a[0], 1, 'random')) : 1;
    const hi = Math.floor(checkNum(I, a.length >= 2 ? a[1] : a[0], a.length >= 2 ? 2 : 1, 'random'));
    if (lo > hi) argErr(I, a.length >= 2 ? 2 : 1, 'random', 'interval is empty');
    return [lo + Math.floor(r * (hi - lo + 1))];
  }));
  M.set('randomseed', fn('randomseed', (a) => { rng = makeRng(Math.floor(optNum(I, a[0], 1, 'randomseed', Date.now()))); return []; }));
  M.set('huge', Infinity);
  M.set('pi', Math.PI);
  return M;
}

// ---------------- os ----------------

function makeOs(I: Interp, clockStart: number): LuaTable {
  const O = new LuaTable();
  O.set('time', fn('time', (a) => {
    if (a[0] instanceof LuaTable) {
      const t = a[0];
      const d = new Date(Number(t.get('year')), Number(t.get('month')) - 1, Number(t.get('day')), Number(t.get('hour') ?? 12), Number(t.get('min') ?? 0), Number(t.get('sec') ?? 0));
      return [Math.floor(d.getTime() / 1000)];
    }
    return [Math.floor(Date.now() / 1000)];
  }));
  O.set('clock', fn('clock', () => [(Date.now() - clockStart) / 1000]));
  O.set('date', fn('date', (a) => {
    let f = a[0] === undefined ? '%c' : checkStr(I, a[0], 1, 'date');
    const t = a[1] === undefined ? Date.now() / 1000 : checkNum(I, a[1], 2, 'date');
    const utc = f[0] === '!';
    if (utc) f = f.slice(1);
    const d = new Date(t * 1000);
    const g = {
      year: utc ? d.getUTCFullYear() : d.getFullYear(), month: (utc ? d.getUTCMonth() : d.getMonth()) + 1, day: utc ? d.getUTCDate() : d.getDate(),
      hour: utc ? d.getUTCHours() : d.getHours(), min: utc ? d.getUTCMinutes() : d.getMinutes(), sec: utc ? d.getUTCSeconds() : d.getSeconds(),
      wday: (utc ? d.getUTCDay() : d.getDay()) + 1,
    };
    if (f.startsWith('*t')) {
      const start = utc ? Date.UTC(g.year, 0, 1) : new Date(g.year, 0, 1).getTime();
      return [tableFrom({ ...g, yday: Math.floor((d.getTime() - start) / 864e5) + 1, isdst: false })];
    }
    const p2 = (n: number) => String(n).padStart(2, '0');
    const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    return [f.replace(/%(.)/g, (_m, c: string) => {
      switch (c) {
        case 'Y': return String(g.year); case 'y': return p2(g.year % 100); case 'm': return p2(g.month); case 'd': return p2(g.day);
        case 'H': return p2(g.hour); case 'I': return p2(((g.hour + 11) % 12) + 1); case 'M': return p2(g.min); case 'S': return p2(g.sec);
        case 'p': return g.hour < 12 ? 'AM' : 'PM'; case 'A': return DAYS[g.wday - 1]; case 'a': return DAYS[g.wday - 1].slice(0, 3);
        case 'B': return MONTHS[g.month - 1]; case 'b': return MONTHS[g.month - 1].slice(0, 3);
        case 'c': return `${DAYS[g.wday - 1].slice(0, 3)} ${MONTHS[g.month - 1].slice(0, 3)} ${p2(g.day)} ${p2(g.hour)}:${p2(g.min)}:${p2(g.sec)} ${g.year}`;
        case 'x': return `${p2(g.month)}/${p2(g.day)}/${p2(g.year % 100)}`; case 'X': return `${p2(g.hour)}:${p2(g.min)}:${p2(g.sec)}`;
        case '%': return '%';
        default: return '%' + c;
      }
    })];
  }));
  O.set('difftime', fn('difftime', (a) => [checkNum(I, a[0], 1, 'difftime') - optNum(I, a[1], 2, 'difftime', 0)]));
  return O;
}

// ---------------- base library ----------------

export interface StdlibOptions {
  sched: Scheduler;
  /** Seconds since the game started (time()). */
  now: () => number;
}

export function installStdlib(I: Interp, opts: StdlibOptions): LuaTable {
  const G = I.globals;
  const { sched } = opts;
  const set = (name: string, f: (args: any[]) => any) => G.set(name, fn(name, f));
  const clockStart = Date.now();

  set('print', (a) => (function* () {
    const parts: string[] = [];
    for (const v of a) parts.push(yield* I.tostring(v));
    I.host.print(parts.join(' '), 'info');
    return [];
  })());
  set('warn', (a) => (function* () {
    const parts: string[] = [];
    for (const v of a) parts.push(yield* I.tostring(v));
    I.host.print(parts.join(' '), 'warn');
    return [];
  })());
  set('error', (a) => {
    const msg = a[0];
    const level = a[1] === undefined ? 1 : toNumber(a[1]) ?? 1;
    if (typeof msg === 'string' && level > 0) throw new LuaError(I.where() + msg);
    throw new LuaError(msg);
  });
  set('assert', (a) => {
    if (!truthy(a[0])) {
      if (a.length < 2) I.rt('assertion failed!');
      throw new LuaError(a[1]);
    }
    return a;
  });
  const protect = function* (f: any, args: any[], handler?: any): Gen<any[]> {
    const th = I.cur;
    const saved = th ? { chunk: th.chunk, line: th.line } : null;
    try {
      const r = yield* I.call(f, args);
      return [true, ...r];
    } catch (e) {
      if (th && saved) { th.chunk = saved.chunk; th.line = saved.line; }
      const val = e instanceof LuaError ? e.value : e instanceof Error ? e.message : String(e);
      if (handler !== undefined) return [false, ...(yield* I.call(handler, [val]))];
      return [false, val];
    }
  };
  set('pcall', (a) => protect(a[0], a.slice(1)));
  set('xpcall', (a) => protect(a[0], a.slice(2), a[1]));
  set('type', (a) => { if (!a.length) argErr(I, 1, 'type', 'value expected'); return [luaType(a[0])]; });
  set('typeof', (a) => [luaTypeof(a[0])]);
  set('tostring', (a) => (function* () { return [yield* I.tostring(a[0])]; })());
  set('tonumber', (a) => {
    const v = a[0];
    if (a[1] === undefined) return [toNumber(v)];
    const base = checkNum(I, a[1], 2, 'tonumber');
    const s = checkStr(I, v, 1, 'tonumber').trim().toLowerCase();
    if (!s) return [undefined];
    const digits = '0123456789abcdefghijklmnopqrstuvwxyz'.slice(0, base);
    const neg = s[0] === '-';
    const body = neg ? s.slice(1) : s;
    if (!body || [...body].some((c) => !digits.includes(c))) return [undefined];
    const n = parseInt(body, base);
    return [neg ? -n : n];
  });
  set('select', (a) => {
    const n = a[0];
    if (n === '#') return [a.length - 1];
    const i = Math.floor(checkNum(I, n, 1, 'select'));
    if (i < 0) { if (-i > a.length - 1) argErr(I, 1, 'select', 'index out of range'); return a.slice(a.length + i); }
    if (i === 0) argErr(I, 1, 'select', 'index out of range');
    return a.slice(i);
  });
  set('rawget', (a) => [checkTable(I, a[0], 1, 'rawget').get(a[1])]);
  set('rawset', (a) => { checkTable(I, a[0], 1, 'rawset').set(a[1], a[2]); return [a[0]]; });
  set('rawequal', (a) => [a[0] === a[1]]);
  set('rawlen', (a) => [a[0] instanceof LuaTable ? a[0].length() : checkStr(I, a[0], 1, 'rawlen').length]);
  set('setmetatable', (a) => {
    const t = checkTable(I, a[0], 1, 'setmetatable');
    const mt = a[1];
    if (mt !== undefined && !(mt instanceof LuaTable)) argErr(I, 2, 'setmetatable', 'nil or table expected');
    if (t.metatable?.get('__metatable') !== undefined) I.rt('cannot change a protected metatable');
    t.metatable = mt ?? null;
    return [t];
  });
  set('getmetatable', (a) => {
    const mt = I.getMetatable(a[0]);
    if (!mt) return [undefined];
    const prot = mt.get('__metatable');
    return [prot !== undefined ? prot : mt];
  });
  const next = (a: any[]) => {
    const t = checkTable(I, a[0], 1, 'next');
    const keys = t.keys();
    let idx = 0;
    if (a[1] !== undefined) {
      idx = keys.indexOf(a[1]) + 1;
      if (idx === 0) I.rt("invalid key to 'next'");
    }
    for (; idx < keys.length; idx++) { const v = t.get(keys[idx]); if (v !== undefined) return [keys[idx], v]; }
    return [undefined];
  };
  set('next', next);
  set('pairs', (a) => {
    const t = checkTable(I, a[0], 1, 'pairs');
    return [pairsIter(t), t, undefined];
  });
  const ipairsIter = fn('ipairs_iter', (a) => (function* () {
    const i = (a[1] as number) + 1;
    const v = a[0] instanceof LuaTable ? a[0].get(i) : yield* I.index(a[0], i);
    return v === undefined ? [undefined] : [i, v];
  })());
  set('ipairs', (a) => {
    if (a[0] === undefined || a[0] === null) argErr(I, 1, 'ipairs', 'table expected, got nil');
    return [ipairsIter, a[0], 0];
  });
  set('loadstring', () => I.rt('loadstring() is not available'));
  set('newproxy', () => [new LuaTable()]);
  set('gcinfo', () => [0]);
  set('collectgarbage', (a) => [a[0] === 'count' ? 0 : 0]);

  const string = makeString(I);
  G.set('string', string);
  I.stringMeta = tableFrom({ __index: string });
  const table = makeTable(I);
  G.set('table', table);
  G.set('unpack', table.get('unpack'));
  G.set('math', makeMath(I));
  G.set('os', makeOs(I, clockStart));
  G.set('_G', G);
  G.set('_VERSION', 'Luau');
  G.set('shared', new LuaTable());

  // ---- utf8 / bit32 (common subset) ----
  G.set('utf8', tableFrom({
    char: fn('char', (a) => [String.fromCodePoint(...a.map((c, k) => checkNum(I, c, k + 1, 'char')))]),
    len: fn('len', (a) => [[...checkStr(I, a[0], 1, 'len')].length]),
    charpattern: '[\x00-\x7F\xC2-\xFD][\x80-\xBF]*',
    codepoint: fn('codepoint', (a) => {
      const s = checkStr(I, a[0], 1, 'codepoint');
      const i = optNum(I, a[1], 2, 'codepoint', 1), j = optNum(I, a[2], 3, 'codepoint', i);
      const out: number[] = [];
      for (let k = i; k <= j; k++) { const c = s.codePointAt(k - 1); if (c !== undefined) out.push(c); }
      return out;
    }),
  }));
  const u = (x: any, k: number, f: string) => checkNum(I, x, k, f) >>> 0;
  G.set('bit32', tableFrom({
    band: fn('band', (a) => [a.reduce((acc, x, k) => (acc & u(x, k + 1, 'band')) >>> 0, 0xffffffff)]),
    bor: fn('bor', (a) => [a.reduce((acc, x, k) => (acc | u(x, k + 1, 'bor')) >>> 0, 0)]),
    bxor: fn('bxor', (a) => [a.reduce((acc, x, k) => (acc ^ u(x, k + 1, 'bxor')) >>> 0, 0)]),
    bnot: fn('bnot', (a) => [~u(a[0], 1, 'bnot') >>> 0]),
    btest: fn('btest', (a) => [a.reduce((acc, x, k) => (acc & u(x, k + 1, 'btest')) >>> 0, 0xffffffff) !== 0]),
    lshift: fn('lshift', (a) => [(u(a[0], 1, 'lshift') << checkNum(I, a[1], 2, 'lshift')) >>> 0]),
    rshift: fn('rshift', (a) => [u(a[0], 1, 'rshift') >>> checkNum(I, a[1], 2, 'rshift')]),
    arshift: fn('arshift', (a) => [(u(a[0], 1, 'arshift') >> checkNum(I, a[1], 2, 'arshift')) >>> 0]),
    extract: fn('extract', (a) => { const w = optNum(I, a[2], 3, 'extract', 1); return [(u(a[0], 1, 'extract') >>> checkNum(I, a[1], 2, 'extract')) & ((1 << w) - 1)]; }),
  }));

  // ---- coroutine ----
  const resume = function* (co: LuaThread, args: any[]): Gen<any[]> {
    if (!(co instanceof LuaThread)) I.rt("invalid argument #1 to 'resume' (thread expected)");
    if (co.status === 'dead') return [false, 'cannot resume dead coroutine'];
    if (co.status === 'running' || co.status === 'normal') return [false, 'cannot resume non-suspended coroutine'];
    const prev = I.cur;
    if (prev) prev.status = 'normal';
    co.status = 'running';
    I.cur = co;
    let r: IteratorResult<YieldReq, any[]>;
    try {
      if (!co.gen) { co.gen = I.call(co.fn, args); r = co.gen.next(); }
      else r = co.gen.next(args);
    } catch (e) {
      co.status = 'dead';
      I.cur = prev;
      if (prev) prev.status = 'running';
      return [false, e instanceof LuaError ? e.value : e instanceof Error ? e.message : String(e)];
    }
    I.cur = prev;
    if (prev) prev.status = 'running';
    if (r.done) { co.status = 'dead'; return [true, ...(r.value ?? [])]; }
    co.status = 'suspended';
    if (r.value.k === 'co') return [true, ...r.value.values];
    sched.park(co, r.value); // it waited (task.wait inside a coroutine): the scheduler resumes it
    return [true];
  };
  G.set('coroutine', tableFrom({
    create: fn('create', (a) => {
      if (!(a[0] instanceof LuaFunction)) argErr(I, 1, 'create', 'function expected');
      const co = new LuaThread(a[0], 'coroutine', I.cur?.env ?? G);
      co.isCoroutine = true;
      co.chunk = a[0].body?.chunk ?? I.cur?.chunk ?? '?';
      return [co];
    }),
    resume: fn('resume', (a) => resume(a[0], a.slice(1))),
    yield: fn('yield', (a) => (function* (): Gen<any[]> { const r: any[] = yield { k: 'co', values: a } as YieldReq; return r ?? []; })()),
    status: fn('status', (a) => [(a[0] as LuaThread).status]),
    running: fn('running', () => [I.cur]),
    isyieldable: fn('isyieldable', () => [true]),
    close: fn('close', (a) => { const co = a[0] as LuaThread; co.status = 'dead'; sched.cancel(co); return [true]; }),
    wrap: fn('wrap', (a) => {
      const co = new LuaThread(a[0], 'coroutine', I.cur?.env ?? G);
      co.isCoroutine = true;
      co.chunk = (a[0] as LuaFunction).body?.chunk ?? '?';
      return [fn('wrapped', (args) => (function* () {
        const r = yield* resume(co, args);
        if (!r[0]) throw new LuaError(r[1]);
        return r.slice(1);
      })())];
    }),
  }));

  // ---- task / legacy scheduling ----
  const envOf = () => I.cur?.env ?? G;
  const startThread = (f: any, args: any[], how: 'spawn' | 'defer' | number): LuaThread => {
    if (f instanceof LuaThread) {
      if (how === 'spawn') sched.resume(f, args);
      else if (how === 'defer') sched.park(f, { k: 'defer' });
      else sched.delay(f, how);
      return f;
    }
    if (!(f instanceof LuaFunction)) I.rt(`invalid argument #1 (function or thread expected, got ${luaTypeof(f)})`);
    if (how === 'spawn') return sched.spawn(f, args, envOf(), 'task');
    if (how === 'defer') return sched.defer(f, args, envOf(), 'task');
    const th = new LuaThread(f, 'task', envOf());
    th.chunk = f.body?.chunk ?? '?';
    // First resume of a delayed thread must pass the user's args, not the wait results.
    const wrapper = new LuaFunction('delayed', () => I.call(f, args));
    th.fn = wrapper;
    sched.delay(th, how);
    return th;
  };
  const wait = function* (t: number, legacy: boolean): Gen<any[]> {
    const r = yield { k: 'wait', t: legacy ? Math.max(0.03, t) : t } as YieldReq;
    return legacy ? r : [r[0]];
  };
  G.set('task', tableFrom({
    wait: fn('wait', (a) => wait(optNum(I, a[0], 1, 'wait', 0), false)),
    spawn: fn('spawn', (a) => [startThread(a[0], a.slice(1), 'spawn')]),
    defer: fn('defer', (a) => [startThread(a[0], a.slice(1), 'defer')]),
    delay: fn('delay', (a) => [startThread(a[1], a.slice(2), Math.max(0, optNum(I, a[0], 1, 'delay', 0)))]),
    cancel: fn('cancel', (a) => { if (a[0] instanceof LuaThread) sched.cancel(a[0]); return []; }),
    synchronize: fn('synchronize', () => []),
    desynchronize: fn('desynchronize', () => []),
  }));
  set('wait', (a) => wait(optNum(I, a[0], 1, 'wait', 0.03), true));
  set('delay', (a) => { startThread(a[1], [], Math.max(0.03, optNum(I, a[0], 1, 'delay', 0))); return []; });
  set('spawn', (a) => { startThread(a[0], [], 'defer'); return []; });
  set('tick', () => [Date.now() / 1000]);
  set('time', () => [opts.now()]);
  set('elapsedTime', () => [opts.now()]);
  return G;
}

export { isUserdata };
