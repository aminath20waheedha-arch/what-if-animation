import React, { useEffect, useRef, useState } from 'react';
import { Animated, PanResponder, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from './icons';
import { Input } from './physics';
import { useStudio } from './store';
import { T } from './theme';

/**
 * Mobile play controls in the usual layout: a dynamic thumbstick bottom-left, a jump button
 * bottom-right, and camera drag anywhere else (handled by the viewport underneath).
 */
export function PlayControls({ input, fps }: { input: React.MutableRefObject<Input>; fps: React.MutableRefObject<number> }) {
  const setMode = useStudio((s) => s.setMode);
  const playMode = useStudio((s) => s.playMode);
  const paused = useStudio((s) => s.paused);
  const setPaused = useStudio((s) => s.setPaused);
  const insets = useSafeAreaInsets();
  const knob = useRef(new Animated.ValueXY({ x: 0, y: 0 })).current;
  const R = 56;
  const [fpsText, setFps] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setFps(fps.current), 1000);
    return () => clearInterval(id);
  }, [fps]);
  const pad = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderMove: (_e, g) => {
        const len = Math.hypot(g.dx, g.dy) || 1;
        const k = Math.min(1, len / R);
        const nx = (g.dx / len) * k, ny = (g.dy / len) * k;
        input.current.move = [nx, ny];
        knob.setValue({ x: nx * R, y: ny * R });
      },
      onPanResponderRelease: () => { input.current.move = [0, 0]; knob.setValue({ x: 0, y: 0 }); },
      onPanResponderTerminate: () => { input.current.move = [0, 0]; knob.setValue({ x: 0, y: 0 }); },
    }),
  ).current;

  return (
    <>
      <View style={[c.top, { top: insets.top + 8, right: insets.right + 8 }]}>
        <Text style={c.fps}>{paused ? 'Paused' : `${fpsText} fps`}</Text>
        <Pressable style={c.pause} onPress={() => setPaused(!paused)} accessibilityRole="button" accessibilityLabel={paused ? 'Resume' : 'Pause'}>
          <Icon name={paused ? 'play' : 'pause'} size={18} color="#fff" />
        </Pressable>
        <Pressable style={c.stop} onPress={() => { setPaused(false); setMode('edit'); }} accessibilityRole="button" accessibilityLabel="Stop">
          <Icon name="stop" size={20} color="#fff" />
          <Text style={c.stopText}>Stop</Text>
        </Pressable>
      </View>
      {playMode !== 'run' && (<>
      <View style={[c.joyZone, { left: insets.left + 16, bottom: insets.bottom + 24 }]} {...pad.panHandlers} accessibilityLabel="Movement thumbstick">
        <View style={c.joyBase}>
          <Animated.View style={[c.joyKnob, { transform: knob.getTranslateTransform() }]} pointerEvents="none" />
        </View>
      </View>
      <Pressable
        style={({ pressed }) => [c.jump, { right: insets.right + 28, bottom: insets.bottom + 40 }, pressed && { opacity: 0.7 }]}
        onPressIn={() => { input.current.jump = true; }}
        accessibilityRole="button"
        accessibilityLabel="Jump"
      >
        <Text style={c.jumpText}>JUMP</Text>
      </Pressable>
      </>)}
    </>
  );
}

const c = StyleSheet.create({
  top: { position: 'absolute', flexDirection: 'row', alignItems: 'center', gap: 10 },
  fps: { color: '#fff', backgroundColor: 'rgba(0,0,0,0.4)', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, fontVariant: ['tabular-nums'] },
  stop: { minHeight: 44, minWidth: 88, borderRadius: 10, backgroundColor: T.danger, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 12 },
  stopText: { color: '#fff', fontWeight: '800' },
  pause: { width: 44, height: 44, borderRadius: 10, backgroundColor: 'rgba(0,0,0,0.5)', alignItems: 'center', justifyContent: 'center' },
  joyZone: { position: 'absolute', width: 170, height: 170, alignItems: 'center', justifyContent: 'center' },
  joyBase: { width: 140, height: 140, borderRadius: 70, backgroundColor: 'rgba(0,0,0,0.28)', borderWidth: 2, borderColor: 'rgba(255,255,255,0.35)', alignItems: 'center', justifyContent: 'center' },
  joyKnob: { width: 64, height: 64, borderRadius: 32, backgroundColor: 'rgba(255,255,255,0.85)' },
  jump: { position: 'absolute', width: 96, height: 96, borderRadius: 48, backgroundColor: 'rgba(255,255,255,0.3)', borderWidth: 2, borderColor: 'rgba(255,255,255,0.6)', alignItems: 'center', justifyContent: 'center' },
  jumpText: { color: '#fff', fontWeight: '900', fontSize: 16 },
});
