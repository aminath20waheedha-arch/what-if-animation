/**
 * The Play-mode game runtime: a live Roblox-style DataModel built from the editor world, the
 * scripts that run in it, and the bridge to physics and rendering.
 *
 * Studio's Play runs a server and a client; here both run in one process on the phone. Scripts
 * in Workspace / ServerScriptService run as the server; LocalScripts in StarterPlayerScripts,
 * StarterCharacterScripts, StarterGui and StarterPack run as the client. RemoteEvents and
 * RemoteFunctions work between them, but there is no network boundary (no replication rules).
 */
import { Interp, LuaError, LuaFunction, LuaTable, LuaThread, LuaUserdata, YieldReq, chunkFunction, fmtNum, isUserdata, luaTypeof, toNumber, truthy } from '../lua/interp';
import { LuaSyntaxError, parse, FuncBody } from '../lua/parser';
import { Scheduler } from '../lua/scheduler';
import { fn, installStdlib, tableFrom } from '../lua/stdlib';
import { Instance, Material, MATERIALS, PartProps, SHAPES, Shape, Vec3, World, emptyWorld, insert, isScript } from '../model';
import { CHAR_HALF_HEIGHT, CHAR_ID, GRAVITY, Sim } from '../physics';
import { cam } from '../camera';
import {
  BrickColor, CFrame, Color3, EnumItem, RaycastParams, TweenInfo, Vector3, ease, enumItem, installDatatypes, lerpValue, num,
} from './datatypes';
import { Signal, SignalHost } from './signal';

type Gen<T> = Generator<YieldReq, T, any>;
export type LogFn = (text: string, level: 'info' | 'warn' | 'error') => void;

const PART_CLASSES = new Set(['Part', 'SpawnLocation', 'WedgePart', 'CornerWedgePart', 'TrussPart', 'MeshPart', 'UnionOperation']);
const VALUE_CLASSES = new Set(['IntValue', 'NumberValue', 'StringValue', 'BoolValue', 'ObjectValue', 'Vector3Value', 'Color3Value', 'CFrameValue', 'BrickColorValue']);
/** Objects scripts commonly create that BlockStudio keeps (properties are stored) but doesn't simulate yet. */
const INERT_CLASSES = new Set([
  'Sound', 'PointLight', 'SpotLight', 'SurfaceLight', 'Attachment', 'Highlight', 'Decal', 'Texture', 'ParticleEmitter', 'Fire', 'Smoke',
  'Sparkles', 'Trail', 'Beam', 'BillboardGui', 'SurfaceGui', 'ScreenGui', 'Frame', 'TextLabel', 'TextButton', 'TextBox', 'ImageLabel',
  'ImageButton', 'ScrollingFrame', 'UICorner', 'UIStroke', 'UIListLayout', 'UIGridLayout', 'UIPadding', 'UIGradient', 'UIScale',
  'Weld', 'WeldConstraint', 'Motor6D', 'Tool', 'Configuration', 'BodyVelocity', 'BodyPosition', 'BodyGyro', 'BodyForce',
  'LinearVelocity', 'AlignPosition', 'AlignOrientation', 'VectorForce', 'Animation', 'Animator', 'AnimationController',
  'SpecialMesh', 'BlockMesh', 'Shirt', 'Pants', 'Accessory', 'ProximityPrompt', 'ForceField', 'Team', 'Camera', 'Explosion',
  'Sky', 'Atmosphere', 'BloomEffect', 'ColorCorrectionEffect', 'SunRaysEffect', 'BlurEffect', 'DepthOfFieldEffect', 'Clouds',
  'StringValue', 'HumanoidDescription', 'PathfindingModifier', 'Seat', 'VehicleSeat',
]);
const SERVICE_NAMES = new Set([
  'Workspace', 'Players', 'Lighting', 'MaterialService', 'ReplicatedFirst', 'ReplicatedStorage', 'ServerScriptService', 'ServerStorage',
  'StarterGui', 'StarterPack', 'StarterPlayer', 'Teams', 'SoundService', 'TextChatService', 'RunService', 'TweenService', 'Debris',
  'UserInputService', 'HttpService', 'DataStoreService', 'MarketplaceService', 'CollectionService', 'PhysicsService', 'ContextActionService',
  'GuiService', 'PathfindingService', 'TeleportService', 'BadgeService', 'Chat', 'LocalizationService', 'ProximityPromptService',
  'ContentProvider', 'GroupService', 'SocialService', 'VRService', 'HapticService', 'MessagingService', 'TextService', 'PolicyService',
]);

function superclasses(cls: string): string[] {
  if (cls === 'SpawnLocation') return ['SpawnLocation', 'Part', 'FormFactorPart', 'BasePart', 'PVInstance', 'Instance'];
  if (PART_CLASSES.has(cls)) return [cls, 'Part', 'FormFactorPart', 'BasePart', 'PVInstance', 'Instance'];
  if (cls === 'Workspace') return ['Workspace', 'WorldRoot', 'Model', 'PVInstance', 'Instance'];
  if (cls === 'Model') return ['Model', 'PVInstance', 'Instance'];
  if (cls === 'LocalScript') return ['LocalScript', 'Script', 'BaseScript', 'LuaSourceContainer', 'Instance'];
  if (cls === 'Script') return ['Script', 'BaseScript', 'LuaSourceContainer', 'Instance'];
  if (cls === 'ModuleScript') return ['ModuleScript', 'LuaSourceContainer', 'Instance'];
  if (VALUE_CLASSES.has(cls)) return [cls, 'ValueBase', 'Instance'];
  if (cls === 'DataModel') return ['DataModel', 'ServiceProvider', 'Instance'];
  if (/Gui$|Frame$|Label$|Button$|Box$/.test(cls)) return [cls, 'GuiObject', 'GuiBase2d', 'Instance'];
  return [cls, 'Instance'];
}

// ---------------- instances ----------------

export class RInstance implements LuaUserdata {
  luaType = 'Instance';
  children: RInstance[] = [];
  parent: RInstance | null = null;
  p: Record<string, any> = {};
  attrs = new Map<string, any>();
  signals = new Map<string, Signal>();
  propSignals = new Map<string, Signal>();
  attrSignals = new Map<string, Signal>();
  destroyed = false;
  parentLocked = false;
  /** Body of the player's avatar (not simulated as a part; follows the character capsule). */
  charPart = false;
  ran = false;
  private supers: string[];

  constructor(public rt: Runtime, public className: string, public name: string, public id: string) {
    this.supers = superclasses(className);
  }

  isA(c: string) { return this.supers.includes(c); }
  get isPart() { return this.isA('BasePart'); }

  signal(name: string): Signal {
    let s = this.signals.get(name);
    if (!s) { s = new Signal(this.rt, name); this.signals.set(name, s); }
    return s;
  }
  fire(name: string, args: any[]) { const s = this.signals.get(name); if (s) s.fire(args); }

  fullName(): string {
    const parts: string[] = [];
    let cur: RInstance | null = this;
    while (cur && cur.className !== 'DataModel') { parts.unshift(cur.name); cur = cur.parent; }
    return parts.join('.');
  }

  isDescendantOf(a: RInstance): boolean {
    let cur = this.parent;
    while (cur) { if (cur === a) return true; cur = cur.parent; }
    return false;
  }

  descendants(): RInstance[] {
    const out: RInstance[] = [];
    const walk = (i: RInstance) => { for (const c of i.children) { out.push(c); walk(c); } };
    walk(this);
    return out;
  }

  findChild(name: string, recursive = false): RInstance | undefined {
    for (const c of this.children) if (c.name === name) return c;
    if (recursive) for (const c of this.children) { const r = c.findChild(name, true); if (r) return r; }
    return undefined;
  }

  propChanged(prop: string) {
    if (this.isA('ValueBase')) { if (prop === 'Value') this.fire('Changed', [this.p.Value]); }
    else this.fire('Changed', [prop]);
    const s = this.propSignals.get(prop);
    if (s) s.fire([]);
  }

  luaIndex(key: any, I: Interp): any { return this.rt.getMember(this, key, I); }
  luaSetIndex(key: any, value: any, I: Interp) { this.rt.setMember(this, key, value, I); }
  luaToString() { return this.name; }
}

/** Default R6 character parts: name, size, offset from the root (capsule centre). */
const R6: [string, Vec3, Vec3, string][] = [
  ['HumanoidRootPart', [2, 2, 1], [0, 0.5, 0], '#a3a2a5'],
  ['Head', [2, 1, 1], [0, 2, 0], '#f5cd30'],
  ['Torso', [2, 2, 1], [0, 0.5, 0], '#0d69ac'],
  ['Left Arm', [1, 2, 1], [-1.5, 0.5, 0], '#f5cd30'],
  ['Right Arm', [1, 2, 1], [1.5, 0.5, 0], '#f5cd30'],
  ['Left Leg', [1, 2, 1], [-0.5, -1.5, 0], '#287f47'],
  ['Right Leg', [1, 2, 1], [0.5, -1.5, 0], '#287f47'],
];

interface Tween { inst: RInstance; info: TweenInfo; goals: [string, any][]; starts: any[]; t: number; state: string; obj: LuaUserdata; completed: Signal; dir: 1 | -1; loops: number }
interface ScriptCtx { client: boolean; script: RInstance | null; dead: boolean }

export interface RuntimeOptions {
  playMode: 'test' | 'testHere' | 'run';
  log: LogFn;
  onKick?: (msg: string) => void;
  placeName?: string;
}

export class Runtime implements SignalHost {
  I: Interp;
  sched: Scheduler;
  game!: RInstance;
  workspace!: RInstance;
  services = new Map<string, RInstance>();
  byId = new Map<string, RInstance>();
  player: RInstance | null = null;
  character: RInstance | null = null;
  humanoid: RInstance | null = null;
  /** Bumps whenever something drawn changes (part props, parts added/removed). */
  visualVersion = 0;
  private tweens: Tween[] = [];
  private timers: { at: number; run: () => void }[] = [];
  private ctx = new WeakMap<LuaTable, ScriptCtx>();
  private moduleCache = new Map<string, any>();
  private moduleLoading = new Set<string>();
  private parsed = new Map<string, FuncBody | LuaSyntaxError>();
  private warnedClasses = new Set<string>();
  private idCounter = 0;
  private jumpRequest = false;
  private respawnAt: number | null = null;
  private died = false;
  stopped = false;

