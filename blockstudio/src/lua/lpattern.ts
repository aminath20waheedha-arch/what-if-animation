/**
 * Lua 5.1 patterns (string.find/match/gmatch/gsub), ported from lstrlib.c.
 * Positions are 0-based internally. A capture is either a substring or a position (number).
 */
const L_ESC = '%';
const SPECIALS = '^$*+?.([%-';
const MAXCAPTURES = 32;
const CAP_UNFINISHED = -1;
const CAP_POSITION = -2;

export class PatternError extends Error {}

interface MS {
  src: string;
  pat: string;
  level: number;
  capture: { init: number; len: number }[];
  depth: number;
}

function classEnd(ms: MS, p: number): number {
  const pat = ms.pat;
  if (p >= pat.length) throw new PatternError('malformed pattern (ends with \'%\')');
  const c = pat[p++];
  if (c === L_ESC) {
    if (p >= pat.length) throw new PatternError("malformed pattern (ends with '%')");
    return p + 1;
  }
  if (c === '[') {
    if (pat[p] === '^') p++;
    do {
      if (p >= pat.length) throw new PatternError("malformed pattern (missing ']')");
      const cc = pat[p++];
      if (cc === L_ESC && p < pat.length) p++;
    } while (pat[p] !== ']');
    return p + 1;
  }
  return p;
}

