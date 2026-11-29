import React, { useEffect, useMemo, useRef, useState } from 'react';
import { PanResponder, StyleSheet, View, GestureResponderEvent } from 'react-native';
import { Canvas, useFrame, useThree } from '@react-three/fiber/native';
import * as THREE from 'three';
import { Part } from './model';
import { useStudio } from './store';
import { Player, stepPlayer } from './play';

export interface Cam { yaw: number; pitch: number; dist: number; target: [number, number, number] }

function PartMesh({ part, selected, onPick }: { part: Part; selected: boolean; onPick: (id: string) => void }) {
  const geo = useMemo(() => {
    switch (part.shape) {
      case 'sphere': return new THREE.SphereGeometry(0.5, 24, 16);
      case 'cylinder': return new THREE.CylinderGeometry(0.5, 0.5, 1, 24);
      case 'wedge': {
        const s = new THREE.Shape();
        s.moveTo(-0.5, -0.5); s.lineTo(0.5, -0.5); s.lineTo(-0.5, 0.5); s.closePath();
        const g = new THREE.ExtrudeGeometry(s, { depth: 1, bevelEnabled: false });
        g.translate(0, 0, -0.5);
        return g;
      }
      default: return new THREE.BoxGeometry(1, 1, 1);
    }
  }, [part.shape]);
  return (
    <group position={part.pos} rotation={[0, (part.rotY * Math.PI) / 180, 0]} scale={part.size}>
      <mesh geometry={geo} onClick={(e) => { e.stopPropagation(); onPick(part.id); }}>
        <meshStandardMaterial color={part.color} emissive={selected ? '#3a7bff' : '#000000'} emissiveIntensity={selected ? 0.55 : 0} />
      </mesh>
    </group>
  );
}

function CameraRig({ cam, follow }: { cam: React.MutableRefObject<Cam>; follow: React.MutableRefObject<Player | null> }) {
  const { camera } = useThree();
  useFrame(() => {
    const c = cam.current;
    if (follow.current) c.target = [...follow.current.pos] as [number, number, number];
    const cp = Math.cos(c.pitch);
    camera.position.set(
      c.target[0] + c.dist * cp * Math.sin(c.yaw),
      c.target[1] + c.dist * Math.sin(c.pitch),
      c.target[2] + c.dist * cp * Math.cos(c.yaw),
    );
    camera.lookAt(c.target[0], c.target[1], c.target[2]);
  });
  return null;
}

function PlayerBody({ player, input }: { player: React.MutableRefObject<Player>; input: React.MutableRefObject<{ move: [number, number]; jump: boolean }> }) {
  const ref = useRef<THREE.Mesh>(null);
  const parts = useStudio((s) => s.h.present.parts);
  const partsRef = useRef(parts);
  partsRef.current = parts;
  useFrame((state, delta) => {
    const dt = Math.min(delta, 1 / 30);
    // joystick is relative to the camera's yaw
    const yaw = Math.atan2(state.camera.position.x - player.current.pos[0], state.camera.position.z - player.current.pos[2]);
    const [jx, jz] = input.current.move;
    const mx = jx * Math.cos(yaw) - jz * Math.sin(yaw);
    const mz = -jx * Math.sin(yaw) - jz * Math.cos(yaw);
    player.current = stepPlayer(player.current, partsRef.current, [mx, mz], input.current.jump, dt);
    input.current.jump = false;
    ref.current?.position.set(...player.current.pos);
  });
  return (
    <mesh ref={ref}>
      <boxGeometry args={[1, 2, 1]} />
      <meshStandardMaterial color="#ffd54f" />
    </mesh>
  );
}

export function Viewport({ input }: { input: React.MutableRefObject<{ move: [number, number]; jump: boolean }> }) {
  const parts = useStudio((s) => s.h.present.parts);
  const selected = useStudio((s) => s.selected);
  const select = useStudio((s) => s.select);
  const mode = useStudio((s) => s.mode);
  const cam = useRef<Cam>({ yaw: 0.7, pitch: 0.55, dist: 22, target: [0, 1, 0] });
  const player = useRef<Player>({ pos: [0, 3, 0], vel: [0, 0, 0], onGround: false });
  const follow = useRef<Player | null>(null);
  const [, force] = useState(0);

  useEffect(() => {
    if (mode === 'play') {
      player.current = { pos: [0, 3, 0], vel: [0, 0, 0], onGround: false };
      follow.current = player.current;
      cam.current.dist = 14;
    } else {
      follow.current = null;
      cam.current.target = [0, 1, 0];
      cam.current.dist = 22;
    }
    force((n) => n + 1);
  }, [mode]);

  // keep camera following the live player object
  useEffect(() => {
    if (mode !== 'play') return;
    const id = setInterval(() => { follow.current = player.current; }, 16);
    return () => clearInterval(id);
  }, [mode]);

  // one finger drags to orbit, two fingers pinch to zoom
  const pinch = useRef<number | null>(null);
  const last = useRef<{ x: number; y: number } | null>(null);
  const pan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_e, g) => Math.abs(g.dx) + Math.abs(g.dy) > 6,
        onPanResponderGrant: (e: GestureResponderEvent) => {
          last.current = { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY };
          pinch.current = null;
        },
        onPanResponderMove: (e: GestureResponderEvent) => {
          const t = e.nativeEvent.touches;
          const c = cam.current;
          if (t.length >= 2) {
            const d = Math.hypot(t[0].pageX - t[1].pageX, t[0].pageY - t[1].pageY);
            if (pinch.current != null) c.dist = Math.min(80, Math.max(4, c.dist * (pinch.current / d)));
            pinch.current = d;
            return;
          }
          pinch.current = null;
          const { pageX: x, pageY: y } = e.nativeEvent;
          if (last.current) {
            c.yaw -= (x - last.current.x) * 0.01;
            c.pitch = Math.min(1.45, Math.max(0.05, c.pitch + (y - last.current.y) * 0.01));
          }
          last.current = { x, y };
        },
      }),
    [],
  );

  return (
    <View style={StyleSheet.absoluteFill} {...pan.panHandlers}>
      <Canvas camera={{ fov: 55, near: 0.1, far: 400 }} onPointerMissed={() => select(null)}>
        <color attach="background" args={['#9ad7ff']} />
        <ambientLight intensity={0.8} />
        <directionalLight position={[20, 40, 10]} intensity={1.4} />
        <CameraRig cam={cam} follow={follow} />
        {mode === 'edit' && <gridHelper args={[60, 60, '#ffffff', '#ffffff']} position={[0, 0.02, 0]} />}
        {parts.map((p) => (
          <PartMesh key={p.id} part={p} selected={mode === 'edit' && p.id === selected} onPick={(id) => mode === 'edit' && select(id)} />
        ))}
        {mode === 'play' && <PlayerBody player={player} input={input} />}
      </Canvas>
    </View>
  );
}