  constructor(world: World, public sim: Sim, public opts: RuntimeOptions) {
    this.I = new Interp({ print: (t, l) => this.output(t, l) });
    this.sched = new Scheduler(this.I, (msg, th) => this.scriptError(msg, th));
    installStdlib(this.I, { sched: this.sched, now: () => this.sched.time });
    installDatatypes(this.I.globals);
    sim.autoRespawn = false;
    this.buildTree(world);
    this.installGlobals();
  }

  // ---------- SignalHost ----------
  spawnHandler(f: LuaFunction, args: any[], env: LuaTable | undefined, name: string) {
    if (this.stopped) return;
    this.sched.spawn(f, args, env ?? this.I.globals, name);
  }
  envAlive(env: LuaTable | undefined) { return !env || !this.ctx.get(env)?.dead; }

  // ---------- output ----------
  private output(text: string, level: 'info' | 'warn' | 'error') {
    const th = this.I.cur;
    const c = th ? this.ctx.get(th.env) : undefined;
    const where = c ? `  -  ${c.client ? 'Client' : 'Server'} - ${c.script?.name ?? '?'}:${th!.line}` : '';
    this.opts.log(text + where, level);
  }
  private scriptError(msg: string, th: LuaThread) {
    const c = this.ctx.get(th.env);
    this.opts.log(msg, 'error');
    if (c?.script) this.opts.log(`Stack Begin\nScript '${c.script.fullName()}', Line ${th.line}\nStack End`, 'info');
  }
  warnOnce(cls: string, what: string) {
    if (this.warnedClasses.has(cls)) return;
    this.warnedClasses.add(cls);
    this.opts.log(`${cls}: ${what}`, 'warn');
  }

  // ---------- tree ----------
  private newId() { return `r${++this.idCounter}`; }

  make(cls: string, name?: string, id?: string): RInstance {
    const inst = new RInstance(this, cls, name ?? cls, id ?? this.newId());
    this.byId.set(inst.id, inst);
    if (PART_CLASSES.has(cls)) {
      inst.p = {
        shape: cls === 'WedgePart' ? 'Wedge' : cls === 'CornerWedgePart' ? 'CornerWedge' : 'Block',
        size: [4, 1, 2], position: [0, 0, 0], orientation: [0, 0, 0], color: '#a3a2a5', material: 'Plastic',
        transparency: 0, anchored: false, canCollide: true, locked: false, canTouch: true, canQuery: true, massless: false, reflectance: 0,
      };
      if (cls === 'TrussPart') inst.p.size = [2, 2, 2];
    } else if (VALUE_CLASSES.has(cls)) {
      inst.p.Value = cls === 'IntValue' || cls === 'NumberValue' ? 0 : cls === 'StringValue' ? '' : cls === 'BoolValue' ? false
        : cls === 'Vector3Value' ? new Vector3(0, 0, 0) : cls === 'Color3Value' ? new Color3(0, 0, 0) : cls === 'CFrameValue' ? new CFrame([0, 0, 0]) : undefined;
    } else if (cls === 'Humanoid') {
      Object.assign(inst.p, { Health: 100, MaxHealth: 100, WalkSpeed: 16, JumpPower: 50, JumpHeight: 7.2, UseJumpPower: false, DisplayName: '', HipHeight: 0, AutoRotate: true, Sit: false, PlatformStand: false });
    } else if (cls === 'ClickDetector') {
      inst.p.MaxActivationDistance = 32;
    } else if (cls === 'Model') {
      inst.p.PrimaryPart = undefined;
    }
    return inst;
  }

  private buildTree(w: World) {
    this.game = this.make('DataModel', this.opts.placeName ?? 'Place1', '@game');
    const map = new Map<string, RInstance>();
    for (const id of w.order) {
      const src = w.byId[id];
      const inst = this.make(src.className, src.name, src.id);
      if (src.props) {
        const p = src.props;
        Object.assign(inst.p, { shape: p.shape, size: [...p.size], position: [...p.position], orientation: [...p.orientation], color: p.color, material: p.material, transparency: p.transparency, anchored: p.anchored, canCollide: p.canCollide, locked: p.locked });
      }
      if (isScript(src.className)) { inst.p.source = src.source ?? ''; inst.p.disabled = !!src.disabled; }
      map.set(id, inst);
    }
    for (const id of w.order) {
      const src = w.byId[id];
      const inst = map.get(id)!;
      const parent = src.parent ? map.get(src.parent)! : this.game;
      inst.parent = parent;
      parent.children.push(inst);
      if (!src.parent) { this.services.set(src.className, inst); inst.parentLocked = true; }
    }
    this.workspace = this.services.get('Workspace')!;
    // Services that exist at runtime but not in the Explorer.
    for (const s of ['RunService', 'TweenService', 'Debris', 'UserInputService', 'HttpService', 'CollectionService', 'ContextActionService', 'DataStoreService', 'MarketplaceService', 'PhysicsService', 'GuiService', 'TeleportService', 'BadgeService']) {
      const inst = this.make(s, s);
      inst.parent = this.game;
      inst.parentLocked = true;
      this.game.children.push(inst);
      this.services.set(s, inst);
    }
    const ws = this.workspace;
    ws.p.Gravity = GRAVITY;
    ws.p.FallenPartsDestroyHeight = -500;
    const camera = this.make('Camera', 'Camera');
    camera.parent = ws; ws.children.push(camera);
    ws.p.CurrentCamera = camera;
    this.services.get('Players')!.p.RespawnTime = 5;
    this.services.get('Players')!.p.CharacterAutoLoads = true;
  }

  getService(name: string): RInstance | undefined {
    if (!SERVICE_NAMES.has(name)) return undefined;
    let s = this.services.get(name);
    if (!s) {
      s = this.make(name, name);
      s.parent = this.game; s.parentLocked = true;
      this.game.children.push(s);
      this.services.set(name, s);
    }
    return s;
  }

  /** Is this part currently part of the 3D world (simulated and drawn)? */
  inWorld(i: RInstance) { return i.isPart && !i.charPart && i.isDescendantOf(this.workspace); }

  private spec(i: RInstance) {
    return { shape: i.p.shape as Shape, size: i.p.size, position: i.p.position, orientation: i.p.orientation, anchored: i.p.anchored, canCollide: i.p.canCollide };
  }

  /** Re-sync physics after a part's tree position changed. */
  private syncBodies(root: RInstance) {
    for (const i of [root, ...root.descendants()]) {
      if (!i.isPart || i.charPart) continue;
      if (this.inWorld(i) && !i.destroyed) { if (!this.sim.bodies.has(i.id)) this.sim.addPart(i.id, this.spec(i)); }
      else this.sim.removePart(i.id);
    }
    this.visualVersion++;
  }

  setParent(inst: RInstance, parent: RInstance | null, I?: Interp) {
    if (inst.parentLocked && parent !== inst.parent) {
      const msg = `The Parent property of ${inst.name} is locked, current parent: ${inst.parent?.name ?? 'NULL'}, new parent ${parent?.name ?? 'NULL'}`;
      if (I) I.rt(msg); else throw new Error(msg);
    }
    if (parent === inst.parent) return;
    if (parent && (parent === inst || parent.isDescendantOf(inst))) {
      const msg = `Attempt to set ${inst.fullName()} as its own parent`;
      if (I) I.rt(msg); else throw new Error(msg);
    }
    const old = inst.parent;
    if (old) {
      old.children = old.children.filter((c) => c !== inst);
      old.fire('ChildRemoved', [inst]);
      for (let a: RInstance | null = old; a; a = a.parent) a.fire('DescendantRemoving', [inst]);
    }
    inst.parent = parent;
    if (parent) {
      parent.children.push(inst);
      parent.fire('ChildAdded', [inst]);
      for (let a: RInstance | null = parent; a; a = a.parent) a.fire('DescendantAdded', [inst]);
    }
    inst.fire('AncestryChanged', [inst, parent]);
    inst.propChanged('Parent');
    this.syncBodies(inst);
    if (parent) this.runNewScripts(inst);
  }

  destroy(inst: RInstance) {
    if (inst.destroyed) return;
    inst.fire('Destroying', []);
    for (const c of [...inst.children]) this.destroy(c);
    if (inst.parent) { inst.parentLocked = false; this.setParent(inst, null); }
    inst.destroyed = true;
    inst.parentLocked = true;
    for (const s of inst.signals.values()) s.disconnectAll();
    for (const s of inst.propSignals.values()) s.disconnectAll();
    if (isScript(inst.className as any) && inst.p.env) this.ctx.get(inst.p.env)!.dead = true;
    this.sim.removePart(inst.id);
    this.byId.delete(inst.id);
    this.tweens = this.tweens.filter((t) => t.inst !== inst);
  }

  clone(inst: RInstance): RInstance {
    const c = this.make(inst.className, inst.name);
    const copy = (v: any) => (Array.isArray(v) ? [...v] : v);
    for (const k of Object.keys(inst.p)) if (k !== 'env') c.p[k] = copy(inst.p[k]);
    for (const [k, v] of inst.attrs) c.attrs.set(k, v);
    c.charPart = false;
    for (const ch of inst.children) {
      const cc = this.clone(ch);
      cc.parent = c;
      c.children.push(cc);
    }
    return c;
  }

  // ---------- scripts ----------
  private parseScript(inst: RInstance): FuncBody | LuaSyntaxError {
    const src: string = inst.p.source ?? '';
    const key = inst.fullName() + '\u0000' + src;
    let r = this.parsed.get(key);
    if (!r) {
      try { r = parse(src, inst.fullName()); } catch (e) { r = e instanceof LuaSyntaxError ? e : new LuaSyntaxError(inst.fullName(), 0, String(e)); }
      this.parsed.set(key, r);
    }
    return r;
  }

  private envFor(script: RInstance | null, client: boolean): LuaTable {
    const env = new LuaTable();
    env.metatable = tableFrom({ __index: this.I.globals });
    env.set('script', script ?? undefined);
    this.ctx.set(env, { client, script, dead: false });
    return env;
  }

  /** Where a script would run, or null if it doesn't run there. */
  private runContext(inst: RInstance): 'server' | 'client' | null {
    if (inst.p.disabled || inst.ran) return null;
    if (inst.className === 'Script') {
      if (inst.isDescendantOf(this.workspace) || inst.isDescendantOf(this.services.get('ServerScriptService')!)) return 'server';
      return null;
    }
    if (inst.className === 'LocalScript' && this.player) {
      const p = this.player;
      if (inst.isDescendantOf(p) || (this.character && inst.isDescendantOf(this.character))) return 'client';
    }
    return null;
  }

