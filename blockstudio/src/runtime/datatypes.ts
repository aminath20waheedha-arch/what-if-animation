/**
 * Roblox data types for scripts: Vector3, Vector2, Color3, CFrame, BrickColor, Enum, TweenInfo,
 * Random, RaycastParams. Each is immutable userdata with Roblox's members and operators.
 */
import { Interp, LuaFunction, LuaTable, LuaUserdata, fmtNum, isUserdata, luaTypeof, toNumber } from '../lua/interp';
import { fn, makeRng, tableFrom } from '../lua/stdlib';
import { MATERIALS, SHAPES, Vec3, rotationMatrix } from '../model';
import { matrixToOrientation } from '../gizmo';

const D2R = Math.PI / 180;

/** Methods shared by all values of a type: looked up by name, called with self as the first arg. */
function methods<T>(type: string, table: Record<string, (self: T, a: any[], I: Interp) => any>) {
  const out = new Map<string, LuaFunction>();
  for (const k of Object.keys(table)) {
    out.set(k, fn(k, (a, I) => {
      const self = a[0];
      if (!isUserdata(self) || self.luaType !== type) I.rt(`Expected ':' not '.' calling member function ${k}`);
      const r = table[k](self as T, a.slice(1), I);
      return Array.isArray(r) ? r : [r];
    }));
  }
  return out;
}

export function num(I: Interp, v: any, what: string, d?: number): number {
  if ((v === undefined || v === null) && d !== undefined) return d;
  const n = toNumber(v);
  if (n === undefined) I.rt(`invalid argument (${what}: number expected, got ${luaTypeof(v)})`);
  return n!;
}
const notMember = (I: Interp, key: any, type: string): never => I.rt(`${String(key)} is not a valid member of ${type}`);

// ---------------- Vector3 ----------------

export class Vector3 implements LuaUserdata {
  luaType = 'Vector3';
  constructor(public x: number, public y: number, public z: number) {}
  static from(v: Vec3) { return new Vector3(v[0], v[1], v[2]); }
  arr(): Vec3 { return [this.x, this.y, this.z]; }
  get mag() { return Math.hypot(this.x, this.y, this.z); }
  add(o: Vector3) { return new Vector3(this.x + o.x, this.y + o.y, this.z + o.z); }
  sub(o: Vector3) { return new Vector3(this.x - o.x, this.y - o.y, this.z - o.z); }
  scale(k: number) { return new Vector3(this.x * k, this.y * k, this.z * k); }
  dot(o: Vector3) { return this.x * o.x + this.y * o.y + this.z * o.z; }
  cross(o: Vector3) { return new Vector3(this.y * o.z - this.z * o.y, this.z * o.x - this.x * o.z, this.x * o.y - this.y * o.x); }
  unit() { const m = this.mag; return m ? this.scale(1 / m) : new Vector3(NaN, NaN, NaN); }
  lerp(o: Vector3, t: number) { return new Vector3(this.x + (o.x - this.x) * t, this.y + (o.y - this.y) * t, this.z + (o.z - this.z) * t); }
  static M = methods<Vector3>('Vector3', {
    Dot: (s, a) => s.dot(a[0]),
    Cross: (s, a) => s.cross(a[0]),
    Lerp: (s, a, I) => s.lerp(a[0], num(I, a[1], 'alpha')),
    Abs: (s) => new Vector3(Math.abs(s.x), Math.abs(s.y), Math.abs(s.z)),
    Floor: (s) => new Vector3(Math.floor(s.x), Math.floor(s.y), Math.floor(s.z)),
    Ceil: (s) => new Vector3(Math.ceil(s.x), Math.ceil(s.y), Math.ceil(s.z)),
    Sign: (s) => new Vector3(Math.sign(s.x), Math.sign(s.y), Math.sign(s.z)),
    Min: (s, a) => new Vector3(Math.min(s.x, a[0].x), Math.min(s.y, a[0].y), Math.min(s.z, a[0].z)),
    Max: (s, a) => new Vector3(Math.max(s.x, a[0].x), Math.max(s.y, a[0].y), Math.max(s.z, a[0].z)),
    FuzzyEq: (s, a) => s.sub(a[0]).mag <= (a[1] ?? 1e-5),
    Angle: (s, a) => Math.acos(Math.max(-1, Math.min(1, s.unit().dot(a[0].unit())))),
  });
  luaIndex(k: any, I: Interp) {
    switch (k) {
      case 'X': case 'x': return this.x;
      case 'Y': case 'y': return this.y;
      case 'Z': case 'z': return this.z;
      case 'Magnitude': case 'magnitude': return this.mag;
      case 'Unit': case 'unit': return this.unit();
    }
    return Vector3.M.get(k) ?? notMember(I, k, 'Vector3');
  }
  luaArith(op: string, o: any, swapped: boolean): any {
    const isV = o instanceof Vector3;
    const n = typeof o === 'number' ? o : undefined;
    switch (op) {
      case 'unm': return this.scale(-1);
      case '+': return isV ? this.add(o) : undefined;
      case '-': return isV ? (swapped ? o.sub(this) : this.sub(o)) : undefined;
      case '*': return isV ? new Vector3(this.x * o.x, this.y * o.y, this.z * o.z) : n !== undefined ? this.scale(n) : undefined;
      case '/':
        if (isV) return swapped ? new Vector3(o.x / this.x, o.y / this.y, o.z / this.z) : new Vector3(this.x / o.x, this.y / o.y, this.z / o.z);
        if (n !== undefined) return swapped ? new Vector3(n / this.x, n / this.y, n / this.z) : this.scale(1 / n);
        return undefined;
      case '//':
        if (n !== undefined && !swapped) return new Vector3(Math.floor(this.x / n), Math.floor(this.y / n), Math.floor(this.z / n));
        return undefined;
    }
    return undefined;
  }
  luaEq(o: any) { return o instanceof Vector3 && o.x === this.x && o.y === this.y && o.z === this.z; }
  luaToString() { return `${fmtNum(this.x)}, ${fmtNum(this.y)}, ${fmtNum(this.z)}`; }
}

