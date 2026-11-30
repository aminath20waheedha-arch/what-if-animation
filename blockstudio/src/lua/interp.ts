/**
 * Tree-walking Luau interpreter. Every evaluator is a generator, so a script can yield anywhere
 * (task.wait, event:Wait(), WaitForChild, coroutine.yield) and be resumed later by the scheduler
 * without blocking the app. Hermes has no WebAssembly and no runtime eval, so this is plain TS.
 *
 * Values: nil = undefined, boolean, number, string, LuaTable, LuaFunction, and userdata (any JS
 * object implementing LuaUserdata, e.g. Instance, Vector3).
 */
import { Expr, FuncBody, Stmt } from './parser';

// ---------------- values ----------------

export class LuaTable {
  hash = new Map<any, any>();
  arr: any[] = [];
  metatable: LuaTable | null = null;
  frozen = false;

  get(k: any): any {
    if (typeof k === 'number') {
      if (Number.isInteger(k) && k >= 1 && k <= this.arr.length) return this.arr[k - 1];
    }
    return this.hash.get(k);
  }
  set(k: any, v: any) {
    if (typeof k === 'number' && Number.isInteger(k) && k >= 1) {
      const n = this.arr.length;
      if (k <= n) {
        if (v === undefined && k === n) { this.arr.pop(); while (this.arr.length && this.arr[this.arr.length - 1] === undefined) this.arr.pop(); }
        else this.arr[k - 1] = v;
        return;
      }
      if (k === n + 1 && v !== undefined) {
        this.arr.push(v);
        this.hash.delete(k);
        // migrate following integer keys from the hash part
        let next = k + 1;
        while (this.hash.has(next)) { this.arr.push(this.hash.get(next)); this.hash.delete(next); next++; }
        return;
      }
    }
    if (v === undefined) this.hash.delete(k); else this.hash.set(k, v);
  }
  length(): number {
    return this.arr.length;
  }
  /** Keys in iteration order: array part, then hash part. */
  keys(): any[] {
    const out: any[] = [];
    for (let i = 0; i < this.arr.length; i++) if (this.arr[i] !== undefined) out.push(i + 1);
    for (const k of this.hash.keys()) out.push(k);
    return out;
  }
}

export type NativeResult = any[] | void | Generator<YieldReq, any[] | void, any>;
export type NativeFn = (args: any[], I: Interp) => NativeResult;

export class LuaFunction {
  /** Global environment of a Lua closure (Lua 5.1 function environments; one per script). */
  env?: LuaTable;
  constructor(public name: string, public native?: NativeFn, public body?: FuncBody, public scope?: Scope) {}
}

/** Implemented by host objects (Roblox Instances, Vector3, ...). */
export interface LuaUserdata {
  luaType: string; // what typeof() returns
  luaIndex?(key: any, I: Interp): any;
  luaSetIndex?(key: any, value: any, I: Interp): void;
  luaToString?(): string;
  luaArith?(op: string, other: any, swapped: boolean): any; // undefined = unsupported
  luaEq?(other: any): boolean;
}
export const isUserdata = (v: any): v is LuaUserdata => v !== null && typeof v === 'object' && typeof v.luaType === 'string';

/** What a thread hands the scheduler when it yields. */
export type YieldReq =
  | { k: 'wait'; t: number }
  | { k: 'signal'; sig: { once(fn: (args: any[]) => void): void } }
  | { k: 'poll'; check: () => any[] | null; until: number; timeoutValue?: any[] }
  | { k: 'co'; values: any[] }
  | { k: 'defer' };

export class LuaError extends Error {
  traceback = '';
  constructor(public value: any, msg?: string) { super(msg ?? (typeof value === 'string' ? value : 'error object')); }
}

class Scope {
  vars = new Map<string, { v: any }>();
  constructor(public parent: Scope | null) {}
  lookup(name: string): { v: any } | undefined {
    let s: Scope | null = this;
    while (s) { const r = s.vars.get(name); if (r) return r; s = s.parent; }
    return undefined;
  }
  declare(name: string, v: any) { this.vars.set(name, { v }); }
}
export { Scope };

/** A running script/coroutine. `gen` is created on first resume. */
export class LuaThread {
  gen: Generator<YieldReq, any[], any> | null = null;
  status: 'suspended' | 'running' | 'normal' | 'dead' = 'suspended';
  chunk = '?';
  line = 0;
  isCoroutine = false;
  /** Set by the scheduler while the thread waits (so it can be cancelled). */
  cancelled = false;
  constructor(public fn: LuaFunction, public name: string, public env: LuaTable) {}
}