  runScript(inst: RInstance, client: boolean) {
    inst.ran = true;
    const body = this.parseScript(inst);
    if (body instanceof LuaSyntaxError) { this.opts.log(body.message, 'error'); return; }
    const env = this.envFor(inst, client);
    inst.p.env = env;
    this.sched.spawn(chunkFunction(body, env), [], env, inst.fullName());
  }

  private runNewScripts(root: RInstance) {
    if (!this.started) return;
    for (const i of [root, ...root.descendants()]) {
      if (i.className !== 'Script' && i.className !== 'LocalScript') continue;
      const c = this.runContext(i);
      if (c) this.runScript(i, c === 'client');
    }
  }

  private *requireModule(m: RInstance): Gen<any[]> {
    const I = this.I;
    if (!(m instanceof RInstance) || m.className !== 'ModuleScript') {
      if (typeof m === 'number') I.rt('require(assetId) is not supported in BlockStudio');
      I.rt('Attempted to call require with invalid argument(s).');
    }
    const client = !!(I.cur && this.ctx.get(I.cur.env)?.client);
    const key = m.id + (client ? ':c' : ':s');
    if (this.moduleCache.has(key)) return [this.moduleCache.get(key)];
    if (this.moduleLoading.has(key)) I.rt('Requested module was required recursively');
    const body = this.parseScript(m);
    if (body instanceof LuaSyntaxError) {
      this.opts.log(body.message, 'error');
      I.rt('Requested module experienced an error while loading');
    }
    this.moduleLoading.add(key);
    try {
      const env = this.envFor(m, client);
      let r: any[];
      try {
        r = yield* I.call(chunkFunction(body as FuncBody, env), []);
      } catch (e) {
        if (e instanceof LuaError) this.opts.log(typeof e.value === 'string' ? e.value : I.tostr(e.value), 'error');
        I.rt('Requested module experienced an error while loading');
      }
      if (r!.length !== 1) I.rt('Module code did not return exactly one value');
      this.moduleCache.set(key, r![0]);
      return [r![0]];
    } finally {
      this.moduleLoading.delete(key);
    }
  }

  private started = false;

  /** Start the game: server scripts now, then the player joins on the next frame. */
  start() {
    this.started = true;
    this.sched.isAlive = (th) => this.envAlive(th.env);
    for (const i of this.game.descendants()) if (i.className === 'Script' && this.runContext(i) === 'server') this.runScript(i, false);
    if (this.opts.playMode !== 'run') this.timers.push({ at: 0, run: () => this.addPlayer() });
  }

  private addPlayer() {
    const players = this.services.get('Players')!;
    const pl = this.make('Player', 'Player1');
    Object.assign(pl.p, { UserId: 1, DisplayName: 'Player1', AccountAge: 0, MembershipType: 'None' });
    const backpack = this.make('Backpack', 'Backpack');
    const gui = this.make('PlayerGui', 'PlayerGui');
    const scripts = this.make('PlayerScripts', 'PlayerScripts');
    for (const c of [backpack, gui, scripts]) { c.parent = pl; pl.children.push(c); }
    this.player = pl;
    this.setParent(pl, players);
    players.fire('PlayerAdded', [pl]);
    const sp = this.services.get('StarterPlayer')!;
    const copyInto = (from: RInstance | undefined, to: RInstance) => { if (from) for (const c of from.children) this.setParent(this.clone(c), to); };
    copyInto(sp.findChild('StarterPlayerScripts'), scripts);
    copyInto(this.services.get('StarterGui'), gui);
    copyInto(this.services.get('StarterPack'), backpack);
    if (players.p.CharacterAutoLoads !== false) this.loadCharacter();
  }

  loadCharacter() {
    const pl = this.player;
    if (!pl) return;
    if (this.character) {
      pl.fire('CharacterRemoving', [this.character]);
      this.destroy(this.character);
    }
    const ch = this.make('Model', pl.name);
    const hum = this.make('Humanoid', 'Humanoid');
    hum.p.DisplayName = pl.name;
    for (const [name, size, , color] of R6) {
      const part = this.make('Part', name);
      part.charPart = true;
      Object.assign(part.p, { size: [...size], color, anchored: false, canCollide: name !== 'HumanoidRootPart', transparency: name === 'HumanoidRootPart' ? 1 : 0 });
      part.parent = ch; ch.children.push(part);
    }
    hum.parent = ch; ch.children.push(hum);
    ch.p.PrimaryPart = ch.findChild('HumanoidRootPart');
    this.character = ch;
    this.humanoid = hum;
    this.died = false;
    this.respawnAt = null;
    this.sim.respawn();
    this.applyHumanoid();
    this.syncCharacter();
    pl.p.Character = ch;
    pl.propChanged('Character');
    this.setParent(ch, this.workspace);
    pl.fire('CharacterAdded', [ch]);
    const scs = this.services.get('StarterPlayer')!.findChild('StarterCharacterScripts');
    if (scs) for (const c of scs.children) this.setParent(this.clone(c), ch);
  }

  private applyHumanoid() {
    const h = this.humanoid;
    if (!h) return;
    this.sim.walkSpeed = Math.max(0, Number(h.p.WalkSpeed) || 0);
    const g = Number(this.workspace.p.Gravity) || GRAVITY;
    this.sim.jumpVelocity = h.p.UseJumpPower ? Math.max(0, Number(h.p.JumpPower) || 0) : Math.sqrt(2 * g * Math.max(0, Number(h.p.JumpHeight) || 0));
  }

  private setHealth(h: RInstance, v: number) {
    const nv = Math.max(0, Math.min(Number(h.p.MaxHealth) || 100, v));
    if (nv === h.p.Health) return;
    h.p.Health = nv;
    h.propChanged('Health');
    h.fire('HealthChanged', [nv]);
    if (nv <= 0 && h === this.humanoid && !this.died) this.kill();
  }

  private kill() {
    this.died = true;
    this.sim.dead = true;
    this.humanoid?.fire('Died', []);
    const players = this.services.get('Players')!;
    if (players.p.CharacterAutoLoads !== false) this.respawnAt = this.sched.time + (Number(players.p.RespawnTime) || 5);
    this.opts.log('Your character died. Respawning…', 'info');
  }

  /** Character parts follow the physics capsule. */
  private syncCharacter() {
    const ch = this.character;
    if (!ch) return;
    const c = this.sim.charPosition();
    const yaw = (this.sim.facing * 180) / Math.PI;
    const R = new CFrame([0, 0, 0], CFrame.fromPart([0, 0, 0], [0, yaw, 0]).R);
    for (const [name, , off] of R6) {
      const part = ch.findChild(name);
      if (!part) continue;
      const o = R.rotate(off);
      part.p.position = [c[0] + o[0], c[1] + o[1] - 0.5, c[2] + o[2]];
      part.p.orientation = this.died ? [90, yaw, 0] : [0, yaw, 0];
    }
  }

  // ---------- frame ----------
  /** Called once per frame after the physics step. */
  step(dt: number) {
    if (this.stopped) return;
    const sim = this.sim;
    // physics -> instances (unanchored parts)
    for (const id of sim.dynamicIds) {
      const inst = this.byId.get(id);
      const pose = sim.pose(id);
      if (!inst || !pose) continue;
      inst.p.position = pose.position;
      inst.p.orientation = quatToOrientation(pose.quat);
    }
    for (const id of sim.fallen.splice(0)) { const i = this.byId.get(id); if (i) this.destroy(i); }
    this.syncCharacter();
    if (sim.fellOut) { sim.fellOut = false; if (this.humanoid && !this.died) this.setHealth(this.humanoid, 0); }
    // touches
    const charPart = (other: RInstance | undefined) => {
      if (!this.character) return undefined;
      const top = other?.isPart ? other.p.position[1] + other.p.size[1] / 2 : -Infinity;
      return this.character.findChild(top <= sim.charPosition()[1] - CHAR_HALF_HEIGHT + 0.6 ? 'Left Leg' : 'Torso');
    };
    const resolve = (id: string, other: string) => (id === CHAR_ID ? charPart(this.byId.get(other)) : this.byId.get(id));
    for (const [a, b] of sim.began.splice(0)) {
      const ia = resolve(a, b), ib = resolve(b, a);
      if (!ia || !ib) continue;
      if (ia.p.canTouch !== false && ib.p.canTouch !== false) { ia.fire('Touched', [ib]); ib.fire('Touched', [ia]); }
    }
    for (const [a, b] of sim.ended.splice(0)) {
      const ia = resolve(a, b), ib = resolve(b, a);
      if (!ia || !ib) continue;
      ia.fire('TouchEnded', [ib]); ib.fire('TouchEnded', [ia]);
    }
    // tweens
    for (const tw of [...this.tweens]) this.stepTween(tw, dt);
    // timers (Debris, respawn, player join)
    const now = this.sched.time;
    if (this.timers.length) {
      const due = this.timers.filter((t) => t.at <= now);
      this.timers = this.timers.filter((t) => t.at > now);
      for (const t of due) t.run();
    }
    if (this.respawnAt !== null && now >= this.respawnAt) { this.respawnAt = null; this.loadCharacter(); }
    // RunService events, then resume waiting threads
    const rs = this.services.get('RunService')!;
    rs.fire('Stepped', [now, dt]);
    rs.fire('Heartbeat', [dt]);
    rs.fire('RenderStepped', [dt]);
    rs.fire('PreSimulation', [dt]);
    rs.fire('PostSimulation', [dt]);
    this.sched.step(dt);
  }

  consumeJump() { const j = this.jumpRequest; this.jumpRequest = false; return j; }

  stop() {
    this.stopped = true;
    this.sched.stopped = true;
    for (const i of this.byId.values()) { for (const s of i.signals.values()) s.disconnectAll(); }
  }

  /** What to draw: every non-avatar part in Workspace, plus which of them physics moves. */
  snapshot(): { world: World; dynamic: Instance[] } {
    let w = emptyWorld();
    const byId = { ...w.byId };
    const order = [...w.order];
    const dynamic: Instance[] = [];
    for (const i of this.workspace.descendants()) {
      if (!i.isPart || i.charPart) continue;
      const props: PartProps = {
        shape: i.p.shape, size: [...i.p.size] as Vec3, position: [...i.p.position] as Vec3, orientation: [...i.p.orientation] as Vec3, color: i.p.color,
        material: i.p.material, transparency: i.p.transparency, anchored: i.p.anchored, canCollide: i.p.canCollide, locked: false,
      };
      const inst: Instance = { id: i.id, name: i.name, className: 'Part', parent: 'Workspace', props };
      byId[i.id] = inst;
      order.push(i.id);
      if (this.sim.isDynamic(i.id)) dynamic.push(inst);
    }
    w = { byId, order };
    return { world: w, dynamic };
  }

