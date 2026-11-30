/** RBXScriptSignal / RBXScriptConnection. Handlers run as new threads (immediate mode). */
import { Interp, LuaFunction, LuaTable, LuaUserdata, YieldReq } from '../lua/interp';
import { fn } from '../lua/stdlib';

export interface SignalHost {
  I: Interp;
  /** Run a handler in a new thread. */
  spawnHandler(f: LuaFunction, args: any[], env: LuaTable | undefined, name: string): void;
  envAlive(env: LuaTable | undefined): boolean;
}

export class Connection implements LuaUserdata {
  luaType = 'RBXScriptConnection';
  connected = true;
  constructor(public sig: Signal, public f: LuaFunction, public env: LuaTable | undefined, public once: boolean) {}
  disconnect() {
    if (!this.connected) return;
    this.connected = false;
    this.sig.conns = this.sig.conns.filter((c) => c !== this);
  }
  luaIndex(k: any, I: Interp) {
    if (k === 'Connected') return this.connected;
    if (k === 'Disconnect' || k === 'disconnect') return fn('Disconnect', () => { this.disconnect(); return []; });
    return I.rt(`${String(k)} is not a valid member of RBXScriptConnection`);
  }
  luaToString() { return 'Connection'; }
}

export class Signal implements LuaUserdata {
  luaType = 'RBXScriptSignal';
  conns: Connection[] = [];
  private waiters: ((args: any[]) => void)[] = [];
  constructor(public host: SignalHost, public name: string) {}

  get hasListeners() { return this.conns.length > 0 || this.waiters.length > 0; }

  connect(f: LuaFunction, env: LuaTable | undefined, once = false) {
    const c = new Connection(this, f, env, once);
    this.conns.push(c);
    return c;
  }
  /** JS-side one-shot listener (used by :Wait()). */
  once(cb: (args: any[]) => void) { this.waiters.push(cb); }

  fire(args: any[]) {
    const w = this.waiters;
    this.waiters = [];
    for (const c of [...this.conns]) {
      if (!c.connected) continue;
      if (!this.host.envAlive(c.env)) { c.disconnect(); continue; }
      if (c.once) c.disconnect();
      this.host.spawnHandler(c.f, args, c.env, this.name);
    }
    for (const cb of w) cb(args);
  }

  disconnectAll() { for (const c of [...this.conns]) c.disconnect(); this.waiters = []; }

  luaIndex(k: any, I: Interp) {
    const check = (f: any) => {
      if (!(f instanceof LuaFunction)) I.rt(`Attempt to connect failed: Passed value is not a function`);
      return f as LuaFunction;
    };
    switch (k) {
      case 'Connect': case 'connect': case 'ConnectParallel':
        return fn('Connect', (a) => [this.connect(check(a[1]), I.cur?.env)]);
      case 'Once':
        return fn('Once', (a) => [this.connect(check(a[1]), I.cur?.env, true)]);
      case 'Wait': case 'wait':
        return fn('Wait', () => (function* (self: Signal): Generator<YieldReq, any[], any> {
          const r: any[] = yield { k: 'signal', sig: { once: (cb: (args: any[]) => void) => self.once(cb) } };
          return r ?? [];
        })(this));
    }
    return I.rt(`${String(k)} is not a valid member of RBXScriptSignal`);
  }
  luaToString() { return `Signal ${this.name}`; }
}