type Ctl = undefined | { t: 'break' } | { t: 'continue' } | { t: 'return'; v: any[] };
const BREAK = { t: 'break' as const };
const CONTINUE = { t: 'continue' as const };

export const STEP_LIMIT = 2_000_000;

export function luaType(v: any): string {
  if (v === undefined || v === null) return 'nil';
  switch (typeof v) {
    case 'boolean': return 'boolean';
    case 'number': return 'number';
    case 'string': return 'string';
  }
  if (v instanceof LuaTable) return 'table';
  if (v instanceof LuaFunction) return 'function';
  if (v instanceof LuaThread) return 'thread';
  return 'userdata';
}
export function luaTypeof(v: any): string {
  if (isUserdata(v)) return v.luaType;
  return luaType(v);
}

export const truthy = (v: any) => v !== undefined && v !== null && v !== false;

/** Lua's %.14g number formatting. */
export function fmtNum(n: number): string {
  if (Number.isInteger(n) && Math.abs(n) < 1e15) return String(n);
  if (n === Infinity) return 'inf';
  if (n === -Infinity) return '-inf';
  if (Number.isNaN(n)) return 'nan';
  let s = n.toPrecision(14);
  if (s.includes('e')) {
    let [m, e] = s.split('e');
    if (m.includes('.')) m = m.replace(/0+$/, '').replace(/\.$/, '');
    const ev = Number(e);
    return `${m}e${ev < 0 ? '-' : '+'}${String(Math.abs(ev)).padStart(2, '0')}`;
  }
  if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
  return s;
}

export function toNumber(v: any): number | undefined {
  if (typeof v === 'number') return v;
  if (typeof v === 'string') {
    const s = v.trim();
    if (!s) return undefined;
    if (/^-?0x[0-9a-f]+$/i.test(s)) return parseInt(s, 16);
    const n = Number(s);
    return Number.isNaN(n) && s.toLowerCase() !== 'nan' ? undefined : n;
  }
  return undefined;
}

const ARITH_EVENT: Record<string, string> = { '+': '__add', '-': '__sub', '*': '__mul', '/': '__div', '%': '__mod', '^': '__pow', '//': '__idiv', '..': '__concat' };
const ARITH_NAME: Record<string, string> = { '+': 'add', '-': 'sub', '*': 'mul', '/': 'div', '%': 'mod', '^': 'pow', '//': 'idiv' };

function isGen(r: any): r is Generator {
  return r && typeof r.next === 'function' && typeof r[Symbol.iterator] === 'function';
}

export interface InterpHost {
  print(text: string, level: 'info' | 'warn' | 'error'): void;
}

export class Interp {
  /** Thread currently executing (for error positions). */
  cur: LuaThread | null = null;
  steps = 0;
  stringMeta: LuaTable | null = null;
  globals = new LuaTable();

  constructor(public host: InterpHost) {}

  // ---------- errors ----------
  where(): string {
    const t = this.cur;
    return t ? `${t.chunk}:${t.line}: ` : '';
  }
  rt(msg: string): never { throw new LuaError(this.where() + msg); }

  tostr(v: any): string {
    // raw tostring without __tostring (used in messages)
    if (v === undefined || v === null) return 'nil';
    if (typeof v === 'number') return fmtNum(v);
    if (typeof v === 'string') return v;
    if (typeof v === 'boolean') return String(v);
    if (isUserdata(v)) return v.luaToString ? v.luaToString() : v.luaType;
    if (v instanceof LuaTable) return 'table: 0x' + addr(v);
    if (v instanceof LuaFunction) return 'function: 0x' + addr(v);
    if (v instanceof LuaThread) return 'thread: 0x' + addr(v);
    return String(v);
  }

  *tostring(v: any): Generator<YieldReq, string, any> {
    const mm = this.getMeta(v, '__tostring');
    if (mm !== undefined) {
      const r = (yield* this.call(mm, [v]))[0];
      if (typeof r !== 'string') this.rt("'__tostring' must return a string");
      return r;
    }
    if (v instanceof LuaTable && v.metatable) {
      const name = v.metatable.get('__type');
      if (typeof name === 'string') return name;
    }
    return this.tostr(v);
  }