  /** Leaderboard rows from player.leaderstats (shown top-right during Play). */
  leaderstats(): { name: string; value: string }[] {
    const ls = this.player?.findChild('leaderstats');
    if (!ls) return [];
    return ls.children.filter((c) => c.isA('ValueBase')).map((c) => ({ name: c.name, value: valueText(c.p.Value) }));
  }

  /** A tap in the 3D view during Play: ClickDetectors on the part (or its model). */
  click(origin: Vec3, dir: Vec3) {
    const hit = this.sim.raycast(origin, [dir[0] * 1000, dir[1] * 1000, dir[2] * 1000], (id) => id === CHAR_ID);
    if (!hit) return;
    const part = this.byId.get(hit.id);
    if (!part) return;
    for (let cur: RInstance | null = part; cur && cur !== this.workspace; cur = cur.parent) {
      const cd = cur.children.find((c) => c.className === 'ClickDetector');
      if (cd) {
        const c = this.sim.charPosition();
        const d = Math.hypot(c[0] - hit.point[0], c[1] - hit.point[1], c[2] - hit.point[2]);
        if (this.opts.playMode === 'run' || d <= (Number(cd.p.MaxActivationDistance) || 32)) cd.fire('MouseClick', [this.player ?? undefined]);
        return;
      }
    }
  }

  // ---------- tweens ----------
  private stepTween(tw: Tween, dt: number) {
    if (tw.state !== 'Playing' && tw.state !== 'Delayed') return;
    tw.t += dt;
    const info = tw.info;
    if (tw.t < info.delay) { tw.state = 'Delayed'; return; }
    tw.state = 'Playing';
    const local = info.time > 0 ? Math.min(1, (tw.t - info.delay) / info.time) : 1;
    const a = ease(info.style.name, info.dir.name, tw.dir === 1 ? local : 1 - local);
    tw.goals.forEach(([prop, goal], k) => this.setProp(tw.inst, prop, lerpValue(tw.starts[k], goal, a)));
    if (local >= 1) {
      if (info.reverses && tw.dir === 1) { tw.dir = -1; tw.t = info.delay; return; }
      if (info.repeatCount < 0 || tw.loops < info.repeatCount) { tw.loops++; tw.dir = 1; tw.t = info.delay; return; }
      tw.state = 'Completed';
      this.tweens = this.tweens.filter((x) => x !== tw);
      tw.completed.fire([enumItem('PlaybackState', 'Completed')]);
    }
  }

  private makeTween(inst: RInstance, info: TweenInfo, goals: LuaTable, I: Interp): LuaUserdata {
    const list: [string, any][] = [];
    for (const k of goals.keys()) list.push([String(k), goals.get(k)]);
    for (const [k] of list) this.getProp(inst, k, I); // validates the property names now, like Roblox
    const completed = new Signal(this, 'Completed');
    const tw: Tween = { inst, info, goals: list, starts: [], t: 0, state: 'Begin', obj: null as any, completed, dir: 1, loops: 0 };
    const play = () => {
      if (tw.state === 'Playing') return;
      if (tw.state !== 'Paused') { tw.starts = list.map(([k]) => this.getProp(inst, k, I)); tw.t = 0; tw.dir = 1; tw.loops = 0; }
      // A new tween on the same property replaces the old one, as in Roblox.
      for (const other of this.tweens) if (other !== tw && other.inst === inst && other.goals.some(([k]) => list.some(([kk]) => kk === k))) { other.state = 'Cancelled'; }
      this.tweens = this.tweens.filter((x) => x.state !== 'Cancelled');
      tw.state = 'Playing';
      this.tweens.push(tw);
    };
    tw.obj = {
      luaType: 'Instance',
      luaIndex: (k: any) => {
        switch (k) {
          case 'Play': return fn('Play', () => { play(); return []; });
          case 'Pause': return fn('Pause', () => { tw.state = 'Paused'; this.tweens = this.tweens.filter((x) => x !== tw); return []; });
          case 'Cancel': return fn('Cancel', () => { tw.state = 'Cancelled'; this.tweens = this.tweens.filter((x) => x !== tw); completed.fire([enumItem('PlaybackState', 'Cancelled')]); return []; });
          case 'Completed': return completed;
          case 'PlaybackState': return enumItem('PlaybackState', tw.state);
          case 'TweenInfo': return info;
          case 'Instance': return inst;
          case 'ClassName': return 'Tween';
          case 'Name': return 'Tween';
          case 'Destroy': return fn('Destroy', () => []);
          case 'IsA': return fn('IsA', (a) => [a[1] === 'Tween' || a[1] === 'TweenBase' || a[1] === 'Instance']);
        }
        return I.rt(`${String(k)} is not a valid member of Tween`);
      },
      luaToString: () => 'Tween',
    };
    return tw.obj;
  }

  // ---------- globals ----------
  private installGlobals() {
    const G = this.I.globals;
    const I = this.I;
    G.set('game', this.game);
    G.set('Game', this.game);
    G.set('workspace', this.workspace);
    G.set('Workspace', this.workspace);
    G.set('require', fn('require', (a) => this.requireModule(a[0])));
    G.set('Instance', tableFrom({
      new: fn('new', (a) => {
        const cls = a[0];
        if (typeof cls !== 'string') I.rt('invalid argument #1 to \'new\' (string expected)');
        const ok = PART_CLASSES.has(cls) || VALUE_CLASSES.has(cls) || INERT_CLASSES.has(cls) || isScript(cls as any) ||
          ['Model', 'Folder', 'RemoteEvent', 'RemoteFunction', 'BindableEvent', 'BindableFunction', 'ClickDetector', 'Humanoid', 'UnreliableRemoteEvent'].includes(cls);
        if (!ok) I.rt(`Unable to create an Instance of type "${cls}"`);
        if (INERT_CLASSES.has(cls)) this.warnOnce(cls, 'created; its properties are kept but it has no visible effect in BlockStudio yet');
        const inst = this.make(cls);
        if (a[1] instanceof RInstance) this.setParent(inst, a[1], I);
        return [inst];
      }),
      fromExisting: fn('fromExisting', (a) => [this.clone(a[0])]),
    }));
    G.set('settings', fn('settings', () => [undefined]));
    G.set('UserSettings', fn('UserSettings', () => [undefined]));
    G.set('DebuggerManager', fn('DebuggerManager', () => [undefined]));
    G.set('PluginManager', fn('PluginManager', () => [undefined]));
  }

  // ---------- members ----------
  private methodCache = new Map<string, LuaFunction>();
  private method(name: string, impl: (self: RInstance, a: any[], I: Interp) => any): LuaFunction {
    let f = this.methodCache.get(name);
    if (!f) {
      f = fn(name, (a, I) => {
        const self = a[0];
        if (!(self instanceof RInstance)) I.rt(`Expected ':' not '.' calling member function ${name}`);
        return impl(self, a.slice(1), I);
      });
      this.methodCache.set(name, f);
    }
    return f;
  }

  /** Property read (no methods/children). Throws for unknown names. */
  getProp(i: RInstance, k: string, I: Interp): any {
    const v = this.readProp(i, k, I);
    if (v === NO) I.rt(`${k} is not a valid member of ${i.className} "${i.fullName()}"`);
    return v;
  }