export class Vector2 implements LuaUserdata {
  luaType = 'Vector2';
  constructor(public x: number, public y: number) {}
  get mag() { return Math.hypot(this.x, this.y); }
  static M = methods<Vector2>('Vector2', {
    Dot: (s, a) => s.x * a[0].x + s.y * a[0].y,
    Lerp: (s, a, I) => { const t = num(I, a[1], 'alpha'); return new Vector2(s.x + (a[0].x - s.x) * t, s.y + (a[0].y - s.y) * t); },
    Cross: (s, a) => s.x * a[0].y - s.y * a[0].x,
  });
  luaIndex(k: any, I: Interp) {
    switch (k) {
      case 'X': case 'x': return this.x;
      case 'Y': case 'y': return this.y;
      case 'Magnitude': return this.mag;
      case 'Unit': { const m = this.mag || 1; return new Vector2(this.x / m, this.y / m); }
    }
    return Vector2.M.get(k) ?? notMember(I, k, 'Vector2');
  }
  luaArith(op: string, o: any, swapped: boolean): any {
    const isV = o instanceof Vector2;
    switch (op) {
      case 'unm': return new Vector2(-this.x, -this.y);
      case '+': return isV ? new Vector2(this.x + o.x, this.y + o.y) : undefined;
      case '-': return isV ? (swapped ? new Vector2(o.x - this.x, o.y - this.y) : new Vector2(this.x - o.x, this.y - o.y)) : undefined;
      case '*': return isV ? new Vector2(this.x * o.x, this.y * o.y) : typeof o === 'number' ? new Vector2(this.x * o, this.y * o) : undefined;
      case '/': return typeof o === 'number' && !swapped ? new Vector2(this.x / o, this.y / o) : isV ? new Vector2(this.x / o.x, this.y / o.y) : undefined;
    }
    return undefined;
  }
  luaEq(o: any) { return o instanceof Vector2 && o.x === this.x && o.y === this.y; }
  luaToString() { return `${fmtNum(this.x)}, ${fmtNum(this.y)}`; }
}

// ---------------- Color3 ----------------

export class Color3 implements LuaUserdata {
  luaType = 'Color3';
  constructor(public r: number, public g: number, public b: number) {}
  static fromHex(h: string) {
    const m = /^#?([0-9a-f]{6})$/i.exec(h.trim());
    const n = m ? parseInt(m[1], 16) : 0;
    return new Color3(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
  }
  hex() {
    const c = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0');
    return `#${c(this.r)}${c(this.g)}${c(this.b)}`;
  }
  static fromHSV(h: number, s: number, v: number) {
    const i = Math.floor(h * 6), f = h * 6 - i, p = v * (1 - s), q = v * (1 - f * s), t = v * (1 - (1 - f) * s);
    const [r, g, b] = [[v, t, p], [q, v, p], [p, v, t], [p, q, v], [t, p, v], [v, p, q]][((i % 6) + 6) % 6];
    return new Color3(r, g, b);
  }
  toHSV(): [number, number, number] {
    const { r, g, b } = this;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    let h = 0;
    if (d) h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [h / 6, max ? d / max : 0, max];
  }
  lerp(o: Color3, t: number) { return new Color3(this.r + (o.r - this.r) * t, this.g + (o.g - this.g) * t, this.b + (o.b - this.b) * t); }
  static M = methods<Color3>('Color3', {
    Lerp: (s, a, I) => s.lerp(a[0], num(I, a[1], 'alpha')),
    ToHSV: (s) => s.toHSV(),
    ToHex: (s) => s.hex().slice(1),
  });
  luaIndex(k: any, I: Interp) {
    switch (k) { case 'R': case 'r': return this.r; case 'G': case 'g': return this.g; case 'B': case 'b': return this.b; }
    return Color3.M.get(k) ?? notMember(I, k, 'Color3');
  }
  luaEq(o: any) { return o instanceof Color3 && o.r === this.r && o.g === this.g && o.b === this.b; }
  luaToString() { return `${fmtNum(this.r)}, ${fmtNum(this.g)}, ${fmtNum(this.b)}`; }
}

// ---------------- CFrame ----------------

/** Row-major 3x3 multiply. */
export function mat3mul(a: number[], b: number[]): number[] {
  const o = new Array(9).fill(0);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
  return o;
}
const transpose = (m: number[]) => [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
const rotX = (a: number) => { const c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, c, -s, 0, s, c]; };
const rotY = (a: number) => { const c = Math.cos(a), s = Math.sin(a); return [c, 0, s, 0, 1, 0, -s, 0, c]; };
const rotZ = (a: number) => { const c = Math.cos(a), s = Math.sin(a); return [c, -s, 0, s, c, 0, 0, 0, 1]; };
const IDENT = [1, 0, 0, 0, 1, 0, 0, 0, 1];

function quatFromMat(m: number[]): [number, number, number, number] {
  const tr = m[0] + m[4] + m[8];
  if (tr > 0) { const s = Math.sqrt(tr + 1) * 2; return [(m[7] - m[5]) / s, (m[2] - m[6]) / s, (m[3] - m[1]) / s, 0.25 * s]; }
  if (m[0] > m[4] && m[0] > m[8]) { const s = Math.sqrt(1 + m[0] - m[4] - m[8]) * 2; return [0.25 * s, (m[1] + m[3]) / s, (m[2] + m[6]) / s, (m[7] - m[5]) / s]; }
  if (m[4] > m[8]) { const s = Math.sqrt(1 + m[4] - m[0] - m[8]) * 2; return [(m[1] + m[3]) / s, 0.25 * s, (m[5] + m[7]) / s, (m[2] - m[6]) / s]; }
  const s = Math.sqrt(1 + m[8] - m[0] - m[4]) * 2; return [(m[2] + m[6]) / s, (m[5] + m[7]) / s, 0.25 * s, (m[3] - m[1]) / s];
}
function matFromQuat([x, y, z, w]: number[]): number[] {
  return [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w), 2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w), 2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)];
}
function slerp(a: number[], b: number[], t: number): number[] {
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  const bb = d < 0 ? b.map((v) => -v) : b;
  d = Math.abs(d);
  if (d > 0.9995) { const r = a.map((v, i) => v + (bb[i] - v) * t); const l = Math.hypot(...r); return r.map((v) => v / l); }
  const th = Math.acos(d), s = Math.sin(th);
  const ka = Math.sin((1 - t) * th) / s, kb = Math.sin(t * th) / s;
  return a.map((v, i) => v * ka + bb[i] * kb);
}