  // ---------- metatables ----------
  getMetatable(v: any): LuaTable | null {
    if (v instanceof LuaTable) return v.metatable;
    if (typeof v === 'string') return this.stringMeta;
    return null;
  }
  getMeta(v: any, event: string): any {
    const mt = this.getMetatable(v);
    return mt ? mt.get(event) : undefined;
  }

  // ---------- indexing ----------
  *index(obj: any, key: any): Generator<YieldReq, any, any> {
    for (let loop = 0; loop < 100; loop++) {
      if (obj instanceof LuaTable) {
        const v = obj.get(key);
        if (v !== undefined) return v;
        const h = obj.metatable?.get('__index');
        if (h === undefined) return undefined;
        if (h instanceof LuaFunction) return (yield* this.call(h, [obj, key]))[0];
        obj = h;
        continue;
      }
      if (isUserdata(obj)) {
        if (!obj.luaIndex) this.rt(`attempt to index ${obj.luaType} with '${this.tostr(key)}'`);
        return obj.luaIndex(key, this);
      }
      if (typeof obj === 'string') {
        const h = this.stringMeta?.get('__index');
        if (h instanceof LuaTable) return h.get(key);
        return undefined;
      }
      this.rt(`attempt to index ${luaType(obj)} with ${typeof key === 'string' ? `'${key}'` : this.tostr(key)}`);
    }
    this.rt("'__index' chain too long; possible loop");
  }

  *setIndex(obj: any, key: any, val: any): Generator<YieldReq, void, any> {
    for (let loop = 0; loop < 100; loop++) {
      if (obj instanceof LuaTable) {
        if (obj.frozen) this.rt('attempt to modify a readonly table');
        const h = obj.metatable?.get('__newindex');
        if (h === undefined || obj.get(key) !== undefined) {
          if (key === undefined) this.rt('table index is nil');
          if (typeof key === 'number' && Number.isNaN(key)) this.rt('table index is NaN');
          obj.set(key, val);
          return;
        }
        if (h instanceof LuaFunction) { yield* this.call(h, [obj, key, val]); return; }
        obj = h;
        continue;
      }
      if (isUserdata(obj)) {
        if (!obj.luaSetIndex) this.rt(`attempt to index ${obj.luaType} with '${this.tostr(key)}'`);
        obj.luaSetIndex(key, val, this);
        return;
      }
      this.rt(`attempt to index ${luaType(obj)} with ${typeof key === 'string' ? `'${key}'` : this.tostr(key)}`);
    }
    this.rt("'__newindex' chain too long; possible loop");
  }

  // ---------- calls ----------
  *call(f: any, args: any[]): Generator<YieldReq, any[], any> {
    if (f instanceof LuaFunction) {
      if (f.native) {
        const r = f.native(args, this);
        if (isGen(r)) return ((yield* r as any) ?? []) as any[];
        return (r as any[]) ?? [];
      }
      return yield* this.callClosure(f, args);
    }
    const mm = this.getMeta(f, '__call');
    if (mm !== undefined) return yield* this.call(mm, [f, ...args]);
    this.rt(`attempt to call a ${luaType(f)} value`);
  }

  private *callClosure(f: LuaFunction, args: any[]): Generator<YieldReq, any[], any> {
    const body = f.body!;
    const scope = new Scope(f.scope!);
    const ps = body.params;
    for (let i = 0; i < ps.length; i++) scope.declare(ps[i], args[i]);
    if (body.vararg) scope.declare('...', args.slice(ps.length));
    const t = this.cur;
    const saved = t ? { chunk: t.chunk, line: t.line, env: t.env } : null;
    if (t) { t.chunk = body.chunk; if (f.env) t.env = f.env; }
    try {
      const ctl = yield* this.execBlock(body.body, scope);
      return ctl && ctl.t === 'return' ? ctl.v : [];
    } finally {
      if (t && saved && this.cur === t) { t.chunk = saved.chunk; t.line = saved.line; t.env = saved.env; }
    }
  }

  // ---------- statements ----------
  *execBlock(stmts: Stmt[], scope: Scope): Generator<YieldReq, Ctl, any> {
    for (let i = 0; i < stmts.length; i++) {
      const ctl = yield* this.exec(stmts[i], scope);
      if (ctl) return ctl;
    }
    return undefined;
  }

