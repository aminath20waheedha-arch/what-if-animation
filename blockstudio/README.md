# BlockStudio

A Roblox-Studio-style 3D world editor for phones, built with Expo (React Native) and three.js.

## Run it
```bash
npm install
npx expo start      # scan the QR code with Expo Go (iOS or Android)
```

## What works now
- Add blocks, spheres, cylinders and wedges; tap a part to select it
- Move / size / rotate with big touch steppers (step 0.5 / 1 / 5), 10 colors
- Duplicate, delete, undo / redo, Save / Load (stored on the device)
- One finger orbits, two fingers pinch-zoom
- Play mode: joystick + jump button, gravity and collision against your parts

## Layout
- `src/model.ts` parts, undo history, save format (pure, no UI)
- `src/play.ts` player physics (pure)
- `src/store.ts` zustand state
- `src/Viewport.tsx` 3D scene and camera
- `src/UI.tsx` toolbar, properties panel, play controls

## Next
Drag handles on the part, multi-select, Lua-style scripting, terrain, sharing worlds.
