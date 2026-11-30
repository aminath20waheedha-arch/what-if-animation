# Physics calibration

BlockStudio can't run Roblox's physics engine, so it reproduces how the defaults feel on
cannon-es. Values marked *verified* were checked against create.roblox.com on 2026-11-30.
*Owner-supplied* values came from the task brief and weren't found verbatim in the parts of the
docs that could be fetched.

| Quantity | Roblox default | BlockStudio | Source | Test |
|---|---|---|---|---|
| Gravity | 196.2 studs/s² | 196.2 | Workspace.Gravity (*verified*) | free-fall velocity after 0.5 s within 3% |
| Jump height | 7.2 studs | apex 7.2 ±10% | StarterPlayer.CharacterJumpHeight (*verified*) | `tests/physics.test.ts` |
| Jump velocity | JumpPower 50 | sqrt(2·g·h) = 53.15 | JumpPower default 50 (*verified*) | derived. Roblox's own JumpPower 50 gives ~6.4 studs, so the two defaults don't match exactly. We follow JumpHeight. |
| Walk speed | 16 studs/s | 16 ±5% | Humanoid.WalkSpeed (*owner-supplied*) | measured over 1 s |
| Part size | 4×1×2 | 4×1×2 | (*owner-supplied*) | `tests/model.test.ts` |
| Baseplate | 512×20×512 | 512×20×512, top at y=0 | (*owner-supplied*) | `tests/model.test.ts` |
| Fallen parts | -500 | respawn / park below -500 | FallenPartsDestroyHeight (common default, *unverified*) | |
| Max slope | 89° | none (capsule slides on steep slopes) | Humanoid.MaxSlopeAngle (*verified*) | not modelled |

## Known differences
- **Acceleration.** Roblox humanoids accelerate over a few frames. BlockStudio sets horizontal
  velocity directly, so starts and stops are instant.
- **Collision shape.** The character is a 5-stud capsule (three spheres of radius 1), not an R6
  box rig. Edges feel rounder, and the capsule can climb tiny ledges.
- **Solver.** cannon-es (GS solver, 10 iterations, fixed 1/60 s step) vs Roblox's own solver (widely described as stepping at 240 Hz; not re-verified here).
  Fast small objects can tunnel. Stacks are a little springier.
- **Materials.** One friction (0.4) and restitution (0.1) for all world parts. No per-material
  friction and no custom PhysicalProperties.
- **Mass.** Density 0.7 for every material. Only mass ratios matter for pushing.
- **Sleeping.** Bodies sleep after 0.5 s below 0.5 studs/s. Roblox's sleep heuristics differ.
- **Ball.** Uses the smallest size axis as its diameter, like Roblox.

## Why cannon-es
React Native runs on Hermes. Hermes has no global `WebAssembly`: meta/hermes#429 ("WASM support
within Hermes?") is still open, and Hermes' Features.md doesn't list it. The maintainers point to
wasm2js plus a custom build. So WASM engines like Rapier or PhysX-wasm would need a WebView or
native module, which loses Expo Go. cannon-es is pure JS, runs unchanged on Hermes and in Node
(so the tests above use the same code), and supports sleeping, static bodies, convex hulls
(wedges) and raycasts. The app also logs `WebAssembly available: …` to Output when Play starts,
so you can check on your own device.

## Performance budget (target 30+ fps on a mid-range phone)
- Rendering: one InstancedMesh per shape × material × opacity × 128-stud cell, so the draw-call
  count scales with the variety of parts, not their number. Per-batch bounding spheres drive
  frustum culling. Edit mode renders on demand only.
- Physics: anchored parts are static (no integration cost), with sleeping, an SAP broadphase, and
  at most 4 substeps per frame (no spiral of death).
- **Not measured on a device.** The Play HUD shows an fps counter for this.
