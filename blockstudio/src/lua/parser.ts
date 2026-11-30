/**
 * Luau lexer + parser → AST. Covers Lua 5.1 syntax plus the Luau additions Roblox scripts use:
 * compound assignment (+= -= *= /= //= %= ^= ..=), `continue`, if-then-else expressions,
 * string interpolation (`hi {name}`), integer literals with _ / 0b, generalized `for k, v in t`,
 * and type annotations / `type` declarations / `::` casts (parsed and ignored).
 */

export class LuaSyntaxError extends Error {
  constructor(public chunk: string, public line: number, msg: string) { super(`${chunk}:${line}: ${msg}`); }
}

// ---------------- lexer ----------------

type TokType = 'name' | 'num' | 'str' | 'interp' | 'op' | 'eof';
interface Tok { t: TokType; v: any; line: number; pos: number }

const KEYWORDS = new Set(['and', 'break', 'do', 'else', 'elseif', 'end', 'false', 'for', 'function', 'if', 'in', 'local', 'nil', 'not', 'or', 'repeat', 'return', 'then', 'true', 'until', 'while']);
const SYMBOLS = ['...', '..=', '//=', '==', '~=', '<=', '>=', '//', '::', '..', '+=', '-=', '*=', '/=', '%=', '^=', '->',
  '+', '-', '*', '/', '%', '^', '#', '&', '~', '|', '<', '>', '=', '(', ')', '{', '}', '[', ']', ';', ':', ',', '.', '?'];

function lex(src: string, chunk: string): Tok[] {
  const out: Tok[] = [];
  let i = 0, line = 1;
  const n = src.length;
  const err = (m: string): never => { throw new LuaSyntaxError(chunk, line, m); };
  const longBracket = (): string | null => {
    // at '[': [[ or [=*[
    let j = i + 1, lvl = 0;
    while (src[j] === '=') { lvl++; j++; }
    if (src[j] !== '[') return null;
    j++;
    if (src[j] === '\r') j++;
    if (src[j] === '\n') { j++; line++; }
    const close = ']' + '='.repeat(lvl) + ']';
    const end = src.indexOf(close, j);
    if (end < 0) err('unfinished long string/comment');
    const body = src.slice(j, end);
    for (const c of body) if (c === '\n') line++;
    i = end + close.length;
    return body;
  };
  const readEscape = (): string => {
    // after backslash
    const c = src[i++];
    switch (c) {
      case 'n': return '\n'; case 't': return '\t'; case 'r': return '\r'; case 'a': return '\x07';
      case 'b': return '\b'; case 'f': return '\f'; case 'v': return '\v'; case '\\': return '\\';
      case '"': return '"'; case "'": return "'"; case '`': return '`'; case '{': return '{'; case '}': return '}';
      case '\n': line++; return '\n';
      case 'x': { const h = src.substr(i, 2); i += 2; return String.fromCharCode(parseInt(h, 16)); }
      case 'u': {
        if (src[i] !== '{') err('invalid unicode escape');
        const e = src.indexOf('}', i);
        const cp = parseInt(src.slice(i + 1, e), 16);
        i = e + 1;
        return String.fromCodePoint(cp);
      }
      case 'z': { while (i < n && /\s/.test(src[i])) { if (src[i] === '\n') line++; i++; } return ''; }
      default:
        if (c >= '0' && c <= '9') {
          let d = c;
          while (d.length < 3 && src[i] >= '0' && src[i] <= '9') d += src[i++];
          return String.fromCharCode(parseInt(d, 10));
        }
        return err(`invalid escape sequence '\\${c}'`);
    }
  };

  while (i < n) {
    const c = src[i];
    if (c === '\n') { line++; i++; continue; }
    if (c === ' ' || c === '\t' || c === '\r') { i++; continue; }
    if (c === '-' && src[i + 1] === '-') {
      i += 2;
      if (src[i] === '[') { const b = longBracket(); if (b !== null) continue; }
      while (i < n && src[i] !== '\n') i++;
      continue;
    }
    const start = i, sline = line;
    if (/[A-Za-z_]/.test(c)) {
      while (i < n && /[A-Za-z0-9_]/.test(src[i])) i++;
      const w = src.slice(start, i);
      out.push({ t: KEYWORDS.has(w) ? 'op' : 'name', v: w, line: sline, pos: start });
      continue;
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] ?? ''))) {
      let v: number;
      if (c === '0' && (src[i + 1] === 'x' || src[i + 1] === 'X')) {
        i += 2; const s = i;
        while (i < n && /[0-9a-fA-F_]/.test(src[i])) i++;
        v = parseInt(src.slice(s, i).replace(/_/g, ''), 16);
      } else if (c === '0' && (src[i + 1] === 'b' || src[i + 1] === 'B')) {
        i += 2; const s = i;
        while (i < n && /[01_]/.test(src[i])) i++;
        v = parseInt(src.slice(s, i).replace(/_/g, ''), 2);
      } else {
        while (i < n && /[0-9_.]/.test(src[i])) i++;
        if (src[i] === 'e' || src[i] === 'E') { i++; if (src[i] === '+' || src[i] === '-') i++; while (i < n && /[0-9]/.test(src[i])) i++; }
        const txt = src.slice(start, i).replace(/_/g, '');
        v = Number(txt);
        if (Number.isNaN(v)) err(`malformed number near '${txt}'`);
      }
      out.push({ t: 'num', v, line: sline, pos: start });
      continue;
    }
    if (c === '"' || c === "'") {
      i++;
      let s = '';
      for (;;) {
        if (i >= n || src[i] === '\n') err('unfinished string');
        const ch = src[i++];
        if (ch === c) break;
        if (ch === '\\') s += readEscape(); else s += ch;
      }
      out.push({ t: 'str', v: s, line: sline, pos: start });
      continue;
    }
    if (c === '`') {
      i++;
      const parts: string[] = [];
      const exprs: { src: string; line: number }[] = [];
      let s = '';
      for (;;) {
        if (i >= n) err('unfinished interpolated string');
        const ch = src[i++];
        if (ch === '`') break;
        if (ch === '\\') { s += readEscape(); continue; }
        if (ch === '\n') line++;
        if (ch === '{') {
          parts.push(s); s = '';
          let depth = 1; const es = i; const eline = line;
          while (i < n && depth) {
            if (src[i] === '{') depth++;
            else if (src[i] === '}') depth--;
            else if (src[i] === '\n') line++;
            if (depth) i++;
          }
          exprs.push({ src: src.slice(es, i), line: eline });
          i++;
          continue;
        }
        s += ch;
      }
      parts.push(s);
      out.push({ t: 'interp', v: { parts, exprs }, line: sline, pos: start });
      continue;
    }
    if (c === '[') {
      const b = longBracket();
      if (b !== null) { out.push({ t: 'str', v: b, line: sline, pos: start }); continue; }
    }
    const sym = SYMBOLS.find((s) => src.startsWith(s, i));
    if (!sym) err(`unexpected symbol near '${c}'`);
    i += sym!.length;
    out.push({ t: 'op', v: sym, line: sline, pos: start });
  }
  out.push({ t: 'eof', v: '<eof>', line, pos: n });
  return out;
}

