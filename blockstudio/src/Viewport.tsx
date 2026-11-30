import React, { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { Animated, HostInstance, LayoutChangeEvent, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Finger, createRouter } from './touch';
import { Icon } from './icons';
import { Canvas, useFrame, useThree } from '@react-three/fiber/native';
import * as THREE from 'three';
import { cam } from './camera';
import { partsIn } from './edits';
import { AXES, Axis, Ray, angleAround, closestOnAxis, gridMoveAmount, gridScaleAmount, moveAlongDrafts, rayPlane, rotateDrafts, scaleDrafts, snap } from './gizmo';
import { Draft } from './journal';
import { Instance, Shape, Vec3, World, boundsOf, rotationMatrix, workspaceParts } from './model';
import { CORNER_WEDGE_FACES, CORNER_WEDGE_VERTS, Input, Sim } from './physics';
import { Batch, MatClass, buildBatches, sameItems } from './render';
import { useShownWorld, useStudio } from './store';
import { T } from './theme';
import { crumb } from './breadcrumbs';
import { Runtime } from './runtime/runtime';
import { active } from './runtime/active';

// ---------- shared three.js resources ----------

const D2R = Math.PI / 180;

function wedgeGeometry(): THREE.BufferGeometry {
  // Same vertices as the physics wedge: full bottom, vertical back (+Z), slope to the front (-Z).
  const v = [[-0.5, -0.5, -0.5], [0.5, -0.5, -0.5], [0.5, -0.5, 0.5], [-0.5, -0.5, 0.5], [-0.5, 0.5, 0.5], [0.5, 0.5, 0.5]];
  const tris = [[0, 1, 2], [0, 2, 3], [3, 2, 5], [3, 5, 4], [0, 4, 5], [0, 5, 1], [0, 3, 4], [1, 5, 2]];
  const pos: number[] = [];
  for (const t of tris) for (const i of t) pos.push(...v[i]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

function cornerWedgeGeometry(): THREE.BufferGeometry {
  // Triangulates the same faces the physics shape uses (CORNER_WEDGE_FACES), at unit size.
  const pos: number[] = [];
  for (const f of CORNER_WEDGE_FACES) for (let k = 1; k + 1 < f.length; k++) {
    for (const i of [f[0], f[k], f[k + 1]]) pos.push(...CORNER_WEDGE_VERTS[i].map((n) => n / 2));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

const GEOS: Record<Shape, THREE.BufferGeometry> = {
  Block: new THREE.BoxGeometry(1, 1, 1),
  Ball: new THREE.SphereGeometry(0.5, 20, 14),
  Cylinder: new THREE.CylinderGeometry(0.5, 0.5, 1, 20).rotateZ(-Math.PI / 2), // Roblox cylinders run along X
  Wedge: wedgeGeometry(),
  CornerWedge: cornerWedgeGeometry(),
};

const matCache = new Map<string, THREE.MeshStandardMaterial>();
function materialFor(mat: MatClass, opacity: number): THREE.MeshStandardMaterial {
  const key = mat + opacity;
  let m = matCache.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({
      roughness: mat === 'smooth' || mat === 'glass' ? 0.25 : mat === 'metal' ? 0.35 : 0.8,
      metalness: mat === 'metal' ? 0.6 : 0,
      transparent: opacity < 1,
      opacity,
      depthWrite: opacity >= 1,
    });
    if (mat === 'neon') { m.emissive = new THREE.Color('#ffffff'); m.emissiveIntensity = 0.6; m.toneMapped = false; }
    matCache.set(key, m);
  }
  return m;
}

/**
 * Baseplate texture: 8-stud tiles, light face with a darker outline, like the desktop baseplate.
 * Built from bytes, so it works on native GL (no DOM canvas).
 */
function gridTexture(): THREE.DataTexture {
  const N = 64;
  const data = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const edge = x < 2 || y < 2 || x >= N - 2 || y >= N - 2;
    const inner = x < 4 || y < 4 || x >= N - 4 || y >= N - 4;
    const v = edge ? 150 : inner ? 236 : 255;
    const i = (y * N + x) * 4;
    data[i] = data[i + 1] = data[i + 2] = v;
    data[i + 3] = 255;
  }
  const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}
const GRID_TEX = gridTexture();
const TILE = 8; // studs per tile when not snapping (and in Play)

/**
 * One material per big part, so each can have its own texture repeat. `tile` is the grid cell in
 * studs: the snap increment while editing, so each square is one snap step. Lines are aligned to
 * world multiples of `tile` (not to the part's corner).
 */
function bigMaterial(mat: MatClass, opacity: number, size: Vec3, showGrid: boolean, tile: number, pos: Vec3): THREE.MeshStandardMaterial {
  const m = materialFor(mat, opacity).clone();
  if (showGrid && mat !== 'neon') {
    const tex = GRID_TEX.clone();
    tex.repeat.set(size[0] / tile, size[2] / tile);
    const frac = (v: number) => v - Math.floor(v);
    tex.offset.set(frac((pos[0] - size[0] / 2) / tile), frac(-(pos[2] + size[2] / 2) / tile));
    tex.needsUpdate = true;
    m.map = tex;
  }
  return m;
}

function Sky() {
  const geo = useMemo(() => {
    const g = new THREE.SphereGeometry(2500, 32, 16);
    const top = new THREE.Color('#3f87d9'), horizon = new THREE.Color('#cfe8fa');
    const pos = g.getAttribute('position');
    const cols = new Float32Array(pos.count * 3);
    const c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const t = Math.max(0, pos.getY(i) / 2500);
      c.copy(horizon).lerp(top, Math.pow(t, 0.6));
      cols.set([c.r, c.g, c.b], i * 3);
    }
    g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    return g;
  }, []);
  const clouds = useMemo(() => {
    const out: { p: Vec3; s: Vec3 }[] = [];
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 14; i++) {
      const a = rnd() * Math.PI * 2, d = 700 + rnd() * 900;
      out.push({ p: [Math.cos(a) * d, 260 + rnd() * 220, Math.sin(a) * d], s: [160 + rnd() * 200, 22 + rnd() * 18, 90 + rnd() * 120] });
    }
    return out;
  }, []);
  return (
    <group>
      <mesh geometry={geo} renderOrder={-1}>
        <meshBasicMaterial vertexColors side={THREE.BackSide} fog={false} depthWrite={false} />
      </mesh>
      {clouds.map((c, i) => (
        <mesh key={i} position={c.p} scale={c.s}>
          <sphereGeometry args={[0.5, 12, 8]} />
          <meshBasicMaterial color="#ffffff" transparent opacity={0.92} fog={false} />
        </mesh>
      ))}
    </group>
  );
}

const tmpM = new THREE.Matrix4();
const tmpQ = new THREE.Quaternion();
const tmpE = new THREE.Euler(0, 0, 0, 'YXZ'); // three's YXZ == Ry*Rx*Rz == Roblox orientation order
const tmpC = new THREE.Color();
const tmpV = new THREE.Vector3();
const tmpS = new THREE.Vector3();

function partMatrix(inst: Instance, out: THREE.Matrix4) {
  const p = inst.props!;
  tmpE.set(p.orientation[0] * D2R, p.orientation[1] * D2R, p.orientation[2] * D2R, 'YXZ');
  tmpQ.setFromEuler(tmpE);
  const s = p.shape === 'Ball' ? Math.min(p.size[0], p.size[1], p.size[2]) : 0;
  tmpS.set(s || p.size[0], s || p.size[1], s || p.size[2]);
  if (p.shape === 'Cylinder') { const r = Math.min(p.size[1], p.size[2]); tmpS.set(p.size[0], r, r); }
  out.compose(tmpV.set(p.position[0], p.position[1], p.position[2]), tmpQ, tmpS);
}

/** Bridge from the GL tree to the gesture layer (camera, picking targets, invalidate). */
const bridge = {
  camera: null as THREE.Camera | null,
  invalidate: () => {},
  batches: [] as THREE.InstancedMesh[],
  handles: [] as THREE.Object3D[],
  dynamic: [] as THREE.Object3D[],
  /** Play mode: a short tap on the 3D view (ClickDetectors). */
  onPlayTap: null as null | ((x: number, y: number, size: { w: number; h: number }) => void),
};

// ---------- scene pieces ----------

function Bridge() {
  const { camera, invalidate } = useThree();
  bridge.camera = camera;
  bridge.invalidate = invalidate;
  // Breadcrumbs for native crashes: first frames rendered.
  const frames = useRef(0);
  useFrame(() => {
    frames.current++;
    if (frames.current === 1) crumb('frame-1');
    if (frames.current === 5) crumb('frames-ok');
  });
  return null;
}

function CameraRig({ follow }: { follow: React.MutableRefObject<Sim | null> }) {
  const { camera } = useThree();
  useFrame(() => {
    const c = cam;
    if (follow.current) {
      const p = follow.current.charPosition();
      c.target = [p[0], p[1] + 1.5, p[2]];
    }
    const cp = Math.cos(c.pitch);
    camera.position.set(c.target[0] + c.dist * cp * Math.sin(c.yaw), c.target[1] + c.dist * Math.sin(c.pitch), c.target[2] + c.dist * cp * Math.cos(c.yaw));
    camera.lookAt(c.target[0], c.target[1], c.target[2]);
  });
  return null;
}

function InstancedBatch({ batch, capacity, showGrid, tile }: { batch: Batch; capacity: number; showGrid: boolean; tile: number }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const big = batch.big ? batch.items[0].props! : null;
  const material = useMemo(
    () => (big ? bigMaterial(batch.mat, batch.opacity, big.size, showGrid, tile, big.position) : materialFor(batch.mat, batch.opacity)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [batch.big, batch.mat, batch.opacity, showGrid, tile, big ? big.size.join(',') + big.position.join(',') : ''],
  );
  const last = useRef<Instance[]>([]);
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh || sameItems(last.current, batch.items)) return;
    last.current = batch.items;
    batch.items.forEach((inst, i) => {
      partMatrix(inst, tmpM);
      mesh.setMatrixAt(i, tmpM);
      mesh.setColorAt(i, tmpC.set(inst.props!.color));
    });
    mesh.count = batch.items.length;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere(); // used by frustum culling
    mesh.userData.ids = batch.items.map((i) => i.id);
    bridge.invalidate();
  });
  useEffect(() => {
    const mesh = ref.current!;
    bridge.batches.push(mesh);
    return () => { bridge.batches = bridge.batches.filter((m) => m !== mesh); };
  }, []);
  return <instancedMesh ref={ref} args={[GEOS[batch.shape], material, capacity]} frustumCulled />;
}