  private readProp(i: RInstance, k: string, I: Interp): any {
    switch (k) {
      case 'Name': return i.name;
      case 'ClassName': return i.className;
      case 'Parent': return i.parent ?? undefined;
      case 'Archivable': return true;
    }
    if (i.isPart) {
      const p = i.p;
      switch (k) {
        case 'Position': return Vector3.from(p.position);
        case 'Size': return Vector3.from(p.size);
        case 'Orientation': case 'Rotation': return Vector3.from(p.orientation);
        case 'CFrame': case 'CoordinateFrame': return CFrame.fromPart(p.position, p.orientation);
        case 'Color': return Color3.fromHex(p.color);
        case 'BrickColor': return BrickColor.nearest(p.color);
        case 'Material': return enumItem('Material', p.material);
        case 'Transparency': return p.transparency;
        case 'Anchored': return p.anchored;
        case 'CanCollide': return p.canCollide;
        case 'CanTouch': return p.canTouch !== false;
        case 'CanQuery': return p.canQuery !== false;
        case 'Locked': return p.locked;
        case 'Massless': return !!p.massless;
        case 'Reflectance': return p.reflectance ?? 0;
        case 'Shape': return enumItem('PartType', p.shape === 'CornerWedge' ? 'CornerWedge' : p.shape);
        case 'Mass': return p.size[0] * p.size[1] * p.size[2] * 0.7;
        case 'AssemblyLinearVelocity': case 'Velocity': {
          const b = this.sim.bodies.get(i.id);
          return b ? new Vector3(b.velocity.x, b.velocity.y, b.velocity.z) : new Vector3(0, 0, 0);
        }
        case 'AssemblyAngularVelocity': case 'RotVelocity': {
          const b = this.sim.bodies.get(i.id);
          return b ? new Vector3(b.angularVelocity.x, b.angularVelocity.y, b.angularVelocity.z) : new Vector3(0, 0, 0);
        }
        case 'AssemblyMass': return p.size[0] * p.size[1] * p.size[2] * 0.7;
        case 'Neighbors': return undefined;
        case 'TopSurface': case 'BottomSurface': case 'LeftSurface': case 'RightSurface': case 'FrontSurface': case 'BackSurface': return enumItem('SurfaceType', 'Smooth');
        case 'CastShadow': return true;
        case 'CollisionGroup': return 'Default';
        case 'Enabled': if (i.className === 'SpawnLocation') return p.enabled !== false; break;
        case 'Neutral': if (i.className === 'SpawnLocation') return true; break;
        case 'Duration': if (i.className === 'SpawnLocation') return 0; break;
      }
    }
    if (i.isA('ValueBase') && k === 'Value') return i.p.Value;
    if (i.isA('LuaSourceContainer')) {
      switch (k) {
        case 'Enabled': return !i.p.disabled;
        case 'Disabled': return !!i.p.disabled;
        case 'Source': return I.rt("The current thread cannot read 'Source' (lacking capability Plugin)");
        case 'RunContext': return { luaType: 'EnumItem', luaToString: () => 'Enum.RunContext.Legacy' } as LuaUserdata;
      }
    }
    switch (i.className) {
      case 'Model': case 'Workspace':
        if (k === 'PrimaryPart') return i.p.PrimaryPart ?? undefined;
        if (k === 'WorldPivot') return this.pivot(i);
        if (i.className === 'Workspace') {
          switch (k) {
            case 'Gravity': return i.p.Gravity;
            case 'CurrentCamera': return i.p.CurrentCamera;
            case 'FallenPartsDestroyHeight': return i.p.FallenPartsDestroyHeight;
            case 'DistributedGameTime': return this.sched.time;
            case 'Terrain': return undefined;
            case 'StreamingEnabled': return false;
          }
        }
        break;
      case 'Humanoid': {
        const h = i.p;
        switch (k) {
          case 'Health': case 'MaxHealth': case 'WalkSpeed': case 'JumpPower': case 'JumpHeight': case 'UseJumpPower': case 'DisplayName':
          case 'HipHeight': case 'AutoRotate': case 'Sit': case 'PlatformStand': return h[k];
          case 'RootPart': return i.parent?.findChild('HumanoidRootPart');
          case 'MoveDirection': {
            const v = this.sim.char.velocity;
            const m = Math.hypot(v.x, v.z);
            return i === this.humanoid && m > 0.1 ? new Vector3(v.x / m, 0, v.z / m) : new Vector3(0, 0, 0);
          }
          case 'FloorMaterial': return enumItem('Material', 'Plastic');
          case 'Jump': return false;
          case 'RigType': return enumItem('HumanoidRigType', 'R6');
          case 'Died': case 'HealthChanged': case 'Running': case 'Jumping': case 'StateChanged': case 'MoveToFinished': case 'FreeFalling': case 'Seated': case 'Touched':
            return i.signal(k);
        }
        break;
      }
      case 'Player':
        switch (k) {
          case 'Character': return i.p.Character ?? undefined;
          case 'UserId': case 'DisplayName': case 'AccountAge': return i.p[k];
          case 'Team': return undefined;
          case 'TeamColor': return BrickColor.byName('White');
          case 'Neutral': return true;
          case 'CharacterAdded': case 'CharacterRemoving': case 'Chatted': case 'Idled': return i.signal(k);
        }
        break;
      case 'Players':
        switch (k) {
          case 'LocalPlayer': {
            const c = I.cur ? this.ctx.get(I.cur.env) : undefined;
            return c?.client ? this.player ?? undefined : undefined;
          }
          case 'RespawnTime': case 'CharacterAutoLoads': return i.p[k];
          case 'MaxPlayers': return 1;
          case 'PlayerAdded': case 'PlayerRemoving': return i.signal(k);
        }
        break;
      case 'ClickDetector':
        if (k === 'MaxActivationDistance') return i.p.MaxActivationDistance;
        if (k === 'MouseClick' || k === 'MouseHoverEnter' || k === 'MouseHoverLeave' || k === 'RightMouseClick') return i.signal(k);
        if (k === 'CursorIcon') return '';
        break;
      case 'RemoteEvent': case 'UnreliableRemoteEvent':
        if (k === 'OnServerEvent' || k === 'OnClientEvent') return i.signal(k);
        break;
      case 'BindableEvent':
        if (k === 'Event') return i.signal('Event');
        break;
      case 'RemoteFunction':
        if (k === 'OnServerInvoke' || k === 'OnClientInvoke') return i.p[k];
        break;
      case 'BindableFunction':
        if (k === 'OnInvoke') return i.p.OnInvoke;
        break;
      case 'RunService':
        if (['Heartbeat', 'Stepped', 'RenderStepped', 'PreSimulation', 'PostSimulation', 'PreRender'].includes(k)) return i.signal(k === 'PreRender' ? 'RenderStepped' : k);
        break;
      case 'UserInputService':
        switch (k) {
          case 'TouchEnabled': return true;
          case 'KeyboardEnabled': case 'MouseEnabled': case 'GamepadEnabled': case 'VREnabled': return false;
          case 'InputBegan': case 'InputEnded': case 'InputChanged': case 'TouchTap': case 'TouchStarted': case 'TouchEnded': case 'JumpRequest': return i.signal(k);
        }
        break;
      case 'Camera':
        switch (k) {
          case 'CFrame': case 'CoordinateFrame': {
            const cp = Math.cos(cam.pitch);
            const pos: Vec3 = [cam.target[0] + cam.dist * cp * Math.sin(cam.yaw), cam.target[1] + cam.dist * Math.sin(cam.pitch), cam.target[2] + cam.dist * cp * Math.cos(cam.yaw)];
            return CFrame.lookAt(pos, cam.target);
          }
          case 'FieldOfView': return 70;
          case 'CameraType': return { luaType: 'EnumItem', luaToString: () => 'Enum.CameraType.Custom' } as LuaUserdata;
          case 'CameraSubject': return this.humanoid ?? undefined;
          case 'ViewportSize': return { luaType: 'Vector2', luaIndex: (kk: any) => (kk === 'X' ? 800 : 400) } as LuaUserdata;
        }
        break;
      case 'Lighting':
        if (k in i.p) return i.p[k];
        switch (k) {
          case 'ClockTime': return 14; case 'TimeOfDay': return '14:00:00'; case 'Brightness': return 2; case 'GlobalShadows': return true;
          case 'Ambient': case 'OutdoorAmbient': return new Color3(0.5, 0.5, 0.5); case 'FogEnd': return 100000; case 'FogStart': return 0;
          case 'FogColor': return new Color3(0.75, 0.75, 0.75); case 'ExposureCompensation': return 0; case 'GeographicLatitude': return 0;
        }
        break;
    }
    if (INERT_CLASSES.has(i.className) || i.className === 'Lighting') {
      if (k in i.p) return i.p[k];
    }
    return NO;
  }

  /** Internal property write used by scripts and tweens (validates types). */
  setProp(i: RInstance, k: string, v: any, I: Interp = this.I) {
    const vec = (what: string): Vec3 => { if (!(v instanceof Vector3)) I.rt(`Unable to assign property ${what}. Vector3 expected, got ${luaTypeof(v)}`); return (v as Vector3).arr(); };
    const n = (what: string): number => { const x = toNumber(v); if (x === undefined) I.rt(`Unable to assign property ${what}. number expected, got ${luaTypeof(v)}`); return x!; };
    switch (k) {
      case 'Name': i.name = typeof v === 'number' ? fmtNum(v) : String(v ?? ''); i.propChanged('Name'); return;
      case 'Parent':
        if (v !== undefined && !(v instanceof RInstance)) I.rt(`Unable to assign property Parent. Instance expected, got ${luaTypeof(v)}`);
        this.setParent(i, v ?? null, I);
        return;
      case 'Archivable': return;
    }
    if (i.isPart) {
      const p = i.p;
      let physics = false, pose = false;
      switch (k) {
        case 'Position': p.position = vec(k); pose = true; break;
        case 'Size': p.size = vec(k).map((x) => Math.max(0.001, Math.min(2048, x))); physics = true; break;
        case 'Orientation': case 'Rotation': p.orientation = vec(k); pose = true; break;
        case 'CFrame': case 'CoordinateFrame':
          if (!(v instanceof CFrame)) I.rt(`Unable to assign property CFrame. CFrame expected, got ${luaTypeof(v)}`);
          p.position = [...(v as CFrame).p]; p.orientation = (v as CFrame).orientation(); pose = true; break;
        case 'Color':
          if (!(v instanceof Color3)) I.rt(`Unable to assign property Color. Color3 expected, got ${luaTypeof(v)}`);
          p.color = (v as Color3).hex(); break;
        case 'BrickColor':
          if (!(v instanceof BrickColor)) I.rt(`Unable to assign property BrickColor. BrickColor expected, got ${luaTypeof(v)}`);
          p.color = (v as BrickColor).hex; break;
        case 'Material': {
          const m = v instanceof EnumItem ? v.name : String(v);
          if (!(MATERIALS as readonly string[]).includes(m)) I.rt(`Unable to assign property Material. Invalid value "${m}"`);
          p.material = m as Material; break;
        }
        case 'Transparency': p.transparency = Math.min(1, Math.max(0, n(k))); break;
        case 'Reflectance': p.reflectance = n(k); break;
        case 'Anchored': p.anchored = truthy(v); physics = true; break;
        case 'CanCollide': p.canCollide = truthy(v); physics = true; break;
        case 'CanTouch': p.canTouch = truthy(v); break;
        case 'CanQuery': p.canQuery = truthy(v); break;
        case 'Locked': p.locked = truthy(v); break;
        case 'Massless': p.massless = truthy(v); break;
        case 'CastShadow': case 'CollisionGroup': case 'TopSurface': case 'BottomSurface': case 'LeftSurface': case 'RightSurface': case 'FrontSurface': case 'BackSurface': case 'Neutral': case 'Duration': case 'TeamColor': case 'AllowTeamChangeOnTouch': return;
        case 'Enabled': if (i.className === 'SpawnLocation') { p.enabled = truthy(v); return; } return this.unknownProp(i, k, I);
        case 'Shape': {
          const s = v instanceof EnumItem ? v.name : String(v);
          if (!(SHAPES as readonly string[]).includes(s)) I.rt(`Unable to assign property Shape. Invalid value "${s}"`);
          p.shape = s as Shape; physics = true; break;
        }
        case 'AssemblyLinearVelocity': case 'Velocity': this.sim.setVelocity(i.id, vec(k)); return;
        case 'AssemblyAngularVelocity': case 'RotVelocity': return;
        default: return this.unknownProp(i, k, I);
      }
      if (i.charPart) {
        if ((pose || physics) && (i.name === 'HumanoidRootPart' || i.name === 'Torso')) this.sim.teleportChar([p.position[0], p.position[1] + 0.5, p.position[2]]);
      } else if (this.inWorld(i)) {
        if (physics) {
          const b = this.sim.bodies.get(i.id);
          const vel = b ? [b.velocity.x, b.velocity.y, b.velocity.z] as Vec3 : null;
          this.sim.addPart(i.id, this.spec(i));
          if (vel && !p.anchored) this.sim.setVelocity(i.id, vel);
        } else if (pose) this.sim.setPose(i.id, p.position, p.orientation);
      }
      this.visualVersion++;
      i.propChanged(k === 'CoordinateFrame' ? 'CFrame' : k);
      if (pose && k !== 'CFrame') i.propChanged('CFrame');
      return;
    }
    if (i.isA('ValueBase') && k === 'Value') {
      let nv = v;
      if (i.className === 'IntValue') nv = Math.trunc(n(k));
      else if (i.className === 'NumberValue') nv = n(k);
      else if (i.className === 'StringValue') nv = typeof v === 'number' ? fmtNum(v) : String(v ?? '');
      else if (i.className === 'BoolValue') nv = truthy(v);
      if (nv === i.p.Value) return;
      i.p.Value = nv;
      i.propChanged('Value');
      return;
    }
    if (i.isA('LuaSourceContainer')) {
      if (k === 'Enabled' || k === 'Disabled') {
        const disabled = k === 'Enabled' ? !truthy(v) : truthy(v);
        i.p.disabled = disabled;
        if (!disabled && !i.ran) { const c = this.runContext(i); if (c) this.runScript(i, c === 'client'); }
        return;
      }
      if (k === 'Source') I.rt("The current thread cannot write 'Source' (lacking capability Plugin)");
      if (k === 'RunContext') return;
    }
    switch (i.className) {
      case 'Model': case 'Workspace':
        if (k === 'PrimaryPart') { i.p.PrimaryPart = v instanceof RInstance ? v : undefined; return; }
        if (i.className === 'Workspace') {
          if (k === 'Gravity') { i.p.Gravity = n(k); this.sim.setGravity(i.p.Gravity); this.applyHumanoid(); return; }
          if (k === 'FallenPartsDestroyHeight') { i.p.FallenPartsDestroyHeight = n(k); return; }
          if (k === 'CurrentCamera') return;
        }
        break;
      case 'Humanoid': {
        switch (k) {
          case 'Health': this.setHealth(i, n(k)); return;
          case 'MaxHealth': i.p.MaxHealth = n(k); if (i.p.Health > i.p.MaxHealth) this.setHealth(i, i.p.MaxHealth); i.propChanged(k); return;
          case 'WalkSpeed': case 'JumpPower': case 'JumpHeight': case 'HipHeight': i.p[k] = n(k); this.applyHumanoid(); i.propChanged(k); return;
          case 'UseJumpPower': case 'AutoRotate': case 'Sit': case 'PlatformStand': i.p[k] = truthy(v); this.applyHumanoid(); i.propChanged(k); return;
          case 'DisplayName': i.p.DisplayName = String(v); return;
          case 'Jump': if (truthy(v) && i === this.humanoid) this.jumpRequest = true; return;
          case 'NameDisplayDistance': case 'HealthDisplayDistance': case 'DisplayDistanceType': case 'BreakJointsOnDeath': case 'RequiresNeck': case 'CameraOffset': case 'MaxSlopeAngle': return;
        }
        break;
      }
      case 'Players':
        if (k === 'RespawnTime') { i.p.RespawnTime = n(k); return; }
        if (k === 'CharacterAutoLoads') { i.p.CharacterAutoLoads = truthy(v); return; }
        break;
      case 'Player':
        if (k === 'Character') { i.p.Character = v; return; }
        if (k === 'Team' || k === 'TeamColor' || k === 'Neutral' || k === 'CameraMode' || k === 'CameraMaxZoomDistance' || k === 'CameraMinZoomDistance' || k === 'RespawnLocation') return;
        break;
      case 'ClickDetector':
        if (k === 'MaxActivationDistance') { i.p.MaxActivationDistance = n(k); return; }
        if (k === 'CursorIcon') return;
        break;
      case 'RemoteFunction':
        if (k === 'OnServerInvoke' || k === 'OnClientInvoke') { i.p[k] = v; return; }
        break;
      case 'BindableFunction':
        if (k === 'OnInvoke') { i.p.OnInvoke = v; return; }
        break;
      case 'Camera': case 'Lighting':
        i.p[k] = v; return;
    }
    if (INERT_CLASSES.has(i.className) || i.className === 'Lighting') { i.p[k] = v; i.propChanged(k); return; }
    this.unknownProp(i, k, I);
  }