// ---------------- AST ----------------

export type Expr =
  | { k: 'nil' } | { k: 'true' } | { k: 'false' } | { k: 'vararg'; line: number }
  | { k: 'num'; v: number } | { k: 'str'; v: string }
  | { k: 'name'; name: string; line: number }
  | { k: 'index'; obj: Expr; key: Expr; line: number }
  | { k: 'call'; fn: Expr; args: Expr[]; line: number }
  | { k: 'method'; obj: Expr; name: string; args: Expr[]; line: number }
  | { k: 'func'; f: FuncBody }
  | { k: 'bin'; op: string; a: Expr; b: Expr; line: number }
  | { k: 'un'; op: string; a: Expr; line: number }
  | { k: 'table'; items: TableItem[]; line: number }
  | { k: 'paren'; e: Expr }
  | { k: 'ifexp'; conds: Expr[]; vals: Expr[]; els: Expr }
  | { k: 'interp'; parts: string[]; exprs: Expr[]; line: number };

export type TableItem = { type: 'pos'; value: Expr } | { type: 'keyed'; key: Expr; value: Expr };

export interface FuncBody { params: string[]; vararg: boolean; body: Stmt[]; name: string; line: number; chunk: string }

export type Stmt =
  | { k: 'local'; names: string[]; exprs: Expr[]; line: number }
  | { k: 'localfunc'; name: string; f: FuncBody; line: number }
  | { k: 'assign'; targets: Expr[]; exprs: Expr[]; line: number }
  | { k: 'compound'; target: Expr; op: string; e: Expr; line: number }
  | { k: 'call'; e: Expr; line: number }
  | { k: 'do'; body: Stmt[]; line: number }
  | { k: 'while'; cond: Expr; body: Stmt[]; line: number }
  | { k: 'repeat'; body: Stmt[]; cond: Expr; line: number }
  | { k: 'if'; conds: Expr[]; bodies: Stmt[][]; els: Stmt[] | null; line: number }
  | { k: 'fornum'; v: string; start: Expr; stop: Expr; step: Expr | null; body: Stmt[]; line: number }
  | { k: 'forin'; names: string[]; exprs: Expr[]; body: Stmt[]; line: number }
  | { k: 'return'; exprs: Expr[]; line: number }
  | { k: 'break'; line: number }
  | { k: 'continue'; line: number };