const nextPow2 = (n: number) => 2 ** Math.ceil(Math.log2(Math.max(4, n)));

function Parts({ world, hide, showGrid = true, tile = TILE }: { world: World; hide?: Set<string>; showGrid?: boolean; tile?: number }) {
  const batches = useMemo(() => buildBatches(world, hide), [world, hide]);
  return (
    <>
      {batches.map((b) => {
        const cap = nextPow2(b.items.length);
        return <InstancedBatch key={b.key + ':' + cap + (b.big ? ':' + showGrid : '')} batch={b} capacity={cap} showGrid={showGrid} tile={tile} />;
      })}
    </>
  );
}

const edgeGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1));
const selMat = new THREE.LineBasicMaterial({ color: '#1a9fff' }); // light blue selection box, as on desktop

function SelectionBoxes({ world, selection }: { world: World; selection: string[] }) {
  const boxes = useMemo(() => {
    const out: { key: string; m: THREE.Matrix4 }[] = [];
    for (const id of selection.slice(0, 100)) {
      const inst = world.byId[id];
      if (!inst) continue;
      const m = new THREE.Matrix4();
      if (inst.props) {
        const p = inst.props;
        tmpE.set(p.orientation[0] * D2R, p.orientation[1] * D2R, p.orientation[2] * D2R, 'YXZ');
        m.compose(new THREE.Vector3(...p.position), new THREE.Quaternion().setFromEuler(tmpE), new THREE.Vector3(p.size[0] + 0.1, p.size[1] + 0.1, p.size[2] + 0.1));
      } else {
        const b = boundsOf(world, [id]);
        if (!b) continue;
        m.compose(new THREE.Vector3((b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2), new THREE.Quaternion(),
          new THREE.Vector3(b.max[0] - b.min[0] + 0.2, b.max[1] - b.min[1] + 0.2, b.max[2] - b.min[2] + 0.2));
      }
      out.push({ key: id, m });
    }
    return out;
  }, [world, selection]);
  return (
    <>
      {boxes.map((b) => (
        <lineSegments key={b.key} geometry={edgeGeo} material={selMat} matrixAutoUpdate={false} matrix={b.m} />
      ))}
    </>
  );
}

// ---------- transform handles ----------

type HandleKind = 'move' | 'scale' | 'rotate';
interface HandleInfo { kind: HandleKind; axis: Axis; sign: 1 | -1; dir: Vec3; origin: Vec3 }

const AXIS_COLORS = [T.axisX, T.axisY, T.axisZ];
const hitMat = new THREE.MeshBasicMaterial({ visible: false });
const coneGeo = new THREE.ConeGeometry(0.45, 1, 16);
const ballGeo = new THREE.SphereGeometry(0.45, 16, 12);
const hitGeo = new THREE.SphereGeometry(2.3, 8, 6); // invisible finger target, ≈ 78 pt across
const ringGeo = new THREE.TorusGeometry(1, 0.015, 6, 64);
const handleMats = new Map<string, THREE.MeshBasicMaterial>();
const handleMat = (color: string, opacity = 0.95) => {
  const k = color + opacity;
  let m = handleMats.get(k);
  if (!m) { m = new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true, opacity }); handleMats.set(k, m); }
  return m;
};