  private unknownProp(i: RInstance, k: string, I: Interp): never {
    return I.rt(`${k} is not a valid member of ${i.className} "${i.fullName()}"`);
  }

  private pivot(i: RInstance): CFrame {
    if (i.isPart) return CFrame.fromPart(i.p.position, i.p.orientation);
    const pp = i.p.PrimaryPart as RInstance | undefined;
    if (pp && !pp.destroyed) return CFrame.fromPart(pp.p.position, pp.p.orientation);
    const parts = i.descendants().filter((d) => d.isPart);
    if (!parts.length) return new CFrame([0, 0, 0]);
    const c: Vec3 = [0, 0, 0];
    for (const p of parts) for (let k = 0; k < 3; k++) c[k] += p.p.position[k] / parts.length;
    return new CFrame(c);
  }

  private pivotTo(i: RInstance, target: CFrame, I: Interp) {
    if (i === this.character) { this.sim.teleportChar([target.p[0], target.p[1], target.p[2]]); this.syncCharacter(); return; }
    if (i.isPart) { this.setProp(i, 'CFrame', target, I); return; }
    const delta = target.mul(this.pivot(i).inverse());
    for (const p of i.descendants()) {
      if (!p.isPart) continue;
      const cf = delta.mul(CFrame.fromPart(p.p.position, p.p.orientation));
      this.setProp(p, 'CFrame', cf, I);
    }
  }

  getMember(i: RInstance, key: any, I: Interp): any {
    if (typeof key !== 'string') I.rt(`invalid key to Instance (string expected, got ${luaTypeof(key)})`);
    const v = this.readProp(i, key, I);
    if (v !== NO) return v;
    const m = this.methodFor(i, key);
    if (m) return m;
    // Events every instance has
    switch (key) {
      case 'Changed': case 'ChildAdded': case 'ChildRemoved': case 'DescendantAdded': case 'DescendantRemoving': case 'AncestryChanged': case 'Destroying': case 'AttributeChanged':
        return i.signal(key);
      case 'Touched': case 'TouchEnded':
        if (i.isPart) return i.signal(key);
        break;
      case 'Event':
        if (i.className === 'BindableEvent') return i.signal('Event');
        break;
    }
    const child = i.findChild(key);
    if (child) return child;
    if (i.className === 'DataModel') { const s = this.services.get(key); if (s) return s; }
    return I.rt(`${key} is not a valid member of ${i.className} "${i.className === 'DataModel' ? 'game' : i.fullName()}"`);
  }

  setMember(i: RInstance, key: any, v: any, I: Interp) {
    if (i.destroyed && key === 'Parent') I.rt(`The Parent property of ${i.name} is locked, current parent: NULL, new parent ${v?.name ?? 'NULL'}`);
    this.setProp(i, String(key), v, I);
  }