// ---------------- parser ----------------

const BINPRI: Record<string, [number, number]> = {
  or: [1, 1], and: [2, 2],
  '<': [3, 3], '>': [3, 3], '<=': [3, 3], '>=': [3, 3], '~=': [3, 3], '==': [3, 3],
  '..': [9, 8], // right associative
  '+': [10, 10], '-': [10, 10],
  '*': [11, 11], '/': [11, 11], '//': [11, 11], '%': [11, 11],
  '^': [14, 13], // right associative
};
const UNARY_PRI = 12;
const COMPOUND = new Set(['+=', '-=', '*=', '/=', '//=', '%=', '^=', '..=']);

class Parser {
  private p = 0;
  constructor(private toks: Tok[], private chunk: string) {}

  private get tok() { return this.toks[this.p]; }
  private peek(o = 1) { return this.toks[this.p + o]; }
  private is(v: string) { const t = this.tok; return (t.t === 'op' || t.t === 'name') && t.v === v; }
  private isOp(v: string) { return this.tok.t === 'op' && this.tok.v === v; }
  private next() { return this.toks[this.p++]; }
  private err(msg: string, t = this.tok): never { throw new LuaSyntaxError(this.chunk, t.line, msg); }
  private near(t = this.tok) { return t.t === 'eof' ? '<eof>' : t.t === 'str' ? `'${t.v}'` : `'${t.v}'`; }
  private accept(v: string) { if (this.isOp(v)) { this.p++; return true; } return false; }
  private expect(v: string, what?: string) {
    if (!this.isOp(v)) this.err(what ?? `Expected '${v}', got ${this.near()}`);
    return this.next();
  }
  private expectMatch(v: string, open: string, line: number) {
    if (!this.isOp(v)) this.err(`Expected '${v}' (to close '${open}' at line ${line}), got ${this.near()}`);
    this.p++;
  }
  private name(): string {
    const t = this.tok;
    if (t.t !== 'name') this.err(`Expected identifier, got ${this.near()}`);
    this.p++;
    return t.v;
  }

  // ---- types (skipped) ----
  private skipTypeArgs() {
    // after '<'
    let depth = 1;
    while (depth && this.tok.t !== 'eof') {
      if (this.isOp('<')) depth++;
      else if (this.isOp('>')) depth--;
      else if (this.isOp('->')) { /* fine */ }
      this.p++;
    }
  }
  private skipBalanced(open: string, close: string) {
    let depth = 0;
    do {
      if (this.isOp(open)) depth++;
      else if (this.isOp(close)) depth--;
      if (this.tok.t === 'eof') this.err('unfinished type');
      this.p++;
    } while (depth > 0);
  }
  private skipType() {
    this.skipTypeAtom();
    for (;;) {
      if (this.accept('?')) continue;
      if (this.isOp('|') || this.isOp('&')) { this.p++; this.skipTypeAtom(); continue; }
      break;
    }
  }
  private skipTypeAtom() {
    if (this.isOp('?')) { this.p++; return; }
    if (this.isOp('|') || this.isOp('&')) this.p++; // leading separator
    if (this.isOp('(')) {
      this.skipBalanced('(', ')');
      if (this.accept('->')) this.skipType();
      return;
    }
    if (this.isOp('<')) { this.p++; this.skipTypeArgs(); this.skipTypeAtom(); return; } // generic function type
    if (this.isOp('{')) { this.skipBalanced('{', '}'); return; }
    if (this.tok.t === 'str' || this.isOp('nil') || this.isOp('true') || this.isOp('false')) { this.p++; return; }
    if (this.isOp('...')) { this.p++; this.skipType(); return; }
    if (this.tok.t === 'name') {
      const w = this.next().v;
      if (w === 'typeof' && this.isOp('(')) { this.skipBalanced('(', ')'); return; }
      while (this.accept('.')) this.name();
      if (this.isOp('<')) { this.p++; this.skipTypeArgs(); }
      if (this.isOp('...')) this.p++;
      return;
    }
    this.err(`Expected type, got ${this.near()}`);
  }