/**
 * Handle scale so one handle unit is HANDLE_PT screen points at the handle's distance. The
 * visible cone/ball is ~0.9 units across (~15 pt) and the invisible hit sphere 4.6 units (~78 pt).
 */
const HANDLE_PT = 17; // visible arrow/ball ≈ 15–17 pt, close to the desktop draggers
function handleScale(camera: THREE.Camera, viewHeight: number, at: Vec3): number {
  const pc = camera as THREE.PerspectiveCamera;
  const d = Math.max(1, Math.hypot(pc.position.x - at[0], pc.position.y - at[1], pc.position.z - at[2]));
  const studsPerPt = (2 * d * Math.tan(((pc.fov ?? 70) * Math.PI) / 360)) / Math.max(1, viewHeight);
  return HANDLE_PT * studsPerPt;
}

function Handles({ world, selection, tool, space }: { world: World; selection: string[]; tool: string; space: 'world' | 'local' }) {
  const group = useRef<THREE.Group>(null);
  const parts = useMemo(() => partsIn(world, selection), [world, selection]);
  const layout = useMemo(() => {
    if (!parts.length || tool === 'select') return null;
    const b = boundsOf(world, selection)!;
    const center: Vec3 = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2];
    const half: Vec3 = [(b.max[0] - b.min[0]) / 2, (b.max[1] - b.min[1]) / 2, (b.max[2] - b.min[2]) / 2];
    return { center, half };
  }, [world, selection, parts, tool]);

  // Rebuild every frame so handles keep a constant on-screen size while zooming.
  useFrame((state) => {
    const g = group.current;
    if (!g) return;
    g.clear();
    bridge.handles = [];
    if (!layout) return;
    const s = handleScale(state.camera, state.size.height, layout.center);
    const add = (info: HandleInfo, pos: Vec3, geo: THREE.BufferGeometry, color: string, rot?: THREE.Quaternion) => {
      const vis = new THREE.Mesh(geo, handleMat(color));
      vis.renderOrder = 10;
      vis.position.set(...pos);
      vis.scale.setScalar(s);
      if (rot) vis.quaternion.copy(rot);
      const hit = new THREE.Mesh(hitGeo, hitMat);
      hit.position.set(...pos);
      hit.scale.setScalar(s);
      hit.userData.handle = info;
      g.add(vis, hit);
      bridge.handles.push(hit);
    };
    const { center, half } = layout;
    if (tool === 'move') {
      // World: handles along world axes. Local: along the first selected part's own axes ("L").
      const lm = space === 'local' ? rotationMatrix(parts[0].props!.orientation) : null;
      for (const axis of [0, 1, 2] as Axis[]) for (const sign of [1, -1] as const) {
        const dir: Vec3 = lm ? [lm[axis] * sign, lm[3 + axis] * sign, lm[6 + axis] * sign] : [0, 0, 0];
        if (!lm) dir[axis] = sign;
        const reach = (lm ? parts[0].props!.size[axis] / 2 : half[axis]) + s * 1.6;
        const pos: Vec3 = [center[0] + dir[0] * reach, center[1] + dir[1] * reach, center[2] + dir[2] * reach];
        const rot = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...dir));
        add({ kind: 'move', axis, sign, dir, origin: center }, pos, coneGeo, AXIS_COLORS[axis], rot);
      }
    } else if (tool === 'scale') {
      const p = parts[0].props!;
      const m = rotationMatrix(p.orientation);
      for (const axis of [0, 1, 2] as Axis[]) for (const sign of [1, -1] as const) {
        const local: Vec3 = [m[axis] * sign, m[3 + axis] * sign, m[6 + axis] * sign];
        const off = p.size[axis] / 2 + s * 1.4;
        add({ kind: 'scale', axis, sign, dir: local, origin: p.position }, [p.position[0] + local[0] * off, p.position[1] + local[1] * off, p.position[2] + local[2] * off], ballGeo, AXIS_COLORS[axis]);
      }
    } else if (tool === 'rotate') {
      const r = Math.max(half[0], half[1], half[2]) + s * 2;
      const ringPos: Vec3[] = [[0, 0, r], [r, 0, 0], [0, r, 0]]; // handle on each ring (X ring in YZ, Y ring in XZ, Z ring in XY)
      for (const axis of [0, 1, 2] as Axis[]) {
        const ring = new THREE.Mesh(ringGeo, handleMat(AXIS_COLORS[axis], 0.8));
        ring.renderOrder = 9;
        ring.scale.setScalar(r);
        ring.position.set(...center);
        if (axis === 0) ring.rotation.y = Math.PI / 2;
        if (axis === 1) ring.rotation.x = Math.PI / 2;
        g.add(ring);
        const pos: Vec3 = [center[0] + ringPos[axis][0], center[1] + ringPos[axis][1], center[2] + ringPos[axis][2]];
        add({ kind: 'rotate', axis, sign: 1, dir: AXES[axis], origin: center }, pos, ballGeo, AXIS_COLORS[axis]);
      }
    }
  });
  return <group ref={group} />;
}

// ---------- play mode ----------

const charColors = { head: '#f5cd30', torso: '#0d69ac', arms: '#f5cd30', legs: '#287f47' };

