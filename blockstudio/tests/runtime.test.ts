import { describe, expect, it } from 'vitest';
import { Instance, World, insert, makeObject, makePart, starterWorld } from '../src/model';
import { Sim } from '../src/physics';
import { Runtime } from '../src/runtime/runtime';

function scriptIn(w: World, cls: 'Script' | 'LocalScript' | 'ModuleScript', parent: string, source: string, name?: string): World {
  const s = makeObject(cls, parent, name);
  s.source = source;
  return insert(w, s);
}

function play(w: World, seconds: number, mode: 'test' | 'run' = 'test') {
  const out: string[] = [];
  const sim = new Sim(w, mode === 'run' ? { noCharacter: true } : {});
  const rt = new Runtime(w, sim, { playMode: mode, log: (t, l) => out.push(l === 'info' ? t.replace(/  -  .*$/, '') : `[${l}] ${t}`) });
  rt.start();
  const dt = 1 / 60;
  for (let t = 0; t < seconds; t += dt) {
    sim.update(dt, { move: [0, 0], jump: rt.consumeJump() });
    rt.step(dt);
  }
  return { out, rt, sim };
}

describe('runtime', () => {
  it('runs server scripts with print, parts and Instance.new', () => {
    let w = starterWorld();
    w = scriptIn(w, 'Script', 'ServerScriptService', `
      print("Hello world!")
      local p = Instance.new("Part")
      p.Name = "Made"
      p.Anchored = true
      p.Position = Vector3.new(0, 10, 0)
      p.BrickColor = BrickColor.new("Bright red")
      p.Parent = workspace
      print(workspace:FindFirstChild("Made").Position, #workspace:GetChildren() >= 4)
      print(game:GetService("Workspace") == workspace, workspace.Baseplate.Anchored)
    `);
    const { out, rt, sim } = play(w, 0.1);
    expect(out.slice(0, 3)).toEqual(['Hello world!', '0, 10, 0 true', 'true true']);
    const made = [...rt.byId.values()].find((i) => i.name === 'Made')!;
    expect(sim.bodies.has(made.id)).toBe(true);
    expect(rt.snapshot().world.byId[made.id].props!.color).toBe('#c4281c');
  });

  it('kill brick: Touched -> Humanoid.Health = 0 -> Died', () => {
    let w = starterWorld();
    const brick = makePart('Block', 'Workspace', { position: [0, 1.1, 0], size: [12, 0.2, 12], anchored: true, canCollide: false });
    brick.name = 'KillBrick';
    w = insert(w, brick);
    w = scriptIn(w, 'Script', brick.id, `
      script.Parent.Touched:Connect(function(hit)
        local h = hit.Parent:FindFirstChild("Humanoid")
        if h and h.Health > 0 then h.Health = 0 print("killed " .. hit.Parent.Name) end
      end)
    `);
    w = scriptIn(w, 'Script', 'ServerScriptService', `
      game.Players.PlayerAdded:Connect(function(plr)
        plr.CharacterAdded:Connect(function(char)
          char:WaitForChild("Humanoid").Died:Connect(function() print("died") end)
        end)
      end)
    `);
    const { out } = play(w, 2);
    expect(out).toContain('killed Player1');
    expect(out).toContain('died');
  });

  it('leaderstats, ModuleScript require, RemoteEvent client -> server', () => {
    let w = starterWorld();
    w = scriptIn(w, 'ModuleScript', 'ReplicatedStorage', `
      local M = {}
      M.bonus = 5
      function M.add(a, b) return a + b + M.bonus end
      return M
    `, 'Util');
    const re = makeObject('RemoteEvent', 'ReplicatedStorage', 'Give');
    w = insert(w, re);
    w = scriptIn(w, 'Script', 'ServerScriptService', `
      local Util = require(game.ReplicatedStorage.Util)
      game.Players.PlayerAdded:Connect(function(plr)
        local ls = Instance.new("Folder")
        ls.Name = "leaderstats"
        ls.Parent = plr
        local coins = Instance.new("IntValue")
        coins.Name = "Coins"
        coins.Value = Util.add(1, 2)
        coins.Parent = ls
      end)
      game.ReplicatedStorage.Give.OnServerEvent:Connect(function(plr, amount)
        plr.leaderstats.Coins.Value += amount
        print("server got", amount, "from", plr.Name)
      end)
    `);
    w = scriptIn(w, 'LocalScript', 'StarterPlayerScripts', `
      local plr = game:GetService("Players").LocalPlayer
      print("client", plr.Name, game:GetService("RunService"):IsClient())
      task.wait(0.2)
      game.ReplicatedStorage:WaitForChild("Give"):FireServer(10)
    `);
    const { out, rt } = play(w, 1);
    expect(out).toContain('client Player1 true');
    expect(out).toContain('server got 10 from Player1');
    expect(rt.leaderstats()).toEqual([{ name: 'Coins', value: '18' }]);
  });

  it('TweenService moves an anchored part; errors are reported with the script path', () => {
    let w = starterWorld();
    const p = makePart('Block', 'Workspace', { position: [0, 5, 0], anchored: true });
    p.name = 'Door';
    w = insert(w, p);
    w = scriptIn(w, 'Script', 'Workspace', `
      local TS = game:GetService("TweenService")
      local door = workspace.Door
      local tw = TS:Create(door, TweenInfo.new(0.5, Enum.EasingStyle.Linear), {Position = Vector3.new(10, 5, 0), Transparency = 0.5})
      tw:Play()
      tw.Completed:Wait()
      print("done", door.Position.X, door.Transparency)
      workspace.Nope.Value = 1
    `);
    const { out } = play(w, 1);
    expect(out).toContain('done 10 0.5');
    expect(out.find((l) => l.startsWith('[error]'))).toMatch(/Workspace\.Script:8: Nope is not a valid member of Workspace "Workspace"/);
  });

  it('Run mode has no player; unanchored parts fall and report their position', () => {
    let w = starterWorld();
    const p = makePart('Block', 'Workspace', { position: [20, 30, 0], anchored: false });
    p.name = 'Faller';
    w = insert(w, p);
    w = scriptIn(w, 'Script', 'Workspace', `
      task.wait(1.5)
      print(#game.Players:GetPlayers(), math.abs(workspace.Faller.Position.Y - 0.5) < 0.2)
    `);
    const { out } = play(w, 2, 'run');
    expect(out).toContain('0 true');
  });
});