  // ---- blocks ----
  block(): Stmt[] {
    const out: Stmt[] = [];
    for (;;) {
      const t = this.tok;
      if (t.t === 'eof' || (t.t === 'op' && ['end', 'else', 'elseif', 'until'].includes(t.v))) break;
      if (this.isOp('return')) {
        const line = this.next().line;
        const exprs = this.blockEnds() || this.isOp(';') ? [] : this.exprList();
        this.accept(';');
        out.push({ k: 'return', exprs, line });
        if (!this.blockEnds()) this.err(`Expected <eof>, got ${this.near()}`);
        break;
      }
      const s = this.statement();
      if (s) out.push(s);
    }
    return out;
  }
  private blockEnds() {
    const t = this.tok;
    return t.t === 'eof' || (t.t === 'op' && ['end', 'else', 'elseif', 'until'].includes(t.v));
  }

  private statement(): Stmt | null {
    const t = this.tok;
    const line = t.line;
    if (this.accept(';')) return null;
    if (t.t === 'op') {
      switch (t.v) {
        case 'if': return this.ifStat();
        case 'while': {
          this.p++;
          const cond = this.expr();
          this.expect('do');
          const body = this.block();
          this.expectMatch('end', 'while', line);
          return { k: 'while', cond, body, line };
        }
        case 'do': { this.p++; const body = this.block(); this.expectMatch('end', 'do', line); return { k: 'do', body, line }; }
        case 'for': return this.forStat();
        case 'repeat': {
          this.p++;
          const body = this.block();
          this.expectMatch('until', 'repeat', line);
          return { k: 'repeat', body, cond: this.expr(), line };
        }
        case 'function': {
          this.p++;
          let target: Expr = { k: 'name', name: this.name(), line };
          let fname = (target as any).name as string;
          let method = false;
          while (this.isOp('.') || this.isOp(':')) {
            const colon = this.next().v === ':';
            const key = this.name();
            fname += (colon ? ':' : '.') + key;
            target = { k: 'index', obj: target, key: { k: 'str', v: key }, line };
            if (colon) { method = true; break; }
          }
          const f = this.funcBody(fname, line, method);
          return { k: 'assign', targets: [target], exprs: [{ k: 'func', f }], line };
        }
        case 'local': {
          this.p++;
          if (this.accept('function')) {
            const name = this.name();
            return { k: 'localfunc', name, f: this.funcBody(name, line, false), line };
          }
          const names = [this.name()];
          this.localAttr();
          while (this.accept(',')) { names.push(this.name()); this.localAttr(); }
          const exprs = this.accept('=') ? this.exprList() : [];
          return { k: 'local', names, exprs, line };
        }
        case 'return': return null; // handled in block()
        case 'break': this.p++; return { k: 'break', line };
      }
    }
    if (t.t === 'name') {
      // contextual keywords
      if (t.v === 'continue') {
        const nx = this.peek();
        if (!(nx.t === 'op' && ['(', '.', ':', '[', '=', ',', '{'].includes(nx.v)) && nx.t !== 'str' && !(nx.t === 'op' && COMPOUND.has(nx.v))) {
          this.p++;
          return { k: 'continue', line };
        }
      }
      if ((t.v === 'type' && this.peek().t === 'name') || (t.v === 'export' && this.peek().t === 'name' && this.peek().v === 'type')) {
        if (t.v === 'export') this.p++;
        this.p++; // 'type'
        this.name();
        if (this.isOp('<')) { this.p++; this.skipTypeArgs(); }
        this.expect('=');
        this.skipType();
        return null;
      }
    }
    // expression statement: call or assignment
    const e = this.suffixedExpr();
    if (this.isOp('=') || this.isOp(',')) {
      const targets = [e];
      while (this.accept(',')) targets.push(this.suffixedExpr());
      this.expect('=');
      for (const tg of targets) if (tg.k !== 'name' && tg.k !== 'index') this.err('Assigned expression must be a variable or a field');
      return { k: 'assign', targets, exprs: this.exprList(), line };
    }
    if (this.tok.t === 'op' && COMPOUND.has(this.tok.v)) {
      const op = this.next().v.slice(0, -1);
      if (e.k !== 'name' && e.k !== 'index') this.err('Assigned expression must be a variable or a field');
      return { k: 'compound', target: e, op, e: this.expr(), line };
    }
    if (e.k !== 'call' && e.k !== 'method') this.err(`Incomplete statement: expected assignment or a function call`);
    return { k: 'call', e, line };
  }