  private methodFor(i: RInstance, k: string): LuaFunction | undefined {
    const M = (name: string, impl: (self: RInstance, a: any[], I: Interp) => any) => this.method(name, impl);
    const str = (I: Interp, v: any, n: number, f: string) => { if (typeof v !== 'string') I.rt(`Argument ${n} missing or nil`); void f; return v as string; };
    switch (k) {
      case 'FindFirstChild': case 'findFirstChild':
        return M('FindFirstChild', (s, a, I) => [s.findChild(str(I, a[0], 1, k), truthy(a[1]))]);
      case 'FindFirstChildOfClass':
        return M(k, (s, a) => [s.children.find((c) => c.className === a[0])]);
      case 'FindFirstChildWhichIsA':
        return M(k, (s, a) => [truthy(a[1]) ? s.descendants().find((c) => c.isA(a[0])) : s.children.find((c) => c.isA(a[0]))]);
      case 'FindFirstAncestor':
        return M(k, (s, a) => { for (let c = s.parent; c; c = c.parent) if (c.name === a[0]) return [c]; return [undefined]; });
      case 'FindFirstAncestorOfClass':
        return M(k, (s, a) => { for (let c = s.parent; c; c = c.parent) if (c.className === a[0]) return [c]; return [undefined]; });
      case 'FindFirstAncestorWhichIsA':
        return M(k, (s, a) => { for (let c = s.parent; c; c = c.parent) if (c.isA(a[0])) return [c]; return [undefined]; });
      case 'FindFirstDescendant':
        return M(k, (s, a) => [s.descendants().find((c) => c.name === a[0])]);
      case 'WaitForChild': case 'waitForChild':
        return M('WaitForChild', (s, a, I) => {
          const name = str(I, a[0], 1, k);
          const now = s.findChild(name);
          if (now) return [now];
          const timeout = a[1] === undefined ? Infinity : num(I, a[1], 'timeOut');
          const warnAt = this.sched.time + 5;
          let warned = false;
          return (function* (rt: Runtime): Gen<any[]> {
            const r: any[] = yield {
              k: 'poll', until: rt.sched.time + timeout, timeoutValue: [undefined],
              check: () => {
                const c = s.findChild(name);
                if (c) return [c];
                if (!warned && timeout === Infinity && rt.sched.time >= warnAt) { warned = true; rt.opts.log(`Infinite yield possible on '${s.fullName()}:WaitForChild("${name}")'`, 'warn'); }
                return null;
              },
            };
            return r;
          })(this);
        });
      case 'GetChildren': case 'getChildren': case 'children':
        return M('GetChildren', (s) => [arr(s.children)]);
      case 'GetDescendants':
        return M(k, (s) => [arr(s.descendants())]);
      case 'IsA': case 'isA':
        return M('IsA', (s, a) => [s.isA(a[0])]);
      case 'IsDescendantOf':
        return M(k, (s, a) => [a[0] instanceof RInstance && s.isDescendantOf(a[0])]);
      case 'IsAncestorOf':
        return M(k, (s, a) => [a[0] instanceof RInstance && a[0].isDescendantOf(s)]);
      case 'Destroy': case 'destroy': case 'Remove': case 'remove':
        return M('Destroy', (s, _a, I) => { if (s.parentLocked && !s.destroyed && s.parent && (s.parent === this.game)) I.rt(`The Parent property of ${s.name} is locked`); this.destroy(s); return []; });
      case 'Clone': case 'clone':
        return M('Clone', (s) => [this.clone(s)]);
      case 'ClearAllChildren':
        return M(k, (s) => { for (const c of [...s.children]) this.destroy(c); return []; });
      case 'GetFullName':
        return M(k, (s) => [s.fullName()]);
      case 'GetAttribute':
        return M(k, (s, a) => [s.attrs.get(a[0])]);
      case 'SetAttribute':
        return M(k, (s, a) => {
          if (a[1] === undefined) s.attrs.delete(a[0]); else s.attrs.set(a[0], a[1]);
          s.fire('AttributeChanged', [a[0]]);
          s.attrSignals.get(a[0])?.fire([]);
          return [];
        });
      case 'GetAttributes':
        return M(k, (s) => { const t = new LuaTable(); for (const [kk, v] of s.attrs) t.set(kk, v); return [t]; });
      case 'GetAttributeChangedSignal':
        return M(k, (s, a) => { let sg = s.attrSignals.get(a[0]); if (!sg) { sg = new Signal(this, 'AttributeChanged'); s.attrSignals.set(a[0], sg); } return [sg]; });
      case 'GetPropertyChangedSignal':
        return M(k, (s, a, I) => {
          const prop = str(I, a[0], 1, k);
          if (this.readProp(s, prop, I) === NO && prop !== 'Parent') I.rt(`${prop} is not a valid property name.`);
          let sg = s.propSignals.get(prop);
          if (!sg) { sg = new Signal(this, prop + 'Changed'); s.propSignals.set(prop, sg); }
          return [sg];
        });
      case 'GetTags': return M(k, (s) => [arr((s.p.tags as string[] | undefined) ?? [])]);
      case 'HasTag': return M(k, (s, a) => [((s.p.tags as string[] | undefined) ?? []).includes(a[0])]);
      case 'AddTag': return M(k, (s, a) => { s.p.tags = [...new Set([...(s.p.tags ?? []), a[0]])]; return []; });
      case 'RemoveTag': return M(k, (s, a) => { s.p.tags = (s.p.tags ?? []).filter((t: string) => t !== a[0]); return []; });
    }
    // PVInstance
    if (i.isA('PVInstance')) {
      switch (k) {
        case 'GetPivot': return M(k, (s) => [this.pivot(s)]);
        case 'PivotTo': return M(k, (s, a, I) => { this.pivotTo(s, a[0], I); return []; });
      }
    }
    if (i.className === 'Model' || i.className === 'Workspace') {
      switch (k) {
        case 'MoveTo': return M(k, (s, a, I) => { const v = a[0] as Vector3; const pv = this.pivot(s); this.pivotTo(s, new CFrame(v.arr(), pv.R), I); return []; });
        case 'SetPrimaryPartCFrame': return M(k, (s, a, I) => { this.pivotTo(s, a[0], I); return []; });
        case 'GetPrimaryPartCFrame': return M(k, (s) => [this.pivot(s)]);
        case 'GetBoundingBox': case 'GetExtentsSize': return M(k, (s) => {
          const parts = s.descendants().filter((d) => d.isPart);
          const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
          for (const p of parts) for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], p.p.position[a] - p.p.size[a] / 2); hi[a] = Math.max(hi[a], p.p.position[a] + p.p.size[a] / 2); }
          const size = parts.length ? new Vector3(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) : new Vector3(0, 0, 0);
          return k === 'GetExtentsSize' ? [size] : [new CFrame(parts.length ? [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2] : [0, 0, 0]), size];
        });
        case 'BreakJoints': case 'MakeJoints': return M(k, () => []);
      }
    }
    if (i.className === 'Workspace') {
      switch (k) {
        case 'Raycast': return M(k, (_s, a, I) => {
          const o = a[0] as Vector3, d = a[1] as Vector3;
          if (!(o instanceof Vector3) || !(d instanceof Vector3)) I.rt('Unable to cast to Vector3');
          const params = a[2] instanceof RaycastParams ? a[2] : null;
          const filter = (params?.filter ?? []).filter((x: any) => x instanceof RInstance) as RInstance[];
          const include = params && (params.filterType.name === 'Include' || params.filterType.name === 'Whitelist');
          const resolve = (id: string) => (id === CHAR_ID ? this.character?.findChild('Torso') : this.byId.get(id));
          const hit = this.sim.raycast(o.arr(), d.arr(), (id) => {
            const inst = resolve(id);
            if (!inst) return true;
            if (inst.p.canQuery === false) return true;
            const listed = filter.some((f) => inst === f || inst.isDescendantOf(f));
            return include ? !listed : listed;
          });
          if (!hit) return [undefined];
          const inst = resolve(hit.id)!;
          return [{
            luaType: 'RaycastResult',
            luaIndex: (kk: any) => {
              switch (kk) {
                case 'Instance': return inst; case 'Position': return Vector3.from(hit.point); case 'Normal': return Vector3.from(hit.normal);
                case 'Distance': return hit.distance; case 'Material': return enumItem('Material', inst.p.material ?? 'Plastic');
              }
              return undefined;
            },
            luaToString: () => 'RaycastResult',
          } as LuaUserdata];
        });
        case 'GetServerTimeNow': return M(k, () => [Date.now() / 1000]);
        case 'GetRealPhysicsFPS': return M(k, () => [60]);
        case 'GetPartBoundsInRadius': case 'GetPartsInPart': case 'GetPartBoundsInBox':
          return M(k, (_s, a) => {
            // Approximate: parts whose centre lies inside the region.
            let centre: Vec3, r: number;
            if (k === 'GetPartBoundsInRadius') { centre = (a[0] as Vector3).arr(); r = Number(a[1]) || 0; }
            else if (k === 'GetPartsInPart') { const p = a[0] as RInstance; centre = p.p.position; r = Math.max(...p.p.size) / 2; }
            else { centre = (a[0] as CFrame).p; const s = a[1] as Vector3; r = Math.max(s.x, s.y, s.z) / 2; }
            const out = this.workspace.descendants().filter((d) => d.isPart && d !== a[0] && Math.hypot(d.p.position[0] - centre[0], d.p.position[1] - centre[1], d.p.position[2] - centre[2]) <= r + Math.max(...d.p.size) / 2);
            return [arr(out)];
          });
      }
    }
    if (i.isPart) {
      switch (k) {
        case 'GetMass': return M(k, (s) => [s.p.size[0] * s.p.size[1] * s.p.size[2] * 0.7]);
        case 'ApplyImpulse': return M(k, (s, a) => { this.sim.applyImpulse(s.id, (a[0] as Vector3).arr()); return []; });
        case 'ApplyAngularImpulse': case 'SetNetworkOwner': case 'SetNetworkOwnershipAuto': case 'BreakJoints': case 'MakeJoints': return M(k, () => []);
        case 'GetNetworkOwner': return M(k, () => [undefined]);
        case 'GetTouchingParts': return M(k, () => [new LuaTable()]);
        case 'GetVelocityAtPosition': return M(k, (s) => { const b = this.sim.bodies.get(s.id); return [b ? new Vector3(b.velocity.x, b.velocity.y, b.velocity.z) : new Vector3(0, 0, 0)]; });
        case 'Resize': return M(k, () => [true]);
      }
    }
    switch (i.className) {
      case 'DataModel':
        switch (k) {
          case 'GetService': case 'getService': case 'service': case 'FindService':
            return M('GetService', (_s, a, I) => {
              const s = this.getService(String(a[0]));
              if (!s && k !== 'FindService') I.rt(`'${a[0]}' is not a valid Service name`);
              return [s];
            });
          case 'IsLoaded': return M(k, () => [true]);
          case 'BindToClose': return M(k, () => []);
          case 'GetObjects': return M(k, (_s, _a, I) => I.rt('GetObjects is not available'));
        }
        if (k === 'Loaded') return undefined;
        break;
      case 'Humanoid':
        switch (k) {
          case 'TakeDamage': return M(k, (s, a, I) => { this.setHealth(s, (Number(s.p.Health) || 0) - num(I, a[0], 'amount')); return []; });
          case 'MoveTo': return M(k, (s, a) => {
            // Walk straight toward the point (no pathfinding): teleport-free nudge via MoveToFinished.
            if (s === this.humanoid && a[0] instanceof Vector3) { this.sim.teleportChar([a[0].x, a[0].y + CHAR_HALF_HEIGHT, a[0].z]); s.fire('MoveToFinished', [true]); }
            return [];
          });
          case 'ChangeState': return M(k, (s, a) => { if ((a[0] as EnumItem)?.name === 'Dead') this.setHealth(s, 0); if ((a[0] as EnumItem)?.name === 'Jumping' && s === this.humanoid) this.jumpRequest = true; return []; });
          case 'GetState': return M(k, (s) => [enumItem('HumanoidStateType', s === this.humanoid && this.died ? 'Dead' : this.sim.grounded ? 'Running' : 'Freefall')]);
          case 'SetStateEnabled': case 'Move': case 'EquipTool': case 'UnequipTools': case 'AddAccessory': case 'RemoveAccessories': case 'BuildRigFromAttachments': case 'ApplyDescription':
            return M(k, () => []);
          case 'LoadAnimation': return M(k, () => [{ luaType: 'Instance', luaIndex: (kk: any) => (['Play', 'Stop', 'AdjustSpeed', 'AdjustWeight', 'Destroy'].includes(kk) ? fn(kk, () => []) : kk === 'IsPlaying' ? false : kk === 'Stopped' || kk === 'Ended' ? new Signal(this, kk) : undefined) } as LuaUserdata]);
          case 'GetAppliedDescription': return M(k, () => [undefined]);
        }
        break;
      case 'Players':
        switch (k) {
          case 'GetPlayers': case 'getPlayers': return M('GetPlayers', () => [arr(this.player ? [this.player] : [])]);
          case 'GetPlayerFromCharacter': return M(k, (_s, a) => [a[0] && a[0] === this.character ? this.player : undefined]);
          case 'GetPlayerByUserId': return M(k, (_s, a) => [a[0] === 1 ? this.player ?? undefined : undefined]);
          case 'GetUserIdFromNameAsync': return M(k, () => [1]);
          case 'GetNameFromUserIdAsync': return M(k, () => ['Player1']);
          case 'GetUserThumbnailAsync': return M(k, () => ['', true]);
        }
        break;
      case 'Player':
        switch (k) {
          case 'LoadCharacter': return M(k, (s) => { if (s === this.player) this.loadCharacter(); return []; });
          case 'Kick': return M(k, (_s, a) => { const msg = a[0] === undefined ? 'You have been kicked from the game' : String(a[0]); this.opts.log(`Kicked: ${msg}`, 'warn'); this.opts.onKick?.(msg); return []; });
          case 'GetMouse': return M(k, () => [{ luaType: 'Instance', luaIndex: (kk: any) => (kk === 'Hit' ? new CFrame([0, 0, 0]) : kk === 'Target' ? undefined : ['Button1Down', 'Button1Up', 'Move', 'KeyDown'].includes(kk) ? new Signal(this, kk) : kk === 'X' || kk === 'Y' ? 0 : undefined) } as LuaUserdata]);
          case 'IsInGroup': return M(k, () => [false]);
          case 'GetRankInGroup': return M(k, () => [0]);
          case 'GetRoleInGroup': return M(k, () => ['Guest']);
          case 'HasAppearanceLoaded': return M(k, () => [true]);
          case 'DistanceFromCharacter': return M(k, (_s, a) => { const c = this.sim.charPosition(); const v = a[0] as Vector3; return [Math.hypot(c[0] - v.x, c[1] - v.y, c[2] - v.z)]; });
        }
        break;
      case 'RemoteEvent': case 'UnreliableRemoteEvent':
        switch (k) {
          case 'FireServer': return M(k, (s, a) => { s.fire('OnServerEvent', [this.player ?? undefined, ...a]); return []; });
          case 'FireClient': return M(k, (s, a) => { if (a[0] === this.player) s.fire('OnClientEvent', a.slice(1)); return []; });
          case 'FireAllClients': return M(k, (s, a) => { if (this.player) s.fire('OnClientEvent', a); return []; });
        }
        break;
      case 'RemoteFunction':
        switch (k) {
          case 'InvokeServer': return M(k, (s, a, I) => {
            const cb = s.p.OnServerInvoke;
            if (!cb) I.rt('OnServerInvoke is not set');
            return I.call(cb, [this.player ?? undefined, ...a]);
          });
          case 'InvokeClient': return M(k, (s, a, I) => {
            const cb = s.p.OnClientInvoke;
            if (!cb) I.rt('OnClientInvoke is not set');
            return I.call(cb, a.slice(1));
          });
        }
        break;
      case 'BindableEvent':
        if (k === 'Fire') return M(k, (s, a) => { s.fire('Event', a); return []; });
        break;
      case 'BindableFunction':
        if (k === 'Invoke') return M(k, (s, a, I) => { if (!s.p.OnInvoke) I.rt('OnInvoke is not set'); return I.call(s.p.OnInvoke, a); });
        break;
      case 'TweenService':
        if (k === 'Create') return M(k, (_s, a, I) => {
          if (!(a[0] instanceof RInstance)) I.rt('Unable to cast value to Object');
          if (!(a[1] instanceof TweenInfo)) I.rt('Unable to cast value to TweenInfo');
          if (!(a[2] instanceof LuaTable)) I.rt('Unable to cast to Dictionary');
          return [this.makeTween(a[0], a[1], a[2], I)];
        });
        if (k === 'GetValue') return M(k, (_s, a) => [ease((a[1] as EnumItem).name, (a[2] as EnumItem).name, Number(a[0]))]);
        break;
      case 'Debris':
        if (k === 'AddItem' || k === 'addItem') return M('AddItem', (_s, a) => {
          const inst = a[0];
          const life = a[1] === undefined ? 10 : Number(a[1]) || 0;
          if (inst instanceof RInstance) this.timers.push({ at: this.sched.time + life, run: () => this.destroy(inst) });
          return [];
        });
        break;
      case 'RunService':
        switch (k) {
          case 'IsServer': return M(k, (_s, _a, I) => [!(I.cur && this.ctx.get(I.cur.env)?.client)]);
          case 'IsClient': return M(k, (_s, _a, I) => [!!(I.cur && this.ctx.get(I.cur.env)?.client)]);
          case 'IsStudio': case 'IsRunning': return M(k, () => [true]);
          case 'IsRunMode': return M(k, () => [this.opts.playMode === 'run']);
          case 'IsEdit': return M(k, () => [false]);
          case 'BindToRenderStep': return M(k, (s, a, I) => { if (a[2] instanceof LuaFunction) s.signal('RenderStepped').connect(a[2], I.cur?.env); return []; });
          case 'UnbindFromRenderStep': return M(k, () => []);
        }
        break;
      case 'HttpService':
        switch (k) {
          case 'GenerateGUID': return M(k, (_s, a) => { const g = 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => { const r = (Math.random() * 16) | 0; return (c === 'x' ? r : (r & 3) | 8).toString(16); }).toUpperCase(); return [a[0] === false ? g : `{${g}}`]; });
          case 'JSONEncode': return M(k, (_s, a, I) => [JSON.stringify(toJson(a[0], I))]);
          case 'JSONDecode': return M(k, (_s, a, I) => { try { return [fromJson(JSON.parse(String(a[0])))]; } catch { return I.rt("Can't parse JSON"); } });
          case 'GetAsync': case 'PostAsync': case 'RequestAsync': return M(k, (_s, _a, I) => I.rt('HTTP requests are not enabled'));
        }
        break;
      case 'CollectionService':
        switch (k) {
          case 'GetTagged': return M(k, (_s, a) => [arr(this.game.descendants().filter((d) => ((d.p.tags as string[] | undefined) ?? []).includes(a[0])))]);
          case 'AddTag': return M(k, (_s, a) => { const d = a[0] as RInstance; d.p.tags = [...new Set([...(d.p.tags ?? []), a[1]])]; return []; });
          case 'RemoveTag': return M(k, (_s, a) => { const d = a[0] as RInstance; d.p.tags = (d.p.tags ?? []).filter((t: string) => t !== a[1]); return []; });
          case 'HasTag': return M(k, (_s, a) => [((a[0] as RInstance).p.tags ?? []).includes(a[1])]);
          case 'GetInstanceAddedSignal': case 'GetInstanceRemovedSignal': return M(k, () => [new Signal(this, k)]);
        }
        break;
      case 'DataStoreService':
        if (k === 'GetDataStore' || k === 'GetOrderedDataStore' || k === 'GetGlobalDataStore') return M(k, () => [memoryDataStore(this)]);
        break;
      case 'StarterGui':
        if (k === 'SetCoreGuiEnabled' || k === 'SetCore') return M(k, () => []);
        if (k === 'GetCoreGuiEnabled') return M(k, () => [true]);
        break;
      case 'ContextActionService':
        if (k === 'BindAction' || k === 'UnbindAction' || k === 'SetTitle' || k === 'SetPosition') return M(k, () => []);
        break;
      case 'MarketplaceService':
        if (k === 'UserOwnsGamePassAsync' || k === 'PlayerOwnsAsset') return M(k, () => [false]);
        if (k === 'PromptGamePassPurchase' || k === 'PromptProductPurchase' || k === 'PromptPurchase') return M(k, () => { this.opts.log('Purchases are not available in Play test', 'warn'); return []; });
        break;
      case 'PhysicsService':
        if (['RegisterCollisionGroup', 'CollisionGroupSetCollidable', 'CreateCollisionGroup', 'SetPartCollisionGroup'].includes(k)) return M(k, () => []);
        break;
      case 'UserInputService':
        if (k === 'GetMouseLocation') return M(k, () => [{ luaType: 'Vector2', luaIndex: () => 0 } as LuaUserdata]);
        if (k === 'IsKeyDown' || k === 'IsMouseButtonPressed') return M(k, () => [false]);
        break;
    }
    if (INERT_CLASSES.has(i.className)) {
      if (['Play', 'Stop', 'Pause', 'Resume', 'Emit', 'Clear', 'Activate', 'Deactivate'].includes(k)) return M(k, () => []);
    }
    return undefined;
  }
}