function Character({ sim }: { sim: React.MutableRefObject<Sim | null> }) {
  const root = useRef<THREE.Group>(null);
  const lArm = useRef<THREE.Mesh>(null), rArm = useRef<THREE.Mesh>(null), lLeg = useRef<THREE.Mesh>(null), rLeg = useRef<THREE.Mesh>(null);
  const phase = useRef(0);
  useFrame((_s, dt) => {
    const sm = sim.current;
    if (!sm || !root.current) return;
    const p = sm.charPosition();
    root.current.position.set(p[0], p[1], p[2]);
    root.current.rotation.y = sm.facing;
    // Humanoid died: topple over until the respawn.
    root.current.rotation.x += ((sm.dead ? -Math.PI / 2 : 0) - root.current.rotation.x) * 0.15;
    phase.current += dt * (sm.speed / 16) * 9;
    const swing = sm.grounded ? Math.sin(phase.current) * Math.min(1, sm.speed / 8) * 0.8 : 0.3;
    if (lArm.current) lArm.current.rotation.x = swing;
    if (rArm.current) rArm.current.rotation.x = -swing;
    if (lLeg.current) lLeg.current.rotation.x = -swing;
    if (rLeg.current) rLeg.current.rotation.x = swing;
  });
  // R6-like proportions, 5 studs tall, centred on the physics capsule.
  return (
    <group ref={root}>
      <mesh position={[0, 2, 0]}><boxGeometry args={[1.2, 1, 1.2]} /><meshStandardMaterial color={charColors.head} /></mesh>
      <mesh position={[0, 0.5, 0]}><boxGeometry args={[2, 2, 1]} /><meshStandardMaterial color={charColors.torso} /></mesh>
      <mesh ref={lArm} position={[-1.5, 0.5, 0]}><boxGeometry args={[1, 2, 1]} /><meshStandardMaterial color={charColors.arms} /></mesh>
      <mesh ref={rArm} position={[1.5, 0.5, 0]}><boxGeometry args={[1, 2, 1]} /><meshStandardMaterial color={charColors.arms} /></mesh>
      <mesh ref={lLeg} position={[-0.5, -1.5, 0]}><boxGeometry args={[1, 2, 1]} /><meshStandardMaterial color={charColors.legs} /></mesh>
      <mesh ref={rLeg} position={[0.5, -1.5, 0]}><boxGeometry args={[1, 2, 1]} /><meshStandardMaterial color={charColors.legs} /></mesh>
    </group>
  );
}

/** Unanchored parts: individual meshes driven by their physics bodies. */
function DynamicParts({ sim, parts }: { sim: React.MutableRefObject<Sim | null>; parts: Instance[] }) {
  const refs = useRef<(THREE.Mesh | null)[]>([]);
  useFrame(() => {
    const sm = sim.current;
    if (!sm) return;
    parts.forEach((inst, i) => {
      const m = refs.current[i];
      const b = sm.bodies.get(inst.id);
      if (!m || !b) return;
      m.position.set(b.position.x, b.position.y, b.position.z);
      m.quaternion.set(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w);
    });
  });
  return (
    <>
      {parts.map((inst, i) => {
        const p = inst.props!;
        const s = p.shape === 'Ball' ? Math.min(...p.size) : 0;
        const r = Math.min(p.size[1], p.size[2]);
        const scale: Vec3 = s ? [s, s, s] : p.shape === 'Cylinder' ? [p.size[0], r, r] : p.size;
        return (
          <mesh key={inst.id} ref={(m) => { refs.current[i] = m; }} geometry={GEOS[p.shape]} scale={scale}>
            <meshStandardMaterial color={p.color} transparent={p.transparency > 0} opacity={1 - p.transparency} />
          </mesh>
        );
      })}
    </>
  );
}

/** Draws the live game world: re-snapshots only when a script changed something visible. */
function RuntimeParts({ rt, sim }: { rt: Runtime; sim: React.MutableRefObject<Sim | null> }) {
  const [snap, setSnap] = React.useState(() => ({ v: rt.visualVersion, ...rt.snapshot() }));
  useFrame(() => {
    if (rt.visualVersion !== snap.v) setSnap({ v: rt.visualVersion, ...rt.snapshot() });
  });
  const hide = useMemo(() => new Set(snap.dynamic.map((d) => d.id)), [snap]);
  return (
    <>
      <Parts world={snap.world} hide={hide} />
      <DynamicParts sim={sim} parts={snap.dynamic} />
    </>
  );
}

function PlaySim({ sim, input, fps, paused }: { sim: React.MutableRefObject<Sim | null>; input: React.MutableRefObject<Input>; fps: React.MutableRefObject<number>; paused: boolean }) {
  const frames = useRef({ n: 0, t: 0 });
  useFrame((_s, delta) => {
    const sm = sim.current;
    if (!sm || paused) return;
    // Joystick is camera-relative: up on the stick = away from the camera.
    const [jx, jy] = input.current.move;
    const fx = -Math.sin(cam.yaw), fz = -Math.cos(cam.yaw); // forward on the ground
    const rx = Math.cos(cam.yaw), rz = -Math.sin(cam.yaw); // right
    const mx = rx * jx + fx * -jy;
    const mz = rz * jx + fz * -jy;
    const dt = Math.min(delta, 0.1);
    const rt = active.rt;
    sm.update(dt, { move: [mx, mz], jump: input.current.jump || !!input.current.jumpHeld || !!rt?.consumeJump() });
    input.current.jump = false;
    try { rt?.step(dt); } catch (e) { useStudio.getState().log(`Runtime error: ${String((e as Error)?.message ?? e)}`, 'error'); }
    const f = frames.current;
    f.n++; f.t += delta;
    if (f.t >= 1) { fps.current = Math.round(f.n / f.t); f.n = 0; f.t = 0; }
  });
  return null;
}

// ---------- viewport ----------

export interface ViewportHandle { input: React.MutableRefObject<Input>; fps: React.MutableRefObject<number> }

export function Viewport(props: ViewportHandle) {
  const safeMode = useStudio((s) => s.safeMode);
  if (safeMode) return <SafeModeView />;
  return <Viewport3D {...props} />;
}

function SafeModeView() {
  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: '#3a3f47', alignItems: 'center', justifyContent: 'center', padding: 24 }]}>
      <Text style={{ color: '#fff', fontWeight: '700', fontSize: 15 }}>3D view off (safe mode)</Text>
      <Text style={{ color: '#c9ced6', fontSize: 12, marginTop: 6, textAlign: 'center' }}>Explorer, Properties and the toolbar still work. Turn safe mode off on the start page.</Text>
    </View>
  );
}

