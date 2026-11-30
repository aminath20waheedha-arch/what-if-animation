/**
 * Thread scheduler (Roblox's task scheduler, simplified): runs a thread until it yields, then
 * parks it until its wait time passes, its event fires, its poll succeeds, or the next frame
 * (task.defer). `step(dt)` is called once per frame by the play runtime.
 */
import { Interp, LuaError, LuaFunction, LuaTable, LuaThread, YieldReq } from './interp';

interface Waiting { th: LuaThread; at: number; start: number }
interface Polling { th: LuaThread; check: () => any[] | null; until: number; timeoutValue?: any[] }

export class Scheduler {
  time = 0;
  private waiting: Waiting[] = [];
  private polls: Polling[] = [];
  private deferred: { th: LuaThread; args: any[] }[] = [];
  stopped = false;
  /** Threads of destroyed scripts stop, like in Roblox. */
  isAlive?: (th: LuaThread) => boolean;

  constructor(public I: Interp, public onError: (msg: string, th: LuaThread) => void) {}

  /** Create a thread for `fn` and run it right away (task.spawn semantics). */
  spawn(fn: LuaFunction, args: any[], env: LuaTable, name: string): LuaThread {
    const th = new LuaThread(fn, name, env);
    th.chunk = fn.body?.chunk ?? name;
    this.resume(th, args);
    return th;
  }

  /** Create a thread that starts next frame (task.defer). */
  defer(fn: LuaFunction, args: any[], env: LuaTable, name: string): LuaThread {
    const th = new LuaThread(fn, name, env);
    th.chunk = fn.body?.chunk ?? name;
    this.deferred.push({ th, args });
    return th;
  }

  delay(th: LuaThread, seconds: number) {
    this.waiting.push({ th, at: this.time + Math.max(0, seconds), start: this.time });
  }

  /** Resume a suspended thread with `args`. Runs until the next yield or the end. */
  resume(th: LuaThread, args: any[]) {
    if (this.stopped || th.status === 'dead' || th.cancelled) return;
    if (this.isAlive && !this.isAlive(th)) { th.status = 'dead'; return; }
    const I = this.I;
    const prev = I.cur;
    I.cur = th;
    I.steps = 0;
    th.status = 'running';
    let r: IteratorResult<YieldReq, any[]>;
    try {
      if (!th.gen) {
        th.gen = I.call(th.fn, args);
        r = th.gen.next();
      } else r = th.gen.next(args);
    } catch (e) {
      th.status = 'dead';
      I.cur = prev;
      this.report(e, th);
      return;
    }
    I.cur = prev;
    if (r.done) { th.status = 'dead'; return; }
    th.status = 'suspended';
    this.park(th, r.value);
  }

  park(th: LuaThread, req: YieldReq) {
    switch (req.k) {
      case 'wait': this.waiting.push({ th, at: this.time + Math.max(0, req.t), start: this.time }); break;
      case 'defer': this.deferred.push({ th, args: [] }); break;
      case 'signal': req.sig.once((args) => this.resume(th, args)); break;
      case 'poll': this.polls.push({ th, check: req.check, until: req.until, timeoutValue: req.timeoutValue }); break;
      case 'co': /* a coroutine yielded with nobody resuming it: stays suspended */ break;
    }
  }

  cancel(th: LuaThread) {
    th.cancelled = true;
    th.status = 'dead';
    this.waiting = this.waiting.filter((w) => w.th !== th);
    this.polls = this.polls.filter((w) => w.th !== th);
    this.deferred = this.deferred.filter((w) => w.th !== th);
  }

  report(e: unknown, th: LuaThread) {
    let msg: string;
    if (e instanceof LuaError) msg = typeof e.value === 'string' ? e.value : this.I.tostr(e.value);
    else if (e instanceof Error) msg = e.message;
    else msg = String(e);
    this.onError(msg, th);
  }

  step(dt: number) {
    if (this.stopped) return;
    this.time += dt;
    const now = this.time;
    if (this.deferred.length) {
      const d = this.deferred;
      this.deferred = [];
      for (const { th, args } of d) this.resume(th, args);
    }
    if (this.waiting.length) {
      const due = this.waiting.filter((w) => w.at <= now);
      if (due.length) {
        this.waiting = this.waiting.filter((w) => w.at > now);
        due.sort((a, b) => a.at - b.at);
        for (const w of due) this.resume(w.th, [now - w.start, now]);
      }
    }
    if (this.polls.length) {
      const keep: Polling[] = [];
      const run: { p: Polling; v: any[] }[] = [];
      for (const p of this.polls) {
        const v = p.check();
        if (v) run.push({ p, v });
        else if (now >= p.until) run.push({ p, v: p.timeoutValue ?? [] });
        else keep.push(p);
      }
      this.polls = keep;
      for (const { p, v } of run) this.resume(p.th, v);
    }
  }

  get pending() { return this.waiting.length + this.polls.length + this.deferred.length; }
}