function singleClass(c: string, cl: string): boolean {
  const code = c.charCodeAt(0);
  let res: boolean;
  switch (cl.toLowerCase()) {
    case 'a': res = /[A-Za-z]/.test(c); break;
    case 'c': res = code < 32 || code === 127; break;
    case 'd': res = code >= 48 && code <= 57; break;
    case 'g': res = code > 32 && code < 127; break;
    case 'l': res = code >= 97 && code <= 122; break;
    case 'p': res = /[!-\/:-@\[-`{-~]/.test(c); break;
    case 's': res = c === ' ' || (code >= 9 && code <= 13); break;
    case 'u': res = code >= 65 && code <= 90; break;
    case 'w': res = /[A-Za-z0-9]/.test(c); break;
    case 'x': res = /[0-9A-Fa-f]/.test(c); break;
    case 'z': res = code === 0; break;
    default: return cl === c;
  }
  return cl >= 'A' && cl <= 'Z' ? !res : res;
}

function matchBracketClass(ms: MS, c: string, p: number, ec: number): boolean {
  const pat = ms.pat;
  let sig = true;
  if (pat[p + 1] === '^') { sig = false; p++; }
  while (++p < ec) {
    if (pat[p] === L_ESC) {
      p++;
      if (singleClass(c, pat[p])) return sig;
    } else if (pat[p + 1] === '-' && p + 2 < ec) {
      p += 2;
      if (pat[p - 2] <= c && c <= pat[p]) return sig;
    } else if (pat[p] === c) return sig;
  }
  return !sig;
}

function singleMatch(ms: MS, s: number, p: number, ep: number): boolean {
  if (s >= ms.src.length) return false;
  const c = ms.src[s];
  const pc = ms.pat[p];
  switch (pc) {
    case '.': return true;
    case L_ESC: return singleClass(c, ms.pat[p + 1]);
    case '[': return matchBracketClass(ms, c, p, ep - 1);
    default: return pc === c;
  }
}

function matchBalance(ms: MS, s: number, p: number): number {
  if (p + 1 >= ms.pat.length) throw new PatternError("malformed pattern (missing arguments to '%b')");
  if (s >= ms.src.length || ms.src[s] !== ms.pat[p]) return -1;
  const b = ms.pat[p], e = ms.pat[p + 1];
  let cont = 1;
  while (++s < ms.src.length) {
    const c = ms.src[s];
    if (c === e) { if (--cont === 0) return s + 1; }
    else if (c === b) cont++;
  }
  return -1;
}

function maxExpand(ms: MS, s: number, p: number, ep: number): number {
  let i = 0;
  while (singleMatch(ms, s + i, p, ep)) i++;
  while (i >= 0) {
    const r = doMatch(ms, s + i, ep + 1);
    if (r !== -1) return r;
    i--;
  }
  return -1;
}

function minExpand(ms: MS, s: number, p: number, ep: number): number {
  for (;;) {
    const r = doMatch(ms, s, ep + 1);
    if (r !== -1) return r;
    if (singleMatch(ms, s, p, ep)) s++;
    else return -1;
  }
}

function startCapture(ms: MS, s: number, p: number, what: number): number {
  if (ms.level >= MAXCAPTURES) throw new PatternError('too many captures');
  ms.capture[ms.level] = { init: s, len: what };
  ms.level++;
  const r = doMatch(ms, s, p);
  if (r === -1) ms.level--;
  return r;
}

function endCapture(ms: MS, s: number, p: number): number {
  let l = -1;
  for (let lv = ms.level - 1; lv >= 0; lv--) if (ms.capture[lv].len === CAP_UNFINISHED) { l = lv; break; }
  if (l < 0) throw new PatternError('invalid pattern capture');
  ms.capture[l].len = s - ms.capture[l].init;
  const r = doMatch(ms, s, p);
  if (r === -1) ms.capture[l].len = CAP_UNFINISHED;
  return r;
}

function matchCapture(ms: MS, s: number, l: string): number {
  const idx = l.charCodeAt(0) - '1'.charCodeAt(0);
  if (idx < 0 || idx >= ms.level || ms.capture[idx].len === CAP_UNFINISHED) throw new PatternError(`invalid capture index %${idx + 1}`);
  const cap = ms.src.substr(ms.capture[idx].init, ms.capture[idx].len);
  if (ms.src.length - s >= cap.length && ms.src.substr(s, cap.length) === cap) return s + cap.length;
  return -1;
}

function doMatch(ms: MS, s: number, p: number): number {
  if (++ms.depth > 200) throw new PatternError('pattern too complex');
  try {
    const pat = ms.pat;
    for (;;) {
      if (p >= pat.length) return s;
      switch (pat[p]) {
        case '(':
          if (pat[p + 1] === ')') return startCapture(ms, s, p + 2, CAP_POSITION);
          return startCapture(ms, s, p + 1, CAP_UNFINISHED);
        case ')':
          return endCapture(ms, s, p + 1);
        case '$':
          if (p + 1 === pat.length) return s === ms.src.length ? s : -1;
          break;
        case L_ESC: {
          const nx = pat[p + 1];
          if (nx === 'b') { s = matchBalance(ms, s, p + 2); if (s !== -1) { p += 4; continue; } return -1; }
          if (nx === 'f') {
            p += 2;
            if (pat[p] !== '[') throw new PatternError("missing '[' after '%f' in pattern");
            const ep = classEnd(ms, p);
            const prev = s === 0 ? '\0' : ms.src[s - 1];
            const cur = s < ms.src.length ? ms.src[s] : '\0';
            if (!matchBracketClass(ms, prev, p, ep - 1) && matchBracketClass(ms, cur, p, ep - 1)) { p = ep; continue; }
            return -1;
          }
          if (nx >= '0' && nx <= '9') {
            s = matchCapture(ms, s, nx);
            if (s !== -1) { p += 2; continue; }
            return -1;
          }
          break;
        }
      }
      const ep = classEnd(ms, p);
      const m = singleMatch(ms, s, p, ep);
      const q = pat[ep];
      if (q === '?') {
        if (m) { const r = doMatch(ms, s + 1, ep + 1); if (r !== -1) return r; }
        p = ep + 1;
        continue;
      }
      if (q === '+') return m ? maxExpand(ms, s + 1, p, ep) : -1;
      if (q === '*') return maxExpand(ms, s, p, ep);
      if (q === '-') return minExpand(ms, s, p, ep);
      if (!m) return -1;
      s++;
      p = ep;
    }
  } finally {
    ms.depth--;
  }
}

function getCapture(ms: MS, i: number, s: number, e: number): string | number {
  if (i >= ms.level) {
    if (i === 0) return ms.src.slice(s, e);
    throw new PatternError('invalid capture index');
  }
  const c = ms.capture[i];
  if (c.len === CAP_UNFINISHED) throw new PatternError('unfinished capture');
  if (c.len === CAP_POSITION) return c.init + 1;
  return ms.src.substr(c.init, c.len);
}

export interface MatchResult { start: number; end: number; captures: (string | number)[]; explicit: boolean }

/** Find the first match at or after `init` (0-based). Captures exclude the whole match unless there are none. */
export function patternFind(src: string, pat: string, init: number): MatchResult | null {
  const anchor = pat[0] === '^';
  let p = anchor ? 1 : 0;
  let s = init;
  const ms: MS = { src, pat, level: 0, capture: [], depth: 0 };
  do {
    ms.level = 0;
    const e = doMatch(ms, s, p);
    if (e !== -1) {
      const n = ms.level === 0 ? 1 : ms.level;
      const caps: (string | number)[] = [];
      for (let i = 0; i < n; i++) caps.push(getCapture(ms, i, s, e));
      return { start: s, end: e, captures: caps, explicit: ms.level > 0 };
    }
    s++;
  } while (s <= src.length && !anchor);
  void p;
  return null;
}

export function hasSpecials(pat: string) {
  for (const c of pat) if (SPECIALS.includes(c)) return true;
  return false;
}