function Viewport3D({ input, fps }: ViewportHandle) {
  const world = useShownWorld();
  const committed = useStudio((s) => s.world);
  const selection = useStudio((s) => s.selection);
  const tool = useStudio((s) => s.tool);
  const mode = useStudio((s) => s.mode);
  const showGrid = useStudio((s) => s.showGrid);
  const space = useStudio((s) => s.space);
  const playMode = useStudio((s) => s.playMode);
  const paused = useStudio((s) => s.paused);
  const dragReadout = useStudio((s) => s.dragReadout);
  const paint = useStudio((s) => s.paint);
  // While a handle is held, render every frame: on Android, on-demand invalidation from inside
  // a touch stream can be starved until release, so the part only appeared to move afterwards.
  const interacting = useStudio((s) => s.interacting);
  const snapCfg = useStudio((s) => s.snap);
  // Grid squares = the move increment (min 0.25 stud so lines stay visible), or 8 studs when off.
  const gridTile = snapCfg.enabled && snapCfg.move > 0 ? Math.max(0.25, snapCfg.move) : TILE;
  const size = useRef({ w: 1, h: 1 });
  const [dims, setDims] = React.useState({ w: 1, h: 1 });
  const safe = useSafeAreaInsets();
  const insets = useRef<Insets>(safe);
  insets.current = mode === 'play' ? safe : { top: 0, bottom: 0, left: safe.left, right: 0 };
  const root = useRef<HostInstance>(null);
  const origin = useRef({ x: 0, y: 0 }).current;
  const sim = useRef<Sim | null>(null);

  // Build the simulation when Play starts; the editor world is never touched by physics.
  // Play: build the physics world and the script runtime from the committed (saved) world.
  const play = useMemo(() => {
    if (mode !== 'play') return null;
    // Test: SpawnLocation. Test Here: in front of the camera (its focus point). Run: no avatar.
    const s = new Sim(committed, playMode === 'testHere' ? { spawn: [cam.target[0], cam.target[1] + 4, cam.target[2]] } : playMode === 'run' ? { noCharacter: true } : {});
    sim.current = s;
    const log = useStudio.getState().log;
    log(`${playMode === 'run' ? 'Run' : playMode === 'testHere' ? 'Test Here' : 'Test'} started`);
    log(`Physics: cannon-es, ${s.bodies.size} bodies (${s.dynamicIds.length} unanchored), gravity 196.2`);
    let rt: Runtime | null = null;
    try {
      rt = new Runtime(committed, s, {
        playMode,
        log: (t, l) => useStudio.getState().log(t, l),
        onKick: () => setTimeout(() => useStudio.getState().setMode('edit'), 0),
        placeName: 'Place1',
      });
      active.rt = rt;
      rt.start();
    } catch (e) {
      log(`Scripts could not start: ${String((e as Error)?.message ?? e)}`, 'error');
    }
    return { rt };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);
  useEffect(() => () => { play?.rt?.stop(); if (active.rt === play?.rt) active.rt = null; }, [play]);
  // Taps during Play go to ClickDetectors.
  useEffect(() => {
    bridge.onPlayTap = (x, y, sz) => {
      const ray = rayAt(x, y, sz);
      if (ray && active.rt) active.rt.click(ray.o, ray.d);
    };
    return () => { bridge.onPlayTap = null; };
  }, []);

  useEffect(() => {
    if (mode === 'play') { cam.dist = 18; cam.pitch = 0.35; }
    else { sim.current = null; cam.dist = Math.max(cam.dist, 30); }
    bridge.invalidate();
  }, [mode]);

  useEffect(() => { bridge.invalidate(); }, [world, selection, tool, showGrid]);
  useEffect(() => { crumb('viewport-mount'); }, []);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const router = useMemo(() => createViewportRouter(size, insets, input, origin), []);
  useEffect(() => () => router.clear(), [router, mode]);

  const measure = () => root.current?.measure((_x, _y, _w, _h, px, py) => { if (Number.isFinite(px)) { origin.x = px; origin.y = py; } });
  const onLayout = (e: LayoutChangeEvent) => {
    size.current = { w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height };
    setDims(size.current);
    measure();
  };

  return (
    <View ref={root} style={[StyleSheet.absoluteFill, WEB_NO_TOUCH_SCROLL]} onLayout={onLayout} {...router.handlers} onResponderGrant={measure}>
      <Canvas
        camera={{ fov: 70, near: 0.5, far: 6000 }}
        frameloop={mode === 'play' || interacting ? 'always' : 'demand'}
        gl={{ antialias: false }}
        // r3f's native Canvas lays a touch-capturing view over the GL surface; our own gesture
        // layer (on the parent View) handles all input, so let touches pass through.
        pointerEvents="none"
        onCreated={(state) => {
          crumb('gl-context');
          try {
            const gl = state.gl.getContext() as WebGL2RenderingContext;
            const info = `GL: ${gl.getParameter(gl.VERSION)} | ${gl.getParameter(gl.SHADING_LANGUAGE_VERSION)} | ${gl.getParameter(gl.RENDERER)}`;
            crumb(info);
            useStudio.getState().log(info);
          } catch (e) { crumb(`gl-info-failed: ${String(e)}`); }
        }}
      >
        <Bridge />
        <color attach="background" args={['#cfe8fa']} />
        <fog attach="fog" args={['#cfe8fa', 700, 2400]} />
        <Sky />
        <hemisphereLight args={['#ffffff', '#6b6f78', 1.1]} />
        <directionalLight position={[60, 120, 40]} intensity={1.5} />
        <CameraRig follow={mode === 'play' && playMode !== 'run' ? sim : nullSim} />
        {mode === 'edit' ? (
          <>
            <FlyCam />
            <Parts world={world} showGrid={showGrid} tile={gridTile} />
            <SelectionBoxes world={world} selection={selection} />
            <Handles world={world} selection={selection} tool={tool} space={space} />
          </>
        ) : play ? (
          <>
            {play.rt ? <RuntimeParts rt={play.rt} sim={sim} /> : <Parts world={committed} />}
            {playMode !== 'run' && <Character sim={sim} />}
            <PlaySim sim={sim} input={input} fps={fps} paused={paused} />
          </>
        ) : null}
      </Canvas>
      <Hud w={dims.w} h={dims.h} insets={insets.current} />
      {mode === 'edit' && (
        <View style={ov.wrap} pointerEvents="box-none">
          {dragReadout ? <Text style={ov.readout}>{dragReadout}</Text> : null}
          {space === 'local' && tool !== 'select' ? <Text style={ov.local} accessibilityLabel="Local space">L</Text> : null}
          {paint ? (
            <View style={ov.paint}>
              <Text style={ov.paintText}>
                {paint.kind === 'color' ? 'Tap parts to apply the color' : paint.kind === 'material' ? 'Tap parts to apply the material' : paint.kind === 'anchor' ? 'Tap parts to anchor / unanchor' : 'Tap parts to lock / unlock'}
              </Text>
              <Pressable style={ov.done} onPress={() => useStudio.getState().setPaint(null)} accessibilityRole="button"><Text style={ov.doneText}>Done</Text></Pressable>
            </View>
          ) : null}
        </View>
      )}
    </View>
  );
}

const ov = StyleSheet.create({
  wrap: { position: 'absolute', left: 0, right: 0, top: 6, alignItems: 'center' },
  readout: { color: '#fff', backgroundColor: 'rgba(20,20,20,0.85)', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 4, fontSize: 12, fontVariant: ['tabular-nums'] },
  local: { position: 'absolute', right: 8, top: 0, color: '#fff', backgroundColor: T.accent, width: 22, height: 22, textAlign: 'center', lineHeight: 22, borderRadius: 3, fontWeight: '900', fontSize: 12 },
  paint: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 6, backgroundColor: 'rgba(20,20,20,0.9)', borderRadius: 6, paddingLeft: 12, borderWidth: 1, borderColor: T.accent },
  paintText: { color: '#fff', fontSize: 12 },
  done: { height: 34, paddingHorizontal: 14, justifyContent: 'center', backgroundColor: T.accent, borderTopRightRadius: 5, borderBottomRightRadius: 5 },
  doneText: { color: '#fff', fontWeight: '700', fontSize: 12 },
});

