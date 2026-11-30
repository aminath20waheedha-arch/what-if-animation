# BlockStudio

A touch-first 3D world editor for phones, with the workflow of a desktop block-game studio
(ribbon, Explorer, Properties, Toolbox, Output, Move/Scale/Rotate handles, Play test). It
publishes worlds to Roblox through Open Cloud. Built with Expo SDK 58, React Native 0.88,
three.js (react-three-fiber) and cannon-es.

> **Vanilla icons are personal-use only. Do not publish or share this app with them included.**

## Setup
```bash
cd blockstudio
npm install
npx expo start          # open in Expo Go on your phone
npm test                # unit tests (vitest)
npm run typecheck
```

### Icons
The app ships with Lucide icons. To use the Vanilla 3 pack (dphfox.itch.io, personal use):
1. Download the zip yourself and unzip it into `assets/icons-local/`. That folder is gitignored.
   Never commit it, not even to a private repo.
2. `npm run icons:inspect` shows what the files are (individual PNGs or sprite sheets).
3. Sprite sheets: `node scripts/vanilla-icons.mjs slice <sheet.png> <cellPx> [gap] [margin] <names.txt>`.
4. `npm run icons:map` writes `assets/icons-local/manifest.js`. Fix misses in `assets/icons-local/map.json`.
5. `npx expo start -c`.

While the icons are present, don't use cloud builds (EAS/Expo Build uploads the project) or share
the bundle. Use Expo Go from your own machine, or a local `npx expo run:android|ios`.
`npm run icons:clear` switches back to Lucide.

### Publishing
See `backend/worker/README.md` (Cloudflare Worker that holds the Open Cloud key) and
`roblox/README.md` (template place and loader). In the app: Test → Publish, then enter the Worker
URL, the publish token and a world id.

## Architecture
| File | Role |
|---|---|
| `src/model.ts` | Instance tree (services, Part/SpawnLocation/Model/Folder), Roblox-order orientation math |
| `src/journal.ts` | Event-sourced journal: `Op {id, tx, type, targetId, before, after, time}`. Undo/redo, replay, compaction, save/load, v1 migration |
| `src/edits.ts` | Editor actions → journal drafts (delete subtree, group, ungroup, copy/paste, duplicate, translate) |
| `src/store.ts` | zustand state: journal, derived world, selection, tool, snap, panels, output, live drag preview |
| `src/persist.ts` | Journal file in the document directory (atomic write), legacy AsyncStorage import |
| `src/gizmo.ts` | Pure handle math: ray/axis, ray/plane, angles, snapping, drag → drafts |
| `src/render.ts` | Instanced batching by shape × material × opacity × 128-stud cell |
| `src/Viewport.tsx` | Canvas, instanced parts, selection boxes, handles, gestures, play scene |
| `src/physics.ts` | cannon-es simulation and character controller (see `docs/CALIBRATION.md`) |
| `src/Ribbon.tsx`, `src/Panels.tsx`, `src/Controls.tsx`, `src/WorldSheet.tsx` | UI |
| `src/icons.ts` | The only icon entry point (Vanilla when mapped, else Lucide) |
| `src/prefabs.ts` | Toolbox prefabs, including the futsal acceptance layout |
| `src/exporter.ts` | World JSON export, DataStore chunking and keys |
| `backend/worker/` | Open Cloud publishing Worker |
| `roblox/` | Template place loader (Luau) |
| `docs/PLAN.md` | Build plan and self-review |

## Start page and projects
The app opens on a start page like the desktop one: **New File**, Home / Experiences /
Templates / Archive, a **My Recent Experiences** row (isometric thumbnails, ⋮ menu: open,
rename, duplicate, archive, delete), and **Open a Template** (Baseplate, Classic Baseplate,
Flat Terrain). Each experience is its own journal file. FILE → Home saves and goes back.
Saves from earlier versions are imported once as "My World".

## Web preview
`npx expo start --web` runs the same UI in a browser for quick checks. Storage falls back to
localStorage there. Native is still the target.

## Gestures
- Edit: tap a part to select it (parts inside a Model select the Model). Turn on **Multi** to add
  to the selection. One finger orbits, pinch zooms, two fingers pan.
- Tools: Move (arrows), Scale (balls on each face; the opposite face stays fixed), Rotate (rings
  with a ball handle each). Handles keep a constant size on screen (~70 px) and have larger
  invisible hit spheres. Snap steps are 0.25/1/4 studs and 5/15/45/90°.
- Play: thumbstick bottom-left, Jump bottom-right, drag anywhere else to turn the camera.

## Status
**Works and is covered by tests (49 tests):** journal (undo/redo/replay/compaction/persistence
round-trip/v1 migration), edits (group/ungroup/copy/paste/duplicate/delete subtree), gizmo math,
physics calibration (gravity, jump apex, walk speed, sleeping, respawn), exporter/chunking/
reassembly, Worker request shape (mocked fetch), Vanilla mapping helpers, futsal layout contents.

**Builds:** `tsc` clean, `expo-doctor` 20/20, `expo export` for Android and iOS (Hermes bytecode).

**Not tested (no device or Roblox account available here):**
- On-device rendering, touch feel, handle hit-testing and real fps. The code compiles and bundles,
  but nobody has looked at it on a phone yet.
- Live Open Cloud calls and the Luau loader in a real place. The Worker follows the documented
  endpoints, but scope names and the PATCH-then-POST upsert haven't been run against Roblox.
- The Vanilla pack itself. Its real file names and layout are unknown. The flow was tested with a
  generated placeholder sheet.

**Acceptance test (futsal):** the original brief's publish test. It's no longer in the Toolbox.
The generator is in `src/prefabs.ts`. The test suite builds the
same layout through the journal, exports it, chunks it, and pushes it through the Worker with a
mocked Roblox API. A real publish still needs your Worker and universe. Game logic is out of
scope.

## What's next
- Run it on a device: tune handle sizes, gesture thresholds and fps (profile instanced batch
  rebuilds during drags).
- Rename from Explorer (long press), drag-to-reparent in the tree, marquee multi-select.
- Per-material friction, humanoid acceleration, slope limit.
- MessagingService notification so live servers reload after a publish.
- Terrain, scripting.