  private *exec(s: Stmt, scope: Scope): Generator<YieldReq, Ctl, any> {
    if (++this.steps > STEP_LIMIT) {
      this.steps = 0;
      this.rt('Script timeout: exhausted allowed execution time');
    }
    if (this.cur) this.cur.line = s.line;
    switch (s.k) {
      case 'local': {
        const vals = yield* this.evalList(s.exprs, scope);
        for (let i = 0; i < s.names.length; i++) scope.declare(s.names[i], vals[i]);
        return;
      }
      case 'localfunc': {
        scope.declare(s.name, undefined);
        scope.vars.get(s.name)!.v = this.closure(s.f, scope);
        return;
      }
      case 'assign': {
        if (s.targets.length === 1 && s.exprs.length === 1) {
          const tg = s.targets[0];
          if (tg.k === 'name') { this.assignName(tg.name, (yield* this.eval(s.exprs[0], scope)), scope); return; }
          const obj = yield* this.eval((tg as any).obj, scope);
          const key = yield* this.eval((tg as any).key, scope);
          const v = yield* this.eval(s.exprs[0], scope);
          if (this.cur) this.cur.line = s.line;
          yield* this.setIndex(obj, key, v);
          return;
        }
        // evaluate all target objects/keys, then values, then assign
        const refs: ({ name: string } | { obj: any; key: any })[] = [];
        for (const tg of s.targets) {
          if (tg.k === 'name') refs.push({ name: tg.name });
          else { const ix = tg as any; refs.push({ obj: yield* this.eval(ix.obj, scope), key: yield* this.eval(ix.key, scope) }); }
        }
        const vals = yield* this.evalList(s.exprs, scope);
        for (let i = 0; i < refs.length; i++) {
          const r = refs[i] as any;
          if (r.name !== undefined) this.assignName(r.name, vals[i], scope);
          else yield* this.setIndex(r.obj, r.key, vals[i]);
        }
        return;
      }
      case 'compound': {
        const tg = s.target;
        if (tg.k === 'name') {
          const cur = yield* this.eval(tg, scope);
          const rhs = yield* this.eval(s.e, scope);
          this.assignName(tg.name, yield* this.arith(s.op, cur, rhs), scope);
          return;
        }
        const ix = tg as any;
        const obj = yield* this.eval(ix.obj, scope);
        const key = yield* this.eval(ix.key, scope);
        const cur = yield* this.index(obj, key);
        const rhs = yield* this.eval(s.e, scope);
        yield* this.setIndex(obj, key, yield* this.arith(s.op, cur, rhs));
        return;
      }
      case 'call':
        yield* this.evalMulti(s.e, scope);
        return;
      case 'do':
        return yield* this.execBlock(s.body, new Scope(scope));
      case 'while':
        while (truthy(yield* this.eval(s.cond, scope))) {
          const ctl = yield* this.execBlock(s.body, new Scope(scope));
          if (ctl) { if (ctl.t === 'break') break; if (ctl.t === 'continue') continue; return ctl; }
          if (++this.steps > STEP_LIMIT) { this.steps = 0; this.rt('Script timeout: exhausted allowed execution time'); }
        }
        return;
      case 'repeat':
        for (;;) {
          const inner = new Scope(scope);
          const ctl = yield* this.execBlock(s.body, inner);
          if (ctl) { if (ctl.t === 'break') break; if (ctl.t !== 'continue') return ctl; }
          if (truthy(yield* this.eval(s.cond, inner))) break;
        }
        return;
      case 'if':
        for (let i = 0; i < s.conds.length; i++) {
          if (truthy(yield* this.eval(s.conds[i], scope))) return yield* this.execBlock(s.bodies[i], new Scope(scope));
        }
        if (s.els) return yield* this.execBlock(s.els, new Scope(scope));
        return;
      case 'fornum': {
        const a = toNumber(yield* this.eval(s.start, scope));
        const b = toNumber(yield* this.eval(s.stop, scope));
        const st = s.step ? toNumber(yield* this.eval(s.step, scope)) : 1;
        if (a === undefined) this.rt("invalid 'for' initial value (number expected)");
        if (b === undefined) this.rt("invalid 'for' limit (number expected)");
        if (st === undefined) this.rt("invalid 'for' step (number expected)");
        if (st === 0) this.rt("invalid 'for' step (step must not be zero)");
        for (let i = a!; st! > 0 ? i <= b! : i >= b!; i += st!) {
          const inner = new Scope(scope);
          inner.declare(s.v, i);
          const ctl = yield* this.execBlock(s.body, inner);
          if (ctl) { if (ctl.t === 'break') break; if (ctl.t === 'continue') continue; return ctl; }
        }
        return;
      }
      case 'forin': {
        const vals = yield* this.evalList(s.exprs, scope);
        let f = vals[0], state = vals[1], ctrl = vals[2];
        // Luau generalized iteration: `for k, v in tbl do`
        if (f instanceof LuaTable && this.getMeta(f, '__call') === undefined) {
          const iter = this.getMeta(f, '__iter');
          if (iter !== undefined) { const r = yield* this.call(iter, [f]); f = r[0]; state = r[1]; ctrl = r[2]; }
          else { const r = pairsIter(f); f = r; state = undefined; ctrl = undefined; }
        }
        for (;;) {
          const rs = yield* this.call(f, [state, ctrl]);
          if (rs[0] === undefined || rs[0] === null) break;
          ctrl = rs[0];
          const inner = new Scope(scope);
          for (let i = 0; i < s.names.length; i++) inner.declare(s.names[i], rs[i]);
          const ctl = yield* this.execBlock(s.body, inner);
          if (ctl) { if (ctl.t === 'break') break; if (ctl.t === 'continue') continue; return ctl; }
        }
        return;
      }
      case 'return': {
        if (s.exprs.length === 1 && (s.exprs[0].k === 'call' || s.exprs[0].k === 'method')) {
          return { t: 'return', v: yield* this.evalMulti(s.exprs[0], scope) };
        }
        return { t: 'return', v: yield* this.evalList(s.exprs, scope) };
      }
      case 'break': return BREAK;
      case 'continue': return CONTINUE;
    }
  }

