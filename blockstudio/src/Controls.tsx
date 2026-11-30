import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from './icons';
import { Input } from './physics';
import { useStudio } from './store';
import { T } from './theme';

/**
 * Play-mode top bar (fps, Pause, Stop). The thumbstick, jump button and camera are drawn and
 * handled by the viewport's touch router (Viewport.tsx), so several fingers work at once.
 */
export function PlayControls({ input, fps }: { input: React.MutableRefObject<Input>; fps: React.MutableRefObject<number> }) {
  const setMode = useStudio((s) => s.setMode);
  const playMode = useStudio((s) => s.playMode);
  const paused = useStudio((s) => s.paused);
  const setPaused = useStudio((s) => s.setPaused);
  const insets = useSafeAreaInsets();
  const [fpsText, setFps] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setFps(fps.current), 1000);
    return () => clearInterval(id);
  }, [fps]);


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
