# BlockStudio build plan

## Architecture
- **Model** (`src/model.ts`): an instance tree, one fixed set of services (Workspace, Lighting,
  ReplicatedStorage, ServerScriptService, StarterGui), and Part / Model / Folder / SpawnLocation
  instances. Pure TS, no React.
- **Journal** (`src/journal.ts`): every edit is an `Op {id, tx, type, targetId, before, after, time}`
  holding full before/after snapshots. A user action is one `tx` (one or more ops). The world is
  always `replay(base, ops[0..cursor))`. Undo/redo move the cursor one tx at a time. Save/load
  persist `{base, ops, cursor}`. Old ops are compacted into `base` past a limit.
- **Store** (`src/store.ts`): zustand. It holds the journal plus the derived world, selection,
  clipboard, tool and snap settings, the output log, and panel layout.
- **Viewport** (`src/Viewport.tsx`, `src/render.ts`): parts are grouped into InstancedMeshes keyed by
  shape, transparency and a 128-stud spatial cell, so three.js frustum culling works per chunk.
  Picking uses the instanceId. Transform handles are separate, large meshes.
- **Gizmo math** (`src/gizmo.ts`): ray-to-axis projection, snapping, rotation about one axis. Pure, tested.
- **Physics** (`src/physics.ts`): cannon-es world, fixed 1/60 s step, sleeping on, anchored parts are
  static bodies. Character: a capsule-like body with fixed rotation, velocity set directly,
  ground checked by raycast.
- **Icons** (`src/icons.ts`): name -> icon. Uses the Vanilla PNGs when the local manifest exists,
  otherwise Lucide.
- **Export / publish** (`src/exporter.ts`, `backend/worker`, `roblox/`): world JSON, then chunks, then
  a Worker that holds the Open Cloud key, then a DataStore. A loader script in the template place
  rebuilds the world when a server starts.

## Phases (each: tsc, vitest, expo-doctor, expo export, commit, push)
1. Model v2, journal, store on top of the journal, migrating v1 saves, persistence; icon module,
   Lucide fallback, Vanilla mapping script, gitignore.
2. Studio UI: safe areas, ribbon (Home/Model/View/Test), panels (Explorer/Properties/Toolbox/Output),
   multi-select, copy/paste, group, numeric entry.
3. Viewport: instanced chunked rendering, picking, Move/Scale/Rotate handles, grid snap.
4. Play: cannon-es physics, humanoid controller, joystick/jump/camera drag; calibration doc.
5. Exporter, chunker, Worker, Luau loader, futsal acceptance script, README.

## Self-review: what could be wrong, and the fix
- *Metro can't resolve a missing icon manifest.* A static `require` of a gitignored file breaks
  the bundle on a fresh clone. Fix: a custom resolver in `metro.config.js` maps it to an empty
  stub when the file is missing. Verified by `expo export` with the folder empty.
- *Bundling icons sends them off the device.* An EAS cloud build uploads the project. Fix: README
  says build locally or use Expo Go from the owner's machine while icons are present. The Worker
  never sees icons.
- *AsyncStorage per-entry size limits on Android.* Journals can grow big. Fix: compaction, plus
  storing the journal as a file via expo-file-system.
- *Full-snapshot ops are large.* Fine for part-sized instances (around 300 B). Compaction bounds it.
- *Per-instance frustum culling isn't built in.* InstancedMesh culls as one unit. Fix: spatial
  chunking into cells. Bounding spheres must be recomputed on change.
- *A WASM physics engine fails on Hermes.* Use cannon-es (pure JS). The app also logs
  `typeof WebAssembly` to Output at startup, so this is checked on device.
- *Physics parity.* We can't match Roblox exactly. We calibrate gravity, jump velocity
  sqrt(2gh) and walk speed, and document the deltas.
- *Can't run on a phone in CI.* The verification ceiling is typecheck, unit tests, and a Metro
  bundle for iOS and Android. On-device feel and FPS are untested and reported as such.
- *Publishing can't be tested against Roblox here.* There's no key and no universe. Fix: the
  Worker is unit-tested against a mocked fetch that asserts the documented endpoint, headers and
  body. Live publishing is marked untested.