// ---------- gestures ----------
// One router owns every finger (see touch.ts). Roles:
//   edit: 'fly' (camera joystick), 'up' / 'down' (camera rise/fall), 'view' (tap, handle drag,
//         look around, pinch zoom, two-finger pan)
//   play: 'stick' (dynamic thumbstick), 'jump', 'look' (camera orbit, pinch zoom, tap to click)

const raycaster = new THREE.Raycaster();
const nullSim = { current: null } as React.MutableRefObject<Sim | null>;

function rayAt(x: number, y: number, size: { w: number; h: number }): Ray | null {
  if (!bridge.camera) return null;
  const ndc = new THREE.Vector2((x / size.w) * 2 - 1, -(y / size.h) * 2 + 1);
  raycaster.setFromCamera(ndc, bridge.camera);
  const o = raycaster.ray.origin, d = raycaster.ray.direction;
  return { o: [o.x, o.y, o.z], d: [d.x, d.y, d.z] };
}

/** Screen layout of the on-screen controls, shared by the router (hit tests) and the HUD (drawing). */
interface Insets { top: number; left: number; right: number; bottom: number }
function hudLayout(w: number, h: number, ins: Insets) {
  return {
    stickHome: { x: ins.left + 16 + STICK_R, y: h - ins.bottom - 24 - STICK_R },
    jump: { x: w - ins.right - 28 - 46, y: h - ins.bottom - 36 - 46, r: 46 },
    fly: { x: ins.left + 14 + FLY_R, y: h - 14 - FLY_R, r: FLY_R },
    up: { x: ins.left + 14 + FLY_R * 2 + 12, y: h - 14 - 96, w: 44, h: 44 },
    down: { x: ins.left + 14 + FLY_R * 2 + 12, y: h - 14 - 44, w: 44, h: 44 },
  };
}
// Web preview: stop the browser from treating finger drags as page pinch/scroll.
const WEB_NO_TOUCH_SCROLL = (Platform.OS === 'web' ? { touchAction: 'none' } : {}) as object;
if (Platform.OS === 'web') (globalThis as any).__bs = { cam, hud: null as unknown };
const STICK_R = 60; // play thumbstick radius (points)
const FLY_R = 46; // edit camera joystick radius
const inRect = (x: number, y: number, r: { x: number; y: number; w: number; h: number }) => x >= r.x - 6 && x <= r.x + r.w + 6 && y >= r.y - 6 && y <= r.y + r.h + 6;

/** Shared, mutable control state read every frame (no React re-render per touch move). */
export const hud = {
  stickBase: new Animated.ValueXY({ x: 0, y: 0 }),
  stickKnob: new Animated.ValueXY({ x: 0, y: 0 }),
  stickOn: new Animated.Value(0),
  flyKnob: new Animated.ValueXY({ x: 0, y: 0 }),
  fly: { move: [0, 0] as [number, number], up: 0, held: 0 },
};
if (Platform.OS === 'web') (globalThis as any).__bs.hud = hud;

interface Drag { info: HandleInfo; parts: Instance[]; start: number | Vec3; drafts: Draft[] }

/** Camera "look around" that turns in place (the camera stays put; the focus point swings). */
function lookInPlace(dx: number, dy: number) {
  const cp0 = Math.cos(cam.pitch);
  const pos: Vec3 = [cam.target[0] + cam.dist * cp0 * Math.sin(cam.yaw), cam.target[1] + cam.dist * Math.sin(cam.pitch), cam.target[2] + cam.dist * cp0 * Math.cos(cam.yaw)];
  cam.yaw -= dx * 0.006;
  cam.pitch = Math.min(1.45, Math.max(-1.45, cam.pitch + dy * 0.006));
  const cp = Math.cos(cam.pitch);
  cam.target = [pos[0] - cam.dist * cp * Math.sin(cam.yaw), pos[1] - cam.dist * Math.sin(cam.pitch), pos[2] - cam.dist * cp * Math.cos(cam.yaw)];
}