const NO = Symbol('no-prop');

function arr(items: any[]): LuaTable {
  const t = new LuaTable();
  items.forEach((v, i) => t.set(i + 1, v));
  return t;
}

function valueText(v: any): string {
  if (typeof v === 'number') return fmtNum(v);
  if (typeof v === 'boolean') return String(v);
  if (typeof v === 'string') return v;
  if (isUserdata(v)) return v.luaToString ? v.luaToString() : v.luaType;
  return '';
}

function quatToOrientation(q: [number, number, number, number]): Vec3 {
  const [x, y, z, w] = q;
  const m = [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w), 2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w), 2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)];
  return new CFrame([0, 0, 0], m).orientation();
}

function toJson(v: any, I: Interp): any {
  if (v instanceof LuaTable) {
    if (v.arr.length && v.hash.size === 0) return v.arr.map((x) => toJson(x, I));
    const o: Record<string, any> = {};
    for (const k of v.keys()) o[String(k)] = toJson(v.get(k), I);
    return o;
  }
  if (typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean') return v;
  if (v === undefined) return null;
  return I.tostr(v);
}
function fromJson(v: any): any {
  if (Array.isArray(v)) return arr(v.map(fromJson));
  if (v && typeof v === 'object') { const t = new LuaTable(); for (const k of Object.keys(v)) t.set(k, fromJson(v[k])); return t; }
  return v === null ? undefined : v;
}

/** DataStores in Play test: an in-memory store for the session (nothing is saved). */
const memoryStores = new Map<string, Map<string, any>>();
function memoryDataStore(rt: Runtime): LuaUserdata {
  rt.warnOnce('DataStoreService', 'Play test uses a temporary in-memory DataStore; nothing is saved');
  const data = memoryStores.get('default') ?? new Map<string, any>();
  memoryStores.set('default', data);
  return {
    luaType: 'Instance',
    luaIndex: (k: any) => {
      switch (k) {
        case 'GetAsync': return fn(k, (a) => [data.get(String(a[1]))]);
        case 'SetAsync': return fn(k, (a) => { data.set(String(a[1]), a[2]); return []; });
        case 'RemoveAsync': return fn(k, (a) => { const v = data.get(String(a[1])); data.delete(String(a[1])); return [v]; });
        case 'IncrementAsync': return fn(k, (a) => { const v = (Number(data.get(String(a[1]))) || 0) + (Number(a[2]) || 1); data.set(String(a[1]), v); return [v]; });
        case 'UpdateAsync': return fn(k, (a, I) => (function* (): Gen<any[]> { const r = yield* I.call(a[2], [data.get(String(a[1]))]); data.set(String(a[1]), r[0]); return [r[0]]; })());
      }
      return undefined;
    },
  };
}

export { Vector3, CFrame, Color3 };