  private localAttr() {
    if (this.accept(':')) this.skipType();
    if (this.isOp('<') && this.peek().t === 'name') { this.p++; this.name(); this.expect('>'); } // <const>/<close>
  }

  private ifStat(): Stmt {
    const line = this.next().line;
    const conds: Expr[] = [], bodies: Stmt[][] = [];
    conds.push(this.expr());
    this.expect('then');
    bodies.push(this.block());
    let els: Stmt[] | null = null;
    for (;;) {
      if (this.accept('elseif')) { conds.push(this.expr()); this.expect('then'); bodies.push(this.block()); continue; }
      if (this.accept('else')) { els = this.block(); }
      break;
    }
    this.expectMatch('end', 'if', line);
    return { k: 'if', conds, bodies, els, line };
  }

  private forStat(): Stmt {
    const line = this.next().line;
    const n1 = this.name();
    if (this.accept(':')) this.skipType();
    if (this.accept('=')) {
      const start = this.expr();
      this.expect(',');
      const stop = this.expr();
      const step = this.accept(',') ? this.expr() : null;
      this.expect('do');
      const body = this.block();
      this.expectMatch('end', 'for', line);
      return { k: 'fornum', v: n1, start, stop, step, body, line };
    }
    const names = [n1];
    while (this.accept(',')) { names.push(this.name()); if (this.accept(':')) this.skipType(); }
    this.expect('in');
    const exprs = this.exprList();
    this.expect('do');
    const body = this.block();
    this.expectMatch('end', 'for', line);
    return { k: 'forin', names, exprs, body, line };
  }

  private funcBody(name: string, line: number, method: boolean): FuncBody {
    if (this.isOp('<')) { this.p++; this.skipTypeArgs(); }
    this.expect('(');
    const params: string[] = method ? ['self'] : [];
    let vararg = false;
    if (!this.isOp(')')) {
      do {
        if (this.accept('...')) { vararg = true; if (this.accept(':')) this.skipType(); break; }
        params.push(this.name());
        if (this.accept(':')) this.skipType();
      } while (this.accept(','));
    }
    this.expect(')');
    if (this.accept(':')) this.skipType();
    const body = this.block();
    this.expectMatch('end', 'function', line);
    return { params, vararg, body, name, line, chunk: this.chunk };
  }

  exprList(): Expr[] {
    const out = [this.expr()];
    while (this.accept(',')) out.push(this.expr());
    return out;
  }

  expr(limit = 0): Expr {
    let left: Expr;
    const t = this.tok;
    if (t.t === 'op' && (t.v === 'not' || t.v === '-' || t.v === '#')) {
      this.p++;
      left = { k: 'un', op: t.v, a: this.expr(UNARY_PRI), line: t.line };
    } else left = this.simpleExpr();
    for (;;) {
      const o = this.tok;
      if (o.t !== 'op') break;
      const pri = BINPRI[o.v];
      if (!pri || pri[0] <= limit) break;
      this.p++;
      const right = this.expr(pri[1]);
      left = { k: 'bin', op: o.v, a: left, b: right, line: o.line };
    }
    return left;
  }