function createEditGestures(size: React.MutableRefObject<{ w: number; h: number }>) {
  let drag: Drag | null = null;
  let liveQueued = false;
  let pinch: { d: number; cx: number; cy: number } | null = null;
  let start = { x: 0, y: 0, t: 0 };
  let moved = false;

  const dragValue = (info: HandleInfo, ray: Ray): number | Vec3 | null => {
    if (info.kind === 'rotate') return rayPlane(ray, info.origin, info.dir);
    return closestOnAxis(ray, info.origin, info.dir);
  };

  return {
    begin(x: number, y: number) {
      start = { x, y, t: Date.now() };
      moved = false;
      pinch = null;
      drag = null;
      const st = useStudio.getState();
      if (st.mode !== 'edit' || st.tool === 'select' || !st.selection.length) return;
      const ray = rayAt(x, y, size.current);
      if (!ray || !bridge.camera) return;
      raycaster.set(new THREE.Vector3(...ray.o), new THREE.Vector3(...ray.d));
      const hit = raycaster.intersectObjects(bridge.handles, false)[0];
      const info = hit?.object.userData.handle as HandleInfo | undefined;
      if (!info) return;
      const v = dragValue(info, ray);
      if (v === null) return;
      drag = { info, parts: partsIn(st.world, st.selection), start: v, drafts: [] };
    },
    extraFinger() { moved = true; pinch = null; },
    move(view: Finger[]) {
      const f = view[0];
      if (Math.hypot(f.x - start.x, f.y - start.y) > 8) moved = true;
      const st = useStudio.getState();
      if (drag && view.length < 2) {
        const ray = rayAt(f.x, f.y, size.current);
        if (!ray) return;
        const v = dragValue(drag.info, ray);
        if (v === null) return;
        const { info } = drag;
        const w = st.world;
        const axisName = 'XYZ'[info.axis];
        const r3 = (n: number) => Math.round(n * 1000) / 1000;
        if (info.kind === 'rotate') {
          const deg = snap(angleAround(info.origin, info.dir, drag.start as Vec3, v as Vec3), st.snap.rotate, st.snap.rotateEnabled);
          drag.drafts = rotateDrafts(w, drag.parts, info.axis, deg, info.origin);
          st.setDragReadout(`Rotate ${axisName} ${r3(deg)}°`);
        } else {
          const raw = (v as number) - (drag.start as number);
          const inc = st.snap.enabled ? st.snap.move : 0;
          // Snapping is to the world grid (absolute), not just in steps from where the drag began.
          const amount = info.kind === 'move'
            ? gridMoveAmount(drag.parts, info.dir, raw, inc, st.space === 'world')
            : gridScaleAmount(drag.parts[0], info.axis, raw, inc);
          drag.drafts = info.kind === 'move'
            ? moveAlongDrafts(w, drag.parts, info.dir, amount)
            : scaleDrafts(w, drag.parts, info.axis, info.sign, amount);
          const signed = info.kind === 'move' ? amount * info.sign : amount;
          st.setDragReadout(`${info.kind === 'move' ? 'Move' : 'Scale'} ${axisName}${st.space === 'local' || info.kind === 'scale' ? ' (local)' : ''} ${signed >= 0 ? '+' : ''}${r3(signed)} studs`);
        }
        // One preview update per frame so slow phones aren't flooded with re-renders.
        if (!liveQueued) {
          liveQueued = true;
          requestAnimationFrame(() => {
            liveQueued = false;
            if (drag) { useStudio.getState().beginLive(drag.drafts); bridge.invalidate(); }
          });
        }
        return;
      }
      if (view.length >= 2) {
        const a = view[0], b = view[1];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
        if (pinch) {
          cam.dist = Math.min(800, Math.max(2, cam.dist * (pinch.d / Math.max(1, d))));
          // two-finger pan moves the focus point in the ground plane
          const k = cam.dist * 0.0025;
          const dx = (cx - pinch.cx) * k, dy = (cy - pinch.cy) * k;
          cam.target = [
            cam.target[0] - dx * Math.cos(cam.yaw) - dy * Math.sin(cam.yaw),
            cam.target[1],
            cam.target[2] + dx * Math.sin(cam.yaw) - dy * Math.cos(cam.yaw),
          ];
        }
        pinch = { d, cx, cy };
        bridge.invalidate();
        return;
      }
      pinch = null;
      lookInPlace(f.x - f.px, f.y - f.py);
      bridge.invalidate();
    },
    end() {
      const st = useStudio.getState();
      pinch = null;
      if (drag) {
        const label = drag.info.kind === 'move' ? 'Move' : drag.info.kind === 'scale' ? 'Scale' : 'Rotate';
        st.endLive(drag.drafts, label);
        st.setDragReadout(null);
        drag = null;
        return;
      }
      if (!moved && st.mode === 'edit' && Date.now() - start.t < 400) {
        const ray = rayAt(start.x, start.y, size.current);
        if (!ray) return;
        raycaster.set(new THREE.Vector3(...ray.o), new THREE.Vector3(...ray.d));
        // Locked parts can't be picked in the 3D view: take the first unlocked hit behind them
        // (except while "Click object to lock" is on, so they can be unlocked by tapping).
        let id: string | undefined;
        for (const hit of raycaster.intersectObjects(bridge.batches, false)) {
          const hid = hit.instanceId !== undefined ? (hit.object.userData.ids as string[] | undefined)?.[hit.instanceId] : undefined;
          if (!hid) continue;
          if (st.world.byId[hid]?.props?.locked && st.paint?.kind !== 'lock') continue;
          id = hid;
          break;
        }
        st.tapInViewport(id && id !== 'baseplate' ? id : null);
      }
    },
    cancel() {
      if (drag) { useStudio.getState().endLive(null, ''); useStudio.getState().setDragReadout(null); drag = null; }
    },
  };
}

function createViewportRouter(
  size: React.MutableRefObject<{ w: number; h: number }>,
  insets: React.MutableRefObject<Insets>,
  input: React.MutableRefObject<Input>,
  origin: { x: number; y: number },
) {
  const edit = createEditGestures(size);
  let lookPinch: number | null = null;
  const views = (all: Finger[], role: string) => all.filter((f) => f.role === role);
  const L = () => hudLayout(size.current.w, size.current.h, insets.current);
  const stickCenter = { x: 0, y: 0 };

  const setStick = (f: Finger) => {
    // Dynamic thumbstick: the centre follows the finger once it goes past the rim.
    let dx = f.x - stickCenter.x, dy = f.y - stickCenter.y;
    const len = Math.hypot(dx, dy);
    if (len > STICK_R) {
      stickCenter.x += dx * (1 - STICK_R / len); stickCenter.y += dy * (1 - STICK_R / len);
      dx = f.x - stickCenter.x; dy = f.y - stickCenter.y;
      hud.stickBase.setValue(stickCenter);
    }
    const k = Math.min(1, Math.hypot(dx, dy) / STICK_R);
    const n = Math.hypot(dx, dy) || 1;
    // A small dead zone, then full range: easier to walk straight.
    const m = k < 0.12 ? 0 : (k - 0.12) / 0.88;
    input.current.move = [(dx / n) * m, (dy / n) * m];
    hud.stickKnob.setValue({ x: (dx / n) * k * STICK_R, y: (dy / n) * k * STICK_R });
  };
  const setFly = (f: Finger) => {
    const c = L().fly;
    const dx = f.x - c.x, dy = f.y - c.y;
    const n = Math.hypot(dx, dy) || 1;
    const k = Math.min(1, n / FLY_R);
    hud.fly.move = k < 0.1 ? [0, 0] : [(dx / n) * k, (dy / n) * k];
    hud.flyKnob.setValue({ x: (dx / n) * k * FLY_R, y: (dy / n) * k * FLY_R });
  };

  return createRouter(origin, {
    roleAt: (x, y) => {
      const st = useStudio.getState();
      const l = L();
      if (st.mode === 'play') {
        if (st.playMode === 'run') return 'look';
        if (Math.hypot(x - l.jump.x, y - l.jump.y) <= l.jump.r + 10) return 'jump';
        if (x < size.current.w * 0.42 && y > size.current.h * 0.35) return 'stick';
        return 'look';
      }
      if (st.flyControls) {
        if (Math.hypot(x - l.fly.x, y - l.fly.y) <= l.fly.r + 8) return 'fly';
        if (inRect(x, y, l.up)) return 'up';
        if (inRect(x, y, l.down)) return 'down';
      }
      return 'view';
    },
    active: (on) => useStudio.getState().setInteracting(on),
    down: (f, all) => {
      switch (f.role) {
        case 'stick':
          if (views(all, 'stick').length > 1) { f.role = 'look'; break; }
          stickCenter.x = f.x; stickCenter.y = f.y;
          hud.stickBase.setValue(stickCenter);
          hud.stickKnob.setValue({ x: 0, y: 0 });
          hud.stickOn.setValue(1);
          break;
        case 'jump': input.current.jump = true; input.current.jumpHeld = true; break;
        case 'fly': hud.fly.held = Date.now(); setFly(f); break;
        case 'up': hud.fly.up = 1; hud.fly.held = Date.now(); break;
        case 'down': hud.fly.up = -1; hud.fly.held = Date.now(); break;
        case 'look': lookPinch = null; break;
        case 'view': {
          const v = views(all, 'view');
          if (v.length === 1) edit.begin(f.x, f.y);
          else edit.extraFinger();
          break;
        }
      }
      bridge.invalidate();
    },
    move: (moved, all) => {
      for (const f of moved) {
        if (f.role === 'stick') setStick(f);
        else if (f.role === 'fly') setFly(f);
      }
      const looks = views(all, 'look');
      if (looks.some((f) => moved.includes(f))) {
        if (looks.length >= 2) {
          const d = Math.hypot(looks[0].x - looks[1].x, looks[0].y - looks[1].y);
          if (lookPinch) cam.dist = Math.min(80, Math.max(4, cam.dist * (lookPinch / Math.max(1, d))));
          lookPinch = d;
        } else {
          lookPinch = null;
          const f = looks[0];
          cam.yaw -= (f.x - f.px) * 0.008;
          cam.pitch = Math.min(1.4, Math.max(-0.6, cam.pitch + (f.y - f.py) * 0.008));
        }
      }
      const v = views(all, 'view');
      if (v.length && v.some((f) => moved.includes(f))) edit.move(v);
      bridge.invalidate();
    },
    up: (f, all) => {
      switch (f.role) {
        case 'stick':
          input.current.move = [0, 0];
          hud.stickKnob.setValue({ x: 0, y: 0 });
          hud.stickBase.setValue(L().stickHome);
          hud.stickOn.setValue(0);
          break;
        case 'jump': input.current.jumpHeld = false; break;
        case 'fly': hud.fly.move = [0, 0]; hud.flyKnob.setValue({ x: 0, y: 0 }); break;
        case 'up': case 'down': hud.fly.up = 0; break;
        case 'look':
          lookPinch = null;
          if (Math.hypot(f.x - f.sx, f.y - f.sy) < 10 && Date.now() - f.t < 350) bridge.onPlayTap?.(f.x, f.y, size.current);
          break;
        case 'view':
          if (!views(all, 'view').length) edit.end();
          break;
      }
      bridge.invalidate();
    },
  });
}