  private closure(f: FuncBody, scope: Scope): LuaFunction {
    const c = new LuaFunction(f.name, undefined, f, scope);
    c.env = this.cur?.env;
    return c;
  }

  private assignName(name: string, v: any, scope: Scope) {
    const r = scope.lookup(name);
    if (r) r.v = v;
    else {
      const env = this.cur?.env ?? this.globals;
      env.set(name, v);
    }
  }

  // ---------- expressions ----------
  /** Evaluate a list where the last expression may expand to several values. */
  *evalList(exprs: Expr[], sc: Scope): Generator<YieldReq, any[], any> {
    const out: any[] = [];
    for (let i = 0; i < exprs.length; i++) {
      const e = exprs[i];
      if (i === exprs.length - 1 && (e.k === 'call' || e.k === 'method' || e.k === 'vararg')) {
        const vs = yield* this.evalMulti(e, sc);
        for (const v of vs) out.push(v);
      } else out.push(yield* this.eval(e, sc));
    }
    return out;
  }

  private *evalMulti(e: Expr, scope: Scope): Generator<YieldReq, any[], any> {
    if (e.k === 'vararg') {
      const r = scope.lookup('...');
      if (!r) this.rt("cannot use '...' outside a vararg function");
      return r!.v as any[];
    }
    if (e.k === 'call') {
      const f = yield* this.eval(e.fn, scope);
      const args = yield* this.evalArgs(e.args, scope);
      if (this.cur) this.cur.line = e.line;
      if (f === undefined || f === null) this.rt(`attempt to call a nil value${describeCallee(e.fn)}`);
      return yield* this.call(f, args);
    }
    if (e.k === 'method') {
      const obj = yield* this.eval(e.obj, scope);
      if (this.cur) this.cur.line = e.line;
      if (obj === undefined || obj === null) this.rt(`attempt to index nil with '${e.name}'`);
      const f = yield* this.index(obj, e.name);
      const args = yield* this.evalArgs(e.args, scope);
      if (this.cur) this.cur.line = e.line;
      if (f === undefined || f === null) this.rt(`attempt to call missing method '${e.name}' of ${luaTypeof(obj)}`);
      return yield* this.call(f, [obj, ...args]);
    }
    return [yield* this.eval(e, scope)];
  }

  private *evalArgs(args: Expr[], scope: Scope): Generator<YieldReq, any[], any> {
    if (args.length === 0) return [];
    return yield* this.evalList(args, scope);
  }

