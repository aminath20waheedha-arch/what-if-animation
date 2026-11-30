# Template place

The Roblox place that BlockStudio worlds are published into. The place holds scripts only. The
world itself comes from a DataStore when each server starts.

## Build
- With Rojo: `rojo build default.project.json -o BlockStudioTemplate.rbxlx`. Or paste
  `src/ServerScriptService/WorldLoader.server.luau` into a Script in ServerScriptService in Studio.
- Game Settings → Security → enable **Studio Access to API Services** to test the loader in Studio.
- Set the `WorldId` attribute on the WorldLoader script to the id you publish from the app.
- Publish the place once from Studio, or with the Worker's `/place` route.

## Contract with game scripts (out of scope here)
The loader sets `workspace:GetAttribute("BlockStudioLoaded")` and fires
`ServerStorage.BlockStudioWorldLoaded`. The futsal layout uses these names:

| Path | Purpose |
|---|---|
| `Workspace.Lobby.SpawnLocation`, `Workspace.Lobby.QueuePad` | lobby spawn and queue trigger |
| `Workspace.DuelPods.Pod1..Pod6.{PadA,PadB,MiniGoalA,MiniGoalB}` | 1v1 duel arenas |
| `Workspace.Pitch.{GoalA,GoalB}.GoalZone` | invisible, non-colliding goal triggers |
| `Workspace.Pitch.Ball` | unanchored ball |

Queues, matches and scoring belong in the template place's own scripts.

## Limits (Roblox docs, read 2026-11-30)
- A value is at most 4,194,304 characters of serialized JSON. Larger worlds are split into chunks.
- Per-server read budget is 60 + 40 × players per minute. The loader does `1 + chunkCount` reads
  at start-up and retries with backoff.