/** Edit mode: flies the camera from the on-screen joystick and up/down buttons (Studio's WASD + Q/E). */
function FlyCam() {
  useFrame((_s, dt) => {
    const f = hud.fly;
    const [jx, jy] = f.move;
    if (!jx && !jy && !f.up) return;
    // Speeds up the longer you hold, like Studio's camera.
    const held = (Date.now() - f.held) / 1000;
    const speed = 22 * (1 + Math.min(3, held * 1.2)) * Math.max(0.3, cam.dist / 40);
    const cp = Math.cos(cam.pitch);
    const fwd: Vec3 = [-cp * Math.sin(cam.yaw), -Math.sin(cam.pitch), -cp * Math.cos(cam.yaw)];
    const right: Vec3 = [Math.cos(cam.yaw), 0, -Math.sin(cam.yaw)];
    const s = speed * Math.min(dt, 0.05);
    cam.target = [
      cam.target[0] + (right[0] * jx - fwd[0] * jy) * s,
      cam.target[1] + (-fwd[1] * jy + f.up) * s,
      cam.target[2] + (right[2] * jx - fwd[2] * jy) * s,
    ];
    bridge.invalidate();
  });
  return null;
}

/** On-screen controls drawn over the 3D view. Touches go to the router underneath. */
function Hud({ w, h, insets }: { w: number; h: number; insets: Insets }) {
  const mode = useStudio((s) => s.mode);
  const playMode = useStudio((s) => s.playMode);
  const flyControls = useStudio((s) => s.flyControls);
  const l = hudLayout(w, h, insets);
  useEffect(() => { hud.stickBase.setValue(l.stickHome); }, [l.stickHome.x, l.stickHome.y]); // eslint-disable-line react-hooks/exhaustive-deps
  if (mode === 'play') {
    if (playMode === 'run') return null;
    return (
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        <Animated.View style={[hs.stickBase, { opacity: hud.stickOn.interpolate({ inputRange: [0, 1], outputRange: [0.45, 1] }), transform: [{ translateX: Animated.subtract(hud.stickBase.x, STICK_R) }, { translateY: Animated.subtract(hud.stickBase.y, STICK_R) }] }]}>
          <Animated.View style={[hs.stickKnob, { transform: hud.stickKnob.getTranslateTransform() }]} />
        </Animated.View>
        <View style={[hs.jump, { left: l.jump.x - l.jump.r, top: l.jump.y - l.jump.r, width: l.jump.r * 2, height: l.jump.r * 2, borderRadius: l.jump.r }]}>
          <Icon name="chevronUp" size={34} color="#fff" />
        </View>
      </View>
    );
  }
  if (!flyControls) return null;
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <View style={[hs.flyBase, { left: l.fly.x - FLY_R, top: l.fly.y - FLY_R }]}>
        <Animated.View style={[hs.flyKnob, { transform: hud.flyKnob.getTranslateTransform() }]} />
      </View>
      <View style={[hs.flyBtn, { left: l.up.x, top: l.up.y }]}><Icon name="chevronUp" size={20} color="#fff" /></View>
      <View style={[hs.flyBtn, { left: l.down.x, top: l.down.y }]}><Icon name="chevronDown" size={20} color="#fff" /></View>
    </View>
  );
}

const hs = StyleSheet.create({
  stickBase: { position: 'absolute', left: 0, top: 0, width: STICK_R * 2, height: STICK_R * 2, borderRadius: STICK_R, backgroundColor: 'rgba(0,0,0,0.3)', borderWidth: 2, borderColor: 'rgba(255,255,255,0.45)', alignItems: 'center', justifyContent: 'center' },
  stickKnob: { width: 56, height: 56, borderRadius: 28, backgroundColor: 'rgba(255,255,255,0.85)' },
  jump: { position: 'absolute', backgroundColor: 'rgba(0,0,0,0.3)', borderWidth: 2, borderColor: 'rgba(255,255,255,0.55)', alignItems: 'center', justifyContent: 'center' },
  flyBase: { position: 'absolute', width: FLY_R * 2, height: FLY_R * 2, borderRadius: FLY_R, backgroundColor: 'rgba(0,0,0,0.22)', borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.4)', alignItems: 'center', justifyContent: 'center' },
  flyKnob: { width: 38, height: 38, borderRadius: 19, backgroundColor: 'rgba(255,255,255,0.75)' },
  flyBtn: { position: 'absolute', width: 44, height: 44, borderRadius: 8, backgroundColor: 'rgba(0,0,0,0.3)', borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.4)', alignItems: 'center', justifyContent: 'center' },
});