  private simpleExpr(): Expr {
    const t = this.tok;
    let e: Expr;
    switch (t.t) {
      case 'num': this.p++; e = { k: 'num', v: t.v }; break;
      case 'str': this.p++; e = { k: 'str', v: t.v }; break;
      case 'interp': {
        this.p++;
        const exprs = (t.v.exprs as { src: string; line: number }[]).map((x) => {
          const sub = new Parser(lex(x.src, this.chunk).map((tk) => ({ ...tk, line: tk.line + x.line - 1 })), this.chunk);
          const ex = sub.expr();
          if (sub.tok.t !== 'eof') sub.err('Expected } in interpolated string');
          return ex;
        });
        e = { k: 'interp', parts: t.v.parts, exprs, line: t.line };
        break;
      }
      case 'op':
        switch (t.v) {
          case 'nil': this.p++; e = { k: 'nil' }; break;
          case 'true': this.p++; e = { k: 'true' }; break;
          case 'false': this.p++; e = { k: 'false' }; break;
          case '...': this.p++; e = { k: 'vararg', line: t.line }; break;
          case '{': e = this.table(); break;
          case 'function': this.p++; e = { k: 'func', f: this.funcBody('anonymous', t.line, false) }; break;
          case 'if': {
            this.p++;
            const conds = [this.expr()]; this.expect('then');
            const vals = [this.expr()];
            while (this.accept('elseif')) { conds.push(this.expr()); this.expect('then'); vals.push(this.expr()); }
            this.expect('else', `Expected 'else' in if-then-else expression, got ${this.near()}`);
            e = { k: 'ifexp', conds, vals, els: this.expr() };
            break;
          }
          default: return this.suffixedExpr();
        }
        break;
      default: return this.suffixedExpr();
    }
    if (this.accept('::')) this.skipType();
    return e;
  }

  private primaryExpr(): Expr {
    const t = this.tok;
    if (t.t === 'name') { this.p++; return { k: 'name', name: t.v, line: t.line }; }
    if (this.accept('(')) {
      const e = this.expr();
      this.expectMatch(')', '(', t.line);
      return { k: 'paren', e };
    }
    return this.err(`Expected identifier when parsing expression, got ${this.near()}`);
  }

  suffixedExpr(): Expr {
    let e = this.primaryExpr();
    for (;;) {
      const t = this.tok;
      if (t.t === 'op') {
        if (t.v === '.') { this.p++; e = { k: 'index', obj: e, key: { k: 'str', v: this.name() }, line: t.line }; continue; }
        if (t.v === '[') { this.p++; const key = this.expr(); this.expectMatch(']', '[', t.line); e = { k: 'index', obj: e, key, line: t.line }; continue; }
        if (t.v === ':') {
          this.p++;
          const name = this.name();
          e = { k: 'method', obj: e, name, args: this.callArgs(), line: t.line };
          continue;
        }
        if (t.v === '(' || t.v === '{') { e = { k: 'call', fn: e, args: this.callArgs(), line: t.line }; continue; }
        if (t.v === '::') { this.p++; this.skipType(); continue; }
      }
      if (t.t === 'str' || t.t === 'interp') { e = { k: 'call', fn: e, args: this.callArgs(), line: t.line }; continue; }
      return e;
    }
  }

  private callArgs(): Expr[] {
    const t = this.tok;
    if (t.t === 'str') { this.p++; return [{ k: 'str', v: t.v }]; }
    if (t.t === 'interp') return [this.simpleExpr()];
    if (this.isOp('{')) return [this.table()];
    this.expect('(', `Expected '(' when parsing function call, got ${this.near()}`);
    if (this.accept(')')) return [];
    const args = this.exprList();
    this.expectMatch(')', '(', t.line);
    return args;
  }

  private table(): Expr {
    const line = this.expect('{').line;
    const items: TableItem[] = [];
    while (!this.isOp('}')) {
      if (this.isOp('[')) {
        this.p++;
        const key = this.expr();
        this.expect(']');
        this.expect('=');
        items.push({ type: 'keyed', key, value: this.expr() });
      } else if (this.tok.t === 'name' && this.peek().t === 'op' && this.peek().v === '=') {
        const key = this.name();
        this.p++;
        items.push({ type: 'keyed', key: { k: 'str', v: key }, value: this.expr() });
      } else {
        items.push({ type: 'pos', value: this.expr() });
      }
      if (!this.accept(',') && !this.accept(';')) break;
    }
    this.expectMatch('}', '{', line);
    return { k: 'table', items, line };
  }

  atEnd() { return this.tok.t === 'eof'; }
  tokNow() { return this.tok; }
}

/** Parse a chunk. Throws LuaSyntaxError with "chunk:line: message". */
export function parse(src: string, chunk = 'chunk'): FuncBody {
  const p = new Parser(lex(src, chunk), chunk);
  const body = p.block();
  if (!p.atEnd()) throw new LuaSyntaxError(chunk, p.tokNow().line, `Expected <eof>, got '${p.tokNow().v}'`);
  return { params: [], vararg: true, body, name: 'main chunk', line: 0, chunk };
}