  *eval(e: Expr, scope: Scope): Generator<YieldReq, any, any> {
    switch (e.k) {
      case 'nil': return undefined;
      case 'true': return true;
      case 'false': return false;
      case 'num': return e.v;
      case 'str': return e.v;
      case 'vararg': return (yield* this.evalMulti(e, scope))[0];
      case 'name': {
        const r = scope.lookup(e.name);
        if (r) return r.v;
        const env = this.cur?.env ?? this.globals;
        const v = env.get(e.name);
        if (v !== undefined) return v;
        return env.metatable ? yield* this.index(env, e.name) : undefined;
      }
      case 'index': {
        const obj = yield* this.eval(e.obj, scope);
        const key = yield* this.eval(e.key, scope);
        if (this.cur) this.cur.line = e.line;
        if (obj === undefined || obj === null) {
          this.rt(`attempt to index nil with ${typeof key === 'string' ? `'${key}'` : this.tostr(key)}`);
        }
        return yield* this.index(obj, key);
      }
      case 'call': case 'method':
        return (yield* this.evalMulti(e, scope))[0];
      case 'paren': return yield* this.eval(e.e, scope);
      case 'func': return this.closure(e.f, scope);
      case 'table': {
        const t = new LuaTable();
        let n = 1;
        for (let i = 0; i < e.items.length; i++) {
          const it = e.items[i];
          if (it.type === 'pos') {
            if (i === e.items.length - 1 && (it.value.k === 'call' || it.value.k === 'method' || it.value.k === 'vararg')) {
              for (const v of yield* this.evalMulti(it.value, scope)) t.set(n++, v);
            } else t.set(n++, yield* this.eval(it.value, scope));
          } else {
            const k = yield* this.eval(it.key, scope);
            if (k === undefined) this.rt('table index is nil');
            t.set(k, yield* this.eval(it.value, scope));
          }
        }
        return t;
      }
      case 'un': {
        if (e.op === 'not') return !truthy(yield* this.eval(e.a, scope));
        const a = yield* this.eval(e.a, scope);
        if (this.cur) this.cur.line = e.line;
        if (e.op === '-') {
          if (typeof a === 'number') return -a;
          const n = toNumber(a);
          if (n !== undefined && typeof a === 'string') return -n;
          const mm = this.getMeta(a, '__unm');
          if (mm !== undefined) return (yield* this.call(mm, [a, a]))[0];
          if (isUserdata(a) && a.luaArith) { const r = a.luaArith('unm', undefined, false); if (r !== undefined) return r; }
          this.rt(`attempt to perform arithmetic (unm) on ${luaTypeof(a)}`);
        }
        // '#'
        if (typeof a === 'string') return a.length;
        const mm = this.getMeta(a, '__len');
        if (mm !== undefined) return (yield* this.call(mm, [a]))[0];
        if (a instanceof LuaTable) return a.length();
        this.rt(`attempt to get length of a ${luaTypeof(a)} value`);
      }
      // eslint-disable-next-line no-fallthrough
      case 'bin': {
        const op = e.op;
        if (op === 'and') { const a = yield* this.eval(e.a, scope); return truthy(a) ? yield* this.eval(e.b, scope) : a; }
        if (op === 'or') { const a = yield* this.eval(e.a, scope); return truthy(a) ? a : yield* this.eval(e.b, scope); }
        const a = yield* this.eval(e.a, scope);
        const b = yield* this.eval(e.b, scope);
        if (this.cur) this.cur.line = e.line;
        switch (op) {
          case '==': return yield* this.eq(a, b);
          case '~=': return !(yield* this.eq(a, b));
          case '<': return yield* this.lt(a, b, '<');
          case '<=': return yield* this.lt(a, b, '<=');
          case '>': return yield* this.lt(b, a, '<');
          case '>=': return yield* this.lt(b, a, '<=');
          default: return yield* this.arith(op, a, b);
        }
      }
      case 'ifexp':
        for (let i = 0; i < e.conds.length; i++) if (truthy(yield* this.eval(e.conds[i], scope))) return yield* this.eval(e.vals[i], scope);
        return yield* this.eval(e.els, scope);
      case 'interp': {
        let s = e.parts[0];
        for (let i = 0; i < e.exprs.length; i++) s += (yield* this.tostring(yield* this.eval(e.exprs[i], scope))) + e.parts[i + 1];
        return s;
      }
    }
  }

