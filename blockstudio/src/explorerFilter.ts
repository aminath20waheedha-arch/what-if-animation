/**
 * Explorer search, following the desktop syntax (docs/STUDIO_REFERENCE.md §2):
 *   Fence                    name contains "fence" (case-insensitive)
 *   "Light Source"           quoted names with spaces
 *   Anchored = true          property compare: = == != < > <= >=
 *   Material == plas         partial, case-insensitive value match (Plastic, SmoothPlastic)
 *   is:Part  is:BasePart     class (BasePart also matches SpawnLocation)
 *   workspace.Model          ancestry path; * = exactly one level, ** = any depth (1+)
 *   a b / a and b            AND;  a or b  OR;  ( ... ) grouping
 *   tag:Name                 tags are not supported yet, so this matches nothing
 * Pure: no React.
 */
import { Instance, World, isService } from './model';

type Node =
  | { t: 'and' | 'or'; a: Node; b: Node }
  | { t: 'name'; v: string }
  | { t: 'is'; v: string }
  | { t: 'tag'; v: string }
  | { t: 'cmp'; key: string; op: string; v: string }
  | { t: 'path'; segs: string[] };

const unquote = (s: string) => (s.length >= 2 && s.startsWith('"') && s.endsWith('"') ? s.slice(1, -1) : s);

export function tokenize(q: string): string[] {
  // Glue "Prop = value" into one token, then split on spaces/parens, keeping quoted runs.
  const glued = q.replace(/\s*(==|!=|<=|>=|=|<|>)\s*/g, '$1');
  return glued.match(/[^\s()"]*"[^"]*"|\(|\)|[^\s()]+/g) ?? [];
}

function atom(tok: string): Node {
  const lower = tok.toLowerCase();
  if (lower.startsWith('is:')) return { t: 'is', v: unquote(tok.slice(3)) };
  if (lower.startsWith('tag:')) return { t: 'tag', v: unquote(tok.slice(4)) };
  const m = tok.match(/^([A-Za-z]+)(==|!=|<=|>=|=|<|>)(.*)$/);
  if (m) return { t: 'cmp', key: m[1], op: m[2] === '==' ? '=' : m[2], v: unquote(m[3]) };
  const plain = unquote(tok);
  if (!tok.startsWith('"') && plain.includes('.')) return { t: 'path', segs: plain.split('.').filter(Boolean) };
  return { t: 'name', v: plain };
}

export function parse(q: string): Node | null {
  const toks = tokenize(q.trim());
  let i = 0;
  const peek = () => toks[i];
  function primary(): Node | null {
    const tok = toks[i++];
    if (tok === undefined) return null;
    if (tok === '(') {
      const e = orExpr();
      if (peek() === ')') i++;
      return e;
    }
    if (tok === ')') return null;
    return atom(tok);
  }
  function andExpr(): Node | null {
    let left = primary();
    while (i < toks.length && peek() !== ')' && peek()?.toLowerCase() !== 'or') {
      if (peek()?.toLowerCase() === 'and') { i++; continue; }
      const right = primary();
      if (!right) break;
      left = left ? { t: 'and', a: left, b: right } : right;
    }
    return left;
  }
  function orExpr(): Node | null {
    let left = andExpr();
    while (peek()?.toLowerCase() === 'or') {
      i++;
      const right = andExpr();
      if (right) left = left ? { t: 'or', a: left, b: right } : right;
    }
    return left;
  }
  return orExpr();
}

/** Property values the search can see, by (lower-case) name. */
function propValue(w: World, inst: Instance, key: string): string | number | boolean | undefined {
  const p = inst.props;
  switch (key.toLowerCase()) {
    case 'name': return inst.name;
    case 'classname': return inst.className;
    case 'parent': return inst.parent ? w.byId[inst.parent]?.name : undefined;
    case 'anchored': return p?.anchored;
    case 'cancollide': return p?.canCollide;
    case 'locked': return p?.locked;
    case 'material': return p?.material;
    case 'shape': return p?.shape;
    case 'transparency': return p?.transparency;
    case 'color': return p?.color;
    default: return undefined;
  }
}

function compare(val: string | number | boolean | undefined, op: string, want: string): boolean {
  if (val === undefined) return false;
  if (typeof val === 'number') {
    const n = parseFloat(want);
    if (!Number.isFinite(n)) return false;
    switch (op) {
      case '=': return val === n; case '!=': return val !== n;
      case '<': return val < n; case '>': return val > n; case '<=': return val <= n; case '>=': return val >= n;
    }
    return false;
  }
  const a = String(val).toLowerCase().replace(/\s+/g, '');
  const b = want.toLowerCase().replace(/\s+/g, '');
  if (typeof val === 'boolean') return op === '!=' ? a !== b : op === '=' ? a === b : false;
  if (op === '=') return a.includes(b);
  if (op === '!=') return !a.includes(b);
  return false;
}

function classMatches(cls: string, want: string): boolean {
  const w = want.toLowerCase();
  if (w === 'instance') return true;
  if (w === cls.toLowerCase()) return true;
  if ((w === 'basepart' || w === 'pvinstance') && (cls === 'Part' || cls === 'SpawnLocation')) return true;
  if (w === 'pvinstance' && cls === 'Model') return true;
  if (w === 'part' && cls === 'SpawnLocation') return true; // SpawnLocation is a Part subclass
  return false;
}

/** Names from the service down to `inst`, lower-cased. */
function pathOf(w: World, inst: Instance): string[] {
  const out: string[] = [];
  let cur: Instance | undefined = inst;
  while (cur) { out.unshift(cur.name.toLowerCase()); cur = cur.parent ? w.byId[cur.parent] : undefined; }
  return out;
}

/** Does the end of `path` match `segs` (with * and **)? */
export function pathMatches(path: string[], segs: string[]): boolean {
  const s = segs.map((x) => x.toLowerCase());
  const go = (pi: number, si: number): boolean => {
    if (si < 0) return pi === path.length - 1 || pi < path.length - 1; // pattern consumed: matched a suffix
    if (pi < 0) return false;
    const seg = s[si];
    if (seg === '**') {
      // one or more levels
      for (let k = pi; k >= 0; k--) if (go(k - 1, si - 1)) return true;
      return false;
    }
    if (seg !== '*' && seg !== path[pi]) return false;
    return go(pi - 1, si - 1);
  };
  return go(path.length - 1, s.length - 1);
}

function evalNode(n: Node, w: World, inst: Instance): boolean {
  switch (n.t) {
    case 'and': return evalNode(n.a, w, inst) && evalNode(n.b, w, inst);
    case 'or': return evalNode(n.a, w, inst) || evalNode(n.b, w, inst);
    case 'name': return inst.name.toLowerCase().includes(n.v.toLowerCase());
    case 'is': return classMatches(inst.className, n.v);
    case 'tag': return false;
    case 'cmp': return compare(propValue(w, inst, n.key), n.op, n.v);
    case 'path': return pathMatches(pathOf(w, inst), n.segs);
  }
}

/** Ids matching the query, or null when the query is empty. Services never match. */
export function search(w: World, query: string): Set<string> | null {
  const node = parse(query);
  if (!node) return null;
  const out = new Set<string>();
  for (const id of w.order) {
    const inst = w.byId[id];
    if (isService(inst.className)) continue;
    if (evalNode(node, w, inst)) out.add(id);
  }
  return out;
}
