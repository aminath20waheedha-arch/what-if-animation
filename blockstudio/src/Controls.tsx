import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from './icons';
import { Input } from './physics';
import { useStudio } from './store';
import { T } from './theme';
import { active } from './runtime/active';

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
  const [stats, setStats] = useState<{ name: string; value: string }[]>([]);
  const [showOut, setShowOut] = useState(false);
  const output = useStudio((s) => s.output);
  const [since] = useState(() => Date.now() - 50);
  const lines = output.filter((l) => l.time >= since).slice(-8);
  const errors = output.filter((l) => l.time >= since && l.level === 'error').length;
  useEffect(() => {
    const id = setInterval(() => setFps(fps.current), 1000);
    const st = setInterval(() => {
      const next = active.rt?.leaderstats() ?? [];
      setStats((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    }, 300);
    return () => { clearInterval(id); clearInterval(st); };
  }, [fps]);


  return (
    <>
      <View style={[c.top, { top: insets.top + 8, right: insets.right + 8 }]}>
        <Text style={c.fps}>{paused ? 'Paused' : `${fpsText} fps`}</Text>
        <Pressable style={[c.pause, errors > 0 && { backgroundColor: 'rgba(200,40,40,0.75)' }]} onPress={() => setShowOut(!showOut)} accessibilityRole="button" accessibilityLabel="Output">
          <Icon name="output" size={18} color="#fff" />
        </Pressable>
        <Pressable style={c.pause} onPress={() => setPaused(!paused)} accessibilityRole="button" accessibilityLabel={paused ? 'Resume' : 'Pause'}>
          <Icon name={paused ? 'play' : 'pause'} size={18} color="#fff" />
        </Pressable>
        <Pressable style={c.stop} onPress={() => { setPaused(false); setMode('edit'); }} accessibilityRole="button" accessibilityLabel="Stop">
          <Icon name="stop" size={20} color="#fff" />
          <Text style={c.stopText}>Stop</Text>
        </Pressable>
      </View>
      {stats.length > 0 && (
        <View style={[c.board, { top: insets.top + 60, right: insets.right + 8 }]} pointerEvents="none">
          <View style={c.boardRow}><Text style={[c.boardCell, c.boardHead]}>Player1</Text></View>
          {stats.map((st) => (
            <View key={st.name} style={c.boardRow}>
              <Text style={c.boardName}>{st.name}</Text>
              <Text style={c.boardCell}>{st.value}</Text>
            </View>
          ))}
        </View>
      )}
      {showOut && (
        <View style={[c.out, { top: insets.top + 8, left: insets.left + 8 }]} pointerEvents="none">
          {lines.length === 0 ? <Text style={c.outLine}>No output yet. print() from your scripts shows here.</Text> : lines.map((l) => (
            <Text key={l.id} style={[c.outLine, l.level === 'error' && { color: '#ff7070' }, l.level === 'warn' && { color: '#ffc061' }]} numberOfLines={3}>{l.text}</Text>
          ))}
        </View>
      )}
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
  board: { position: 'absolute', minWidth: 150, backgroundColor: 'rgba(20,20,20,0.6)', borderRadius: 6, paddingVertical: 4 },
  boardRow: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 10, paddingVertical: 2, gap: 12 },
  boardHead: { fontWeight: '800' },
  boardName: { color: '#cfd3da', fontSize: 12 },
  boardCell: { color: '#fff', fontSize: 12, fontVariant: ['tabular-nums'] },
  out: { position: 'absolute', maxWidth: '55%', backgroundColor: 'rgba(15,15,15,0.78)', borderRadius: 6, padding: 8, gap: 2 },
  outLine: { color: '#e6e6e6', fontSize: 11, fontFamily: 'monospace' },
});
