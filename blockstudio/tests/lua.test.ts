import { describe, expect, it } from 'vitest';
import { Interp, chunkFunction } from '../src/lua/interp';
import { parse } from '../src/lua/parser';
import { Scheduler } from '../src/lua/scheduler';
import { installStdlib } from '../src/lua/stdlib';

function run(src: string, frames = 0) {
  const out: string[] = [];
  const I = new Interp({ print: (t, l) => out.push(l === 'info' ? t : `[${l}] ${t}`) });
  const sched = new Scheduler(I, (msg) => out.push(`[error] ${msg}`));
  installStdlib(I, { sched, now: () => sched.time });
  const f = chunkFunction(parse(src, 'Script'));
  sched.spawn(f, [], I.globals, 'Script');
  for (let i = 0; i < frames; i++) sched.step(1 / 60);
  return out;
}

describe('luau interpreter', () => {
  it('basics', () => {
    expect(run(`
      local x = 1 + 2 * 3
      print(x, 10 / 4, 7 // 2, -7 % 3, 2 ^ 10, "a" .. 1 .. "b")
      local t = {1, 2, 3, n = "x"}
      print(#t, t.n, t[2])
      local s = 0
      for i = 1, 10 do if i % 2 == 0 then continue end s += i end
      print(s)
      local function fib(n) if n < 2 then return n end return fib(n-1) + fib(n-2) end
      print(fib(15))
      print(if x > 5 then "big" else "small", \`x is {x}\`)
      print(type(nil), typeof(print), tostring(1/0), 0.1 + 0.2, 1e20, 3.0)
    `)).toEqual(['7 2.5 3 2 1024 a1b', '3 x 2', '25', '610', 'big x is 7', 'nil function inf 0.3 1e+20 3']);
  });
  it('closures, varargs, multiple returns', () => {
    expect(run(`
      local function counter() local c = 0 return function() c += 1 return c end end
      local a = counter(); a(); print(a())
      local function mr() return 1, 2, 3 end
      local x, y, z = mr()
      print(x, y, z, select('#', mr()), select(2, mr()))
      local function va(...) local t = {...} return #t, ... end
      print(va(4, 5, 6))
      local fs = {}
      for i = 1, 3 do fs[i] = function() return i end end
      print(fs[1](), fs[3]())
    `)).toEqual(['2', '1 2 3 3 2 3', '3 4 5 6', '1 3']);
  });
  it('metatables and OOP', () => {
    expect(run(`
      local Animal = {}
      Animal.__index = Animal
      function Animal.new(name: string): Animal return setmetatable({name = name}, Animal) end
      function Animal:speak() return self.name .. " speaks" end
      local d = Animal.new("Rex")
      print(d:speak())
      local V = setmetatable({}, {__add = function(a, b) return "added" end, __tostring = function() return "V!" end, __call = function(self, x) return x * 2 end})
      print(V + V, tostring(V), V(21))
      type Foo = { a: number, b: string? }
      local q: Foo = { a = 1 }
      print(q.a :: number)
    `)).toEqual(['Rex speaks', 'added V! 42', '1']);
  });
  it('string library and patterns', () => {
    expect(run(`
      print(("Hello"):upper(), string.rep("ab", 3, "-"), ("abc"):sub(-2), ("hello world"):find("o w"))
      print(string.format("%d %5.2f %s %x %q", 42, 3.14159, "hi", 255, "a\\"b"))
      print(("key=value"):match("(%w+)=(%w+)"))
      print(("hello world"):gsub("o", "0"))
      local words = {}
      for w in ("one two three"):gmatch("%a+") do table.insert(words, w) end
      print(table.concat(words, ","), #("a,b,c"):split(","))
      print(("  trim  "):match("^%s*(.-)%s*$") .. "|")
    `)).toEqual(['HELLO ab-ab-ab bc 5 7', '42  3.14 hi ff "a\\"b"', 'key value', 'hell0 w0rld 2', 'one,two,three 3', 'trim|']);
  });
  it('table library, pcall, errors', () => {
    expect(run(`
      local t = {5, 2, 8, 1}
      table.sort(t) print(table.concat(t, " "))
      table.sort(t, function(a, b) return a > b end) print(table.concat(t, " "))
      print(table.remove(t, 1), #t, table.find(t, 2))
      print(pcall(function() error("boom") end))
      print(pcall(function() local x = nil; return x.y end))
      print(math.clamp(15, 0, 10), math.max(1, 9, 3), math.floor(-2.5), math.round(2.5))
      local ok, e = pcall(error, {code = 1})
      print(ok, e.code)
      undefinedFn()
    `)).toEqual(['1 2 5 8', '8 5 2 1', '8 3 2', "false Script:6: boom", "false Script:7: attempt to index nil with 'y'", '10 9 -3 3', 'false 1', "[error] Script:11: attempt to call a nil value (global 'undefinedFn')"]);
  });
  it('wait, task, coroutines', () => {
    const out = run(`
      task.spawn(function() task.wait(0.1) print("later") end)
      print("first")
      local co = coroutine.create(function(a) local b = coroutine.yield(a + 1) print("got", b) return "done" end)
      print(coroutine.resume(co, 1))
      print(coroutine.resume(co, 5))
      print(coroutine.status(co))
      task.delay(0.05, function(x) print("delayed", x) end, "arg")
      local gen = coroutine.wrap(function() for i = 1, 3 do coroutine.yield(i) end end)
      print(gen(), gen(), gen())
      wait(0.2)
      print("end")
    `, 30);
    expect(out).toEqual(['first', 'true 2', 'got 5', 'true done', 'dead', '1 2 3', 'delayed arg', 'later', 'end']);
  });
  it('times out runaway loops instead of freezing', () => {
    const out = run(`while true do end`);
    expect(out[0]).toMatch(/timeout/);
  });
  it('reports syntax errors', () => {
    expect(() => parse('local x = = 2', 'S')).toThrow(/S:1:/);
    expect(() => parse('if x then', 'S')).toThrow(/Expected 'end'/);
  });
});