export class CFrame implements LuaUserdata {
  luaType = 'CFrame';
  constructor(public p: Vec3, public R: number[] = IDENT) {}
  static fromPart(position: Vec3, orientation: Vec3) { return new CFrame([...position], rotationMatrix(orientation)); }
  orientation(): Vec3 { return matrixToOrientation(this.R); }
  col(i: number): Vector3 { return new Vector3(this.R[i], this.R[3 + i], this.R[6 + i]); }
  mul(o: CFrame) {
    const R = mat3mul(this.R, o.R);
    const v = this.apply(o.p);
    return new CFrame(v, R);
  }
  apply(v: Vec3): Vec3 {
    const m = this.R;
    return [m[0] * v[0] + m[1] * v[1] + m[2] * v[2] + this.p[0], m[3] * v[0] + m[4] * v[1] + m[5] * v[2] + this.p[1], m[6] * v[0] + m[7] * v[1] + m[8] * v[2] + this.p[2]];
  }
  rotate(v: Vec3): Vec3 {
    const m = this.R;
    return [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
  }
  inverse() {
    const Rt = transpose(this.R);
    const ip: Vec3 = [-(Rt[0] * this.p[0] + Rt[1] * this.p[1] + Rt[2] * this.p[2]), -(Rt[3] * this.p[0] + Rt[4] * this.p[1] + Rt[5] * this.p[2]), -(Rt[6] * this.p[0] + Rt[7] * this.p[1] + Rt[8] * this.p[2])];
    return new CFrame(ip, Rt);
  }
  lerp(o: CFrame, t: number) {
    const q = slerp(quatFromMat(this.R), quatFromMat(o.R), t);
    return new CFrame([this.p[0] + (o.p[0] - this.p[0]) * t, this.p[1] + (o.p[1] - this.p[1]) * t, this.p[2] + (o.p[2] - this.p[2]) * t], matFromQuat(q));
  }
  static lookAt(at: Vec3, target: Vec3, up: Vec3 = [0, 1, 0]) {
    const f = new Vector3(target[0] - at[0], target[1] - at[1], target[2] - at[2]).unit();
    if (!Number.isFinite(f.x)) return new CFrame([...at]);
    let r = f.cross(Vector3.from(up));
    if (r.mag < 1e-6) r = f.cross(new Vector3(0, 0, 1));
    r = r.unit();
    const u = r.cross(f);
    return new CFrame([...at], [r.x, u.x, -f.x, r.y, u.y, -f.y, r.z, u.z, -f.z]);
  }
  static angles(rx: number, ry: number, rz: number) { return new CFrame([0, 0, 0], mat3mul(mat3mul(rotX(rx), rotY(ry)), rotZ(rz))); }
  static fromOrientation(rx: number, ry: number, rz: number) { return new CFrame([0, 0, 0], mat3mul(mat3mul(rotY(ry), rotX(rx)), rotZ(rz))); }
  static fromAxisAngle(axis: Vector3, a: number) {
    const { x, y, z } = axis.unit();
    const c = Math.cos(a), s = Math.sin(a), t = 1 - c;
    return new CFrame([0, 0, 0], [t * x * x + c, t * x * y - s * z, t * x * z + s * y, t * x * y + s * z, t * y * y + c, t * y * z - s * x, t * x * z - s * y, t * y * z + s * x, t * z * z + c]);
  }
  eulerXYZ(): [number, number, number] {
    // R = Rx*Ry*Rz -> m[2] = sin(y)
    const m = this.R;
    const y = Math.asin(Math.max(-1, Math.min(1, m[2])));
    if (Math.abs(m[2]) < 0.99999) return [Math.atan2(-m[5], m[8]), y, Math.atan2(-m[1], m[0])];
    return [Math.atan2(m[7], m[4]), y, 0];
  }
  static M = methods<CFrame>('CFrame', {
    Inverse: (s) => s.inverse(),
    Lerp: (s, a, I) => s.lerp(a[0], num(I, a[1], 'alpha')),
    ToWorldSpace: (s, a) => s.mul(a[0]),
    ToObjectSpace: (s, a) => s.inverse().mul(a[0]),
    PointToWorldSpace: (s, a) => Vector3.from(s.apply(a[0].arr())),
    PointToObjectSpace: (s, a) => Vector3.from(s.inverse().apply(a[0].arr())),
    VectorToWorldSpace: (s, a) => Vector3.from(s.rotate(a[0].arr())),
    VectorToObjectSpace: (s, a) => Vector3.from(s.inverse().rotate(a[0].arr())),
    GetComponents: (s) => [...s.p, ...s.R],
    components: (s) => [...s.p, ...s.R],
    ToEulerAnglesXYZ: (s) => s.eulerXYZ(),
    ToOrientation: (s) => s.orientation().map((d) => d * D2R),
    ToEulerAnglesYXZ: (s) => s.orientation().map((d) => d * D2R),
    ToAxisAngle: (s) => {
      const q = quatFromMat(s.R);
      const a = 2 * Math.acos(Math.min(1, Math.abs(q[3])));
      const k = Math.sin(a / 2) || 1;
      return [new Vector3(q[0] / k, q[1] / k, q[2] / k), a];
    },
    FuzzyEq: (s, a) => Math.hypot(s.p[0] - a[0].p[0], s.p[1] - a[0].p[1], s.p[2] - a[0].p[2]) < 1e-5 && s.R.every((v, i) => Math.abs(v - a[0].R[i]) < 1e-5),
  });
  luaIndex(k: any, I: Interp) {
    switch (k) {
      case 'Position': case 'p': return Vector3.from(this.p);
      case 'X': case 'x': return this.p[0];
      case 'Y': case 'y': return this.p[1];
      case 'Z': case 'z': return this.p[2];
      case 'LookVector': case 'lookVector': { const c = this.col(2); return c.scale(-1); }
      case 'RightVector': case 'rightVector': return this.col(0);
      case 'UpVector': case 'upVector': return this.col(1);
      case 'XVector': return new Vector3(this.R[0], this.R[1], this.R[2]);
      case 'YVector': return new Vector3(this.R[3], this.R[4], this.R[5]);
      case 'ZVector': return new Vector3(this.R[6], this.R[7], this.R[8]);
      case 'Rotation': return new CFrame([0, 0, 0], this.R);
    }
    return CFrame.M.get(k) ?? notMember(I, k, 'CFrame');
  }
  luaArith(op: string, o: any, swapped: boolean): any {
    if (op === '*' && !swapped) {
      if (o instanceof CFrame) return this.mul(o);
      if (o instanceof Vector3) return Vector3.from(this.apply(o.arr()));
    }
    if (op === '+' && o instanceof Vector3 && !swapped) return new CFrame([this.p[0] + o.x, this.p[1] + o.y, this.p[2] + o.z], this.R);
    if (op === '-' && o instanceof Vector3 && !swapped) return new CFrame([this.p[0] - o.x, this.p[1] - o.y, this.p[2] - o.z], this.R);
    return undefined;
  }
  luaEq(o: any) { return o instanceof CFrame && o.p.every((v, i) => v === this.p[i]) && o.R.every((v, i) => v === this.R[i]); }
  luaToString() { return [...this.p, ...this.R].map(fmtNum).join(', '); }
}

// ---------------- Enum ----------------

export class EnumItem implements LuaUserdata {
  luaType = 'EnumItem';
  constructor(public enumName: string, public name: string, public value: number) {}
  luaIndex(k: any, I: Interp) {
    switch (k) {
      case 'Name': return this.name;
      case 'Value': return this.value;
      case 'EnumType': return ENUMS.get(this.enumName);
    }
    if (k === 'IsA') return fn('IsA', (a) => [a[1] === this.enumName]);
    return notMember(I, k, `EnumItem`);
  }
  luaToString() { return `Enum.${this.enumName}.${this.name}`; }
}

export class EnumType implements LuaUserdata {
  luaType = 'Enum';
  items = new Map<string, EnumItem>();
  constructor(public name: string, names: readonly string[]) {
    names.forEach((n, i) => this.items.set(n, new EnumItem(name, n, i)));
  }
  luaIndex(k: any, I: Interp) {
    const it = this.items.get(k);
    if (it) return it;
    if (k === 'GetEnumItems') {
      const items = [...this.items.values()];
      return fn('GetEnumItems', () => { const t = new LuaTable(); items.forEach((v, i) => t.set(i + 1, v)); return [t]; });
    }
    if (k === 'FromName') return fn('FromName', (a) => [this.items.get(a[1])]);
    if (k === 'FromValue') return fn('FromValue', (a) => [[...this.items.values()].find((i) => i.value === a[1])]);
    return I.rt(`${String(k)} is not a valid member of "Enum.${this.name}"`);
  }
  luaToString() { return this.name; }
}

const ENUM_DEFS: Record<string, readonly string[]> = {
  Material: MATERIALS,
  PartType: ['Ball', 'Block', 'Cylinder', 'Wedge', 'CornerWedge'],
  EasingStyle: ['Linear', 'Sine', 'Back', 'Quad', 'Quart', 'Quint', 'Bounce', 'Elastic', 'Exponential', 'Circular', 'Cubic'],
  EasingDirection: ['In', 'Out', 'InOut'],
  PlaybackState: ['Begin', 'Delayed', 'Playing', 'Paused', 'Completed', 'Cancelled'],
  HumanoidStateType: ['FallingDown', 'Running', 'RunningNoPhysics', 'Climbing', 'StrafingNoPhysics', 'Ragdoll', 'GettingUp', 'Jumping', 'Landed', 'Flying', 'Freefall', 'Seated', 'PlatformStanding', 'Dead', 'Swimming', 'Physics', 'None'],
  RaycastFilterType: ['Exclude', 'Include', 'Blacklist', 'Whitelist'],
  NormalId: ['Right', 'Top', 'Back', 'Left', 'Bottom', 'Front'],
  KeyCode: ['Unknown', 'Space', 'W', 'A', 'S', 'D', 'E', 'F', 'Q', 'R', 'LeftShift', 'Return'],
  UserInputType: ['MouseButton1', 'MouseButton2', 'Touch', 'Keyboard', 'Gamepad1'],
  UserInputState: ['Begin', 'Change', 'End', 'Cancel', 'None'],
  CoreGuiType: ['PlayerList', 'Health', 'Backpack', 'Chat', 'All', 'EmotesMenu'],
  HumanoidRigType: ['R6', 'R15'],
  SortOrder: ['Name', 'Custom', 'LayoutOrder'],
  Font: ['Legacy', 'Arial', 'ArialBold', 'SourceSans', 'SourceSansBold', 'Gotham', 'GothamBold', 'GothamBlack', 'FredokaOne', 'Cartoon'],
  TextXAlignment: ['Left', 'Right', 'Center'],
  TextYAlignment: ['Top', 'Center', 'Bottom'],
  SurfaceType: ['Smooth', 'Glue', 'Weld', 'Studs', 'Inlet', 'Universal', 'Hinge', 'Motor', 'SteppingMotor', 'SmoothNoOutlines'],
  ZIndexBehavior: ['Global', 'Sibling'],
  ScaleType: ['Stretch', 'Slice', 'Tile', 'Fit', 'Crop'],
  AutomaticSize: ['None', 'X', 'Y', 'XY'],
  FillDirection: ['Horizontal', 'Vertical'],
  ActuatorType: ['None', 'Motor', 'Servo'],
};
// Roblox's real values for the enums scripts compare by Value most often.
const ENUM_VALUES: Record<string, Record<string, number>> = {
  PartType: { Ball: 0, Block: 1, Cylinder: 2, Wedge: 3, CornerWedge: 4 },
  EasingStyle: { Linear: 0, Sine: 1, Back: 2, Quad: 3, Quart: 4, Quint: 5, Bounce: 6, Elastic: 7, Exponential: 8, Circular: 9, Cubic: 10 },
};

export const ENUMS = new Map<string, EnumType>();
for (const [k, names] of Object.entries(ENUM_DEFS)) {
  const e = new EnumType(k, names);
  const vals = ENUM_VALUES[k];
  if (vals) for (const it of e.items.values()) it.value = vals[it.name] ?? it.value;
  ENUMS.set(k, e);
}
export const enumItem = (e: string, n: string) => ENUMS.get(e)!.items.get(n)!;

export function makeEnumRoot(): LuaUserdata {
  return {
    luaType: 'Enums',
    luaIndex: (k: any, I: Interp) => {
      const e = ENUMS.get(k);
      if (e) return e;
      if (k === 'GetEnums') return fn('GetEnums', () => { const t = new LuaTable(); [...ENUMS.values()].forEach((v, i) => t.set(i + 1, v)); return [t]; });
      return I.rt(`${String(k)} is not a valid member of "Enum"`);
    },
    luaToString: () => 'Enum',
  };
}

// ---------------- BrickColor ----------------

const BRICK: [string, string, number][] = [
  ['White', '#f2f3f3', 1], ['Grey', '#a1a5a2', 2], ['Light yellow', '#f9e999', 3], ['Brick yellow', '#d7c59a', 5], ['Light green (Mint)', '#c2dab8', 6],
  ['Bright red', '#c4281c', 21], ['Bright blue', '#0d69ac', 23], ['Bright yellow', '#f5cd30', 24], ['Black', '#1b2a35', 26], ['Dark green', '#287f47', 28],
  ['Bright green', '#4b974b', 37], ['Bright orange', '#da8541', 106], ['Bright violet', '#6b327c', 104], ['Medium stone grey', '#a3a2a5', 194],
  ['Dark stone grey', '#635f62', 199], ['Institutional white', '#f8f8f8', 1001], ['Really black', '#111111', 1003], ['Really red', '#ff0000', 1004],
  ['Deep orange', '#ffb000', 1005], ['Alder', '#b480ff', 1006], ['Lime green', '#00ff00', 1020], ['Toothpaste', '#00ffff', 1019], ['Hot pink', '#ff66cc', 1032],
  ['Really blue', '#0000ff', 1010], ['Navy blue', '#002060', 1011], ['Deep blue', '#2154b9', 1012], ['Cyan', '#04afec', 1013], ['New Yeller', '#ffff00', 1009],
  ['Royal purple', '#6225d1', 1031], ['Pink', '#ff66cc', 330], ['Brown', '#7c5c46', 192], ['Reddish brown', '#694028', 192], ['Sand red', '#957977', 153],
  ['Gold', '#efb838', 333], ['Neon orange', '#d5733d', 1031], ['Electric blue', '#09899a', 1027], ['Forest green', '#1f801d', 141], ['Pastel blue', '#80bbdc', 1025],
  ['Camo', '#3a7d15', 1021], ['Mid gray', '#cdcdcd', 1002], ['Earth green', '#27462d', 141], ['Crimson', '#970000', 1327], ['Persimmon', '#ff5959', 1016],
];

export class BrickColor implements LuaUserdata {
  luaType = 'BrickColor';
  constructor(public name: string, public hex: string, public number: number) {}
  static byName(n: string) { const b = BRICK.find((x) => x[0].toLowerCase() === n.toLowerCase()); return b ? new BrickColor(b[0], b[1], b[2]) : new BrickColor('Medium stone grey', '#a3a2a5', 194); }
  static nearest(hex: string) {
    const c = Color3.fromHex(hex);
    let best = BRICK[0], bd = Infinity;
    for (const b of BRICK) { const o = Color3.fromHex(b[1]); const d = (o.r - c.r) ** 2 + (o.g - c.g) ** 2 + (o.b - c.b) ** 2; if (d < bd) { bd = d; best = b; } }
    return new BrickColor(best[0], best[1], best[2]);
  }
  static random() { const b = BRICK[Math.floor(Math.random() * BRICK.length)]; return new BrickColor(b[0], b[1], b[2]); }
  luaIndex(k: any, I: Interp) {
    switch (k) {
      case 'Name': return this.name;
      case 'Color': return Color3.fromHex(this.hex);
      case 'Number': return this.number;
      case 'r': return Color3.fromHex(this.hex).r;
      case 'g': return Color3.fromHex(this.hex).g;
      case 'b': return Color3.fromHex(this.hex).b;
    }
    return notMember(I, k, 'BrickColor');
  }
  luaEq(o: any) { return o instanceof BrickColor && o.name === this.name; }
  luaToString() { return this.name; }
}

// ---------------- TweenInfo / Random / RaycastParams ----------------

export class TweenInfo implements LuaUserdata {
  luaType = 'TweenInfo';
  constructor(public time: number, public style: EnumItem, public dir: EnumItem, public repeatCount: number, public reverses: boolean, public delay: number) {}
  luaIndex(k: any, I: Interp) {
    switch (k) {
      case 'Time': return this.time; case 'EasingStyle': return this.style; case 'EasingDirection': return this.dir;
      case 'RepeatCount': return this.repeatCount; case 'Reverses': return this.reverses; case 'DelayTime': return this.delay;
    }
    return notMember(I, k, 'TweenInfo');
  }
  luaToString() { return `Time:${fmtNum(this.time)} DelayTime:${fmtNum(this.delay)} RepeatCount:${this.repeatCount} Reverses:${this.reverses} EasingDirection:${this.dir.name} EasingStyle:${this.style.name}`; }
}

export class RandomObj implements LuaUserdata {
  luaType = 'Random';
  rng: () => number;
  constructor(seed: number) { this.rng = makeRng(seed); }
  static M = methods<RandomObj>('Random', {
    NextNumber: (s, a, I) => { const lo = num(I, a[0], 'min', 0), hi = num(I, a[1], 'max', 1); return lo + s.rng() * (hi - lo); },
    NextInteger: (s, a, I) => { const lo = Math.floor(num(I, a[0], 'min')), hi = Math.floor(num(I, a[1], 'max')); return lo + Math.floor(s.rng() * (hi - lo + 1)); },
    NextUnitVector: (s) => { const z = s.rng() * 2 - 1, t = s.rng() * Math.PI * 2, r = Math.sqrt(1 - z * z); return new Vector3(r * Math.cos(t), r * Math.sin(t), z); },
    Shuffle: (s, a) => { const t = a[0] as LuaTable; for (let i = t.length(); i > 1; i--) { const j = 1 + Math.floor(s.rng() * i); const v = t.get(i); t.set(i, t.get(j)); t.set(j, v); } return []; },
    Clone: (s) => { const r = new RandomObj(0); r.rng = s.rng; return r; },
  });
  luaIndex(k: any, I: Interp) { return RandomObj.M.get(k) ?? notMember(I, k, 'Random'); }
}

export class RaycastParams implements LuaUserdata {
  luaType = 'RaycastParams';
  filter: any[] = [];
  filterType: EnumItem = enumItem('RaycastFilterType', 'Exclude');
  ignoreWater = false;
  luaIndex(k: any, I: Interp) {
    switch (k) {
      case 'FilterDescendantsInstances': { const t = new LuaTable(); this.filter.forEach((v, i) => t.set(i + 1, v)); return t; }
      case 'FilterType': return this.filterType;
      case 'IgnoreWater': return this.ignoreWater;
      case 'CollisionGroup': return 'Default';
      case 'RespectCanCollide': return false;
    }
    return notMember(I, k, 'RaycastParams');
  }
  luaSetIndex(k: any, v: any, I: Interp) {
    switch (k) {
      case 'FilterDescendantsInstances': this.filter = v instanceof LuaTable ? v.arr.filter(Boolean) : []; return;
      case 'FilterType': this.filterType = v; return;
      case 'IgnoreWater': this.ignoreWater = !!v; return;
      case 'CollisionGroup': case 'RespectCanCollide': return;
    }
    notMember(I, k, 'RaycastParams');
  }
}

// ---------------- easing ----------------

export function ease(style: string, dir: string, t: number): number {
  const In = (x: number): number => {
    switch (style) {
      case 'Linear': return x;
      case 'Sine': return 1 - Math.cos((x * Math.PI) / 2);
      case 'Quad': return x * x;
      case 'Cubic': return x ** 3;
      case 'Quart': return x ** 4;
      case 'Quint': return x ** 5;
      case 'Exponential': return x === 0 ? 0 : 2 ** (10 * x - 10);
      case 'Circular': return 1 - Math.sqrt(1 - x * x);
      case 'Back': { const c = 1.70158; return (c + 1) * x ** 3 - c * x * x; }
      case 'Elastic': return x === 0 || x === 1 ? x : -(2 ** (10 * x - 10)) * Math.sin((x * 10 - 10.75) * ((2 * Math.PI) / 3));
      case 'Bounce': return 1 - bounceOut(1 - x);
      default: return x;
    }
  };
  if (dir === 'In') return In(t);
  if (dir === 'Out') return 1 - In(1 - t);
  return t < 0.5 ? In(t * 2) / 2 : 1 - In((1 - t) * 2) / 2;
}
function bounceOut(x: number): number {
  const n = 7.5625, d = 2.75;
  if (x < 1 / d) return n * x * x;
  if (x < 2 / d) return n * (x -= 1.5 / d) * x + 0.75;
  if (x < 2.5 / d) return n * (x -= 2.25 / d) * x + 0.9375;
  return n * (x -= 2.625 / d) * x + 0.984375;
}

/** Interpolate any tweenable value. */
export function lerpValue(a: any, b: any, t: number): any {
  if (typeof a === 'number' && typeof b === 'number') return a + (b - a) * t;
  if (a instanceof Vector3 && b instanceof Vector3) return a.lerp(b, t);
  if (a instanceof Vector2 && b instanceof Vector2) return new Vector2(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t);
  if (a instanceof Color3 && b instanceof Color3) return a.lerp(b, t);
  if (a instanceof CFrame && b instanceof CFrame) return a.lerp(b, t);
  return t < 1 ? a : b;
}

// ---------------- constructor tables ----------------

export function installDatatypes(G: LuaTable) {
  const vec = (I: Interp, v: any, n: string) => { if (!(v instanceof Vector3)) I.rt(`invalid argument (${n}: Vector3 expected, got ${luaTypeof(v)})`); return v as Vector3; };
  G.set('Vector3', tableFrom({
    new: fn('new', (a, I) => [new Vector3(num(I, a[0], 'x', 0), num(I, a[1], 'y', 0), num(I, a[2], 'z', 0))]),
    zero: new Vector3(0, 0, 0), one: new Vector3(1, 1, 1),
    xAxis: new Vector3(1, 0, 0), yAxis: new Vector3(0, 1, 0), zAxis: new Vector3(0, 0, 1),
    FromNormalId: fn('FromNormalId', (a) => {
      const n = (a[0] as EnumItem)?.name;
      const m: Record<string, Vec3> = { Right: [1, 0, 0], Left: [-1, 0, 0], Top: [0, 1, 0], Bottom: [0, -1, 0], Back: [0, 0, 1], Front: [0, 0, -1] };
      return [Vector3.from(m[n] ?? [0, 0, 0])];
    }),
  }));
  G.set('Vector2', tableFrom({
    new: fn('new', (a, I) => [new Vector2(num(I, a[0], 'x', 0), num(I, a[1], 'y', 0))]),
    zero: new Vector2(0, 0), one: new Vector2(1, 1), xAxis: new Vector2(1, 0), yAxis: new Vector2(0, 1),
  }));
  G.set('Color3', tableFrom({
    new: fn('new', (a, I) => [new Color3(num(I, a[0], 'r', 0), num(I, a[1], 'g', 0), num(I, a[2], 'b', 0))]),
    fromRGB: fn('fromRGB', (a, I) => [new Color3(num(I, a[0], 'r', 0) / 255, num(I, a[1], 'g', 0) / 255, num(I, a[2], 'b', 0) / 255)]),
    fromHSV: fn('fromHSV', (a, I) => [Color3.fromHSV(num(I, a[0], 'h'), num(I, a[1], 's'), num(I, a[2], 'v'))]),
    fromHex: fn('fromHex', (a) => [Color3.fromHex(String(a[0]))]),
    toHSV: fn('toHSV', (a) => (a[0] as Color3).toHSV()),
  }));
  G.set('CFrame', tableFrom({
    new: fn('new', (a, I) => {
      if (a.length === 0) return [new CFrame([0, 0, 0])];
      if (a[0] instanceof Vector3) {
        if (a[1] instanceof Vector3) return [CFrame.lookAt(a[0].arr(), a[1].arr())];
        return [new CFrame(a[0].arr())];
      }
      const n = a.map((v, i) => num(I, v, `#${i + 1}`));
      if (n.length >= 12) return [new CFrame([n[0], n[1], n[2]], n.slice(3, 12))];
      if (n.length >= 7) {
        const [x, y, z, qx, qy, qz, qw] = n;
        const l = Math.hypot(qx, qy, qz, qw) || 1;
        return [new CFrame([x, y, z], matFromQuat([qx / l, qy / l, qz / l, qw / l]))];
      }
      return [new CFrame([n[0] ?? 0, n[1] ?? 0, n[2] ?? 0])];
    }),
    lookAt: fn('lookAt', (a, I) => [CFrame.lookAt(vec(I, a[0], 'at').arr(), vec(I, a[1], 'lookAt').arr(), a[2] instanceof Vector3 ? a[2].arr() : undefined)]),
    Angles: fn('Angles', (a, I) => [CFrame.angles(num(I, a[0], 'rx', 0), num(I, a[1], 'ry', 0), num(I, a[2], 'rz', 0))]),
    fromEulerAnglesXYZ: fn('fromEulerAnglesXYZ', (a, I) => [CFrame.angles(num(I, a[0], 'rx', 0), num(I, a[1], 'ry', 0), num(I, a[2], 'rz', 0))]),
    fromOrientation: fn('fromOrientation', (a, I) => [CFrame.fromOrientation(num(I, a[0], 'rx', 0), num(I, a[1], 'ry', 0), num(I, a[2], 'rz', 0))]),
    fromEulerAnglesYXZ: fn('fromEulerAnglesYXZ', (a, I) => [CFrame.fromOrientation(num(I, a[0], 'rx', 0), num(I, a[1], 'ry', 0), num(I, a[2], 'rz', 0))]),
    fromAxisAngle: fn('fromAxisAngle', (a, I) => [CFrame.fromAxisAngle(vec(I, a[0], 'axis'), num(I, a[1], 'angle'))]),
    fromMatrix: fn('fromMatrix', (a, I) => {
      const p = vec(I, a[0], 'pos'), x = vec(I, a[1], 'vX'), y = vec(I, a[2], 'vY');
      const z = a[3] instanceof Vector3 ? a[3] : x.cross(y).unit();
      return [new CFrame(p.arr(), [x.x, y.x, z.x, x.y, y.y, z.y, x.z, y.z, z.z])];
    }),
    identity: new CFrame([0, 0, 0]),
  }));
  G.set('BrickColor', tableFrom({
    new: fn('new', (a) => {
      const v = a[0];
      if (typeof v === 'string') return [BrickColor.byName(v)];
      if (v instanceof Color3) return [BrickColor.nearest(v.hex())];
      if (typeof v === 'number' && a.length >= 3) return [BrickColor.nearest(new Color3(a[0], a[1], a[2]).hex())];
      if (typeof v === 'number') { const b = BRICK.find((x) => x[2] === v); return [b ? new BrickColor(b[0], b[1], b[2]) : BrickColor.byName('')]; }
      return [BrickColor.byName('Medium stone grey')];
    }),
    Random: fn('Random', () => [BrickColor.random()]),
    palette: fn('palette', (a) => { const b = BRICK[Math.abs(Math.floor(a[0] ?? 0)) % BRICK.length]; return [new BrickColor(b[0], b[1], b[2])]; }),
    White: fn('White', () => [BrickColor.byName('White')]), Black: fn('Black', () => [BrickColor.byName('Black')]),
    Red: fn('Red', () => [BrickColor.byName('Bright red')]), Blue: fn('Blue', () => [BrickColor.byName('Bright blue')]),
    Green: fn('Green', () => [BrickColor.byName('Dark green')]), Yellow: fn('Yellow', () => [BrickColor.byName('Bright yellow')]),
    Gray: fn('Gray', () => [BrickColor.byName('Medium stone grey')]), DarkGray: fn('DarkGray', () => [BrickColor.byName('Dark stone grey')]),
  }));
  G.set('TweenInfo', tableFrom({
    new: fn('new', (a, I) => [new TweenInfo(num(I, a[0], 'time', 1), a[1] ?? enumItem('EasingStyle', 'Quad'), a[2] ?? enumItem('EasingDirection', 'Out'), Math.floor(num(I, a[3], 'repeatCount', 0)), !!a[4], num(I, a[5], 'delayTime', 0))]),
  }));
  G.set('Random', tableFrom({ new: fn('new', (a, I) => [new RandomObj(Math.floor(num(I, a[0], 'seed', Date.now())))]) }));
  G.set('RaycastParams', tableFrom({ new: fn('new', () => [new RaycastParams()]) }));
  G.set('Enum', makeEnumRoot());
  // UDim/UDim2 exist so GUI-building scripts don't error (GUIs are not drawn yet).
  const udim2 = (xs: number, xo: number, ys: number, yo: number): LuaUserdata => ({
    luaType: 'UDim2',
    luaIndex: (k: any) => (k === 'X' ? { luaType: 'UDim', luaIndex: (kk: any) => (kk === 'Scale' ? xs : xo) } : k === 'Y' ? { luaType: 'UDim', luaIndex: (kk: any) => (kk === 'Scale' ? ys : yo) } : undefined),
    luaToString: () => `{${xs}, ${xo}}, {${ys}, ${yo}}`,
  });
  G.set('UDim2', tableFrom({
    new: fn('new', (a) => [udim2(a[0] ?? 0, a[1] ?? 0, a[2] ?? 0, a[3] ?? 0)]),
    fromScale: fn('fromScale', (a) => [udim2(a[0] ?? 0, 0, a[1] ?? 0, 0)]),
    fromOffset: fn('fromOffset', (a) => [udim2(0, a[0] ?? 0, 0, a[1] ?? 0)]),
  }));
  G.set('UDim', tableFrom({ new: fn('new', (a) => [{ luaType: 'UDim', luaIndex: (k: any) => (k === 'Scale' ? a[0] ?? 0 : a[1] ?? 0) }]) }));
  G.set('NumberRange', tableFrom({ new: fn('new', (a) => [{ luaType: 'NumberRange', luaIndex: (k: any) => (k === 'Min' ? a[0] : a[1] ?? a[0]) }]) }));
  G.set('NumberSequence', tableFrom({ new: fn('new', () => [{ luaType: 'NumberSequence' }]) }));
  G.set('ColorSequence', tableFrom({ new: fn('new', () => [{ luaType: 'ColorSequence' }]) }));
}

export { SHAPES };