  *arith(op: string, a: any, b: any): Generator<YieldReq, any, any> {
    if (op === '..') {
      if ((typeof a === 'string' || typeof a === 'number') && (typeof b === 'string' || typeof b === 'number')) {
        return (typeof a === 'number' ? fmtNum(a) : a) + (typeof b === 'number' ? fmtNum(b) : b);
      }
      const mm = this.getMeta(a, '__concat') ?? this.getMeta(b, '__concat');
      if (mm !== undefined) return (yield* this.call(mm, [a, b]))[0];
      this.rt(`attempt to concatenate ${luaTypeof(a)} with ${luaTypeof(b)}`);
    }
    const x = typeof a === 'number' ? a : typeof a === 'string' ? toNumber(a) : undefined;
    const y = typeof b === 'number' ? b : typeof b === 'string' ? toNumber(b) : undefined;
    if (x !== undefined && y !== undefined) {
      switch (op) {
        case '+': return x + y;
        case '-': return x - y;
        case '*': return x * y;
        case '/': return x / y;
        case '%': { if (y === Infinity) return x >= 0 ? x : y; if (y === -Infinity) return x <= 0 ? x : y; const r = x - Math.floor(x / y) * y; return r; }
        case '^': return Math.pow(x, y);
        case '//': return Math.floor(x / y);
      }
    }
    const ev = ARITH_EVENT[op];
    const mm = this.getMeta(a, ev) ?? this.getMeta(b, ev);
    if (mm !== undefined) return (yield* this.call(mm, [a, b]))[0];
    if (isUserdata(a) && a.luaArith) { const r = a.luaArith(op, b, false); if (r !== undefined) return r; }
    if (isUserdata(b) && b.luaArith) { const r = b.luaArith(op, a, true); if (r !== undefined) return r; }
    this.rt(`attempt to perform arithmetic (${ARITH_NAME[op]}) on ${luaTypeof(a)}${luaTypeof(a) === luaTypeof(b) ? '' : ` and ${luaTypeof(b)}`}`);
  }

  *eq(a: any, b: any): Generator<YieldReq, boolean, any> {
    if (a === b) return true;
    if (isUserdata(a) && isUserdata(b) && a.luaEq) return a.luaEq(b);
    if (a instanceof LuaTable && b instanceof LuaTable) {
      const mm = this.getMeta(a, '__eq') ?? this.getMeta(b, '__eq');
      if (mm !== undefined) return truthy((yield* this.call(mm, [a, b]))[0]);
    }
    return false;
  }

  *lt(a: any, b: any, op: '<' | '<='): Generator<YieldReq, boolean, any> {
    if (typeof a === 'number' && typeof b === 'number') return op === '<' ? a < b : a <= b;
    if (typeof a === 'string' && typeof b === 'string') return op === '<' ? a < b : a <= b;
    const mm = this.getMeta(a, op === '<' ? '__lt' : '__le') ?? this.getMeta(b, op === '<' ? '__lt' : '__le');
    if (mm !== undefined) return truthy((yield* this.call(mm, [a, b]))[0]);
    if (isUserdata(a) && a.luaArith) { const r = a.luaArith(op, b, false); if (r !== undefined) return r; }
    this.rt(`attempt to compare ${luaTypeof(a)} ${op} ${luaTypeof(b)}`);
  }
}

function describeCallee(e: Expr): string {
  if (e.k === 'name') return ` (global '${e.name}')`;
  if (e.k === 'index' && e.key.k === 'str') return ` (field '${e.key.v}')`;
  return '';
}

let addrCounter = 0x1000;
const addrs = new WeakMap<object, string>();
function addr(o: object): string {
  let a = addrs.get(o);
  if (!a) { a = (addrCounter += 0x28).toString(16).padStart(8, '0'); addrs.set(o, a); }
  return a;
}

/** Iterator over a snapshot of a table's keys (pairs / generalized for). */
export function pairsIter(t: LuaTable): LuaFunction {
  const keys = t.keys();
  let i = 0;
  return new LuaFunction('pairs_iter', () => {
    while (i < keys.length) {
      const k = keys[i++];
      const v = t.get(k);
      if (v !== undefined) return [k, v];
    }
    return [undefined];
  });
}

/** A main-chunk function for a parsed script, with its own top-level scope. */
export function chunkFunction(body: FuncBody, env?: LuaTable): LuaFunction {
  const f = new LuaFunction(body.chunk, undefined, body, new Scope(null));
  f.env = env;
  return f;
}
