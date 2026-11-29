import React, { useRef } from 'react';
import { Animated, Pressable, ScrollView, StyleSheet, Text, View, PanResponder } from 'react-native';
import { PALETTE, Part, Shape, Vec3 } from './model';
import { useStudio } from './store';

const BTN = 44; // minimum touch target

export function Btn({ label, onPress, disabled, wide, accent }: { label: string; onPress: () => void; disabled?: boolean; wide?: boolean; accent?: boolean }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [s.btn, wide && { minWidth: 72 }, accent && { backgroundColor: '#2e7dff' }, pressed && { opacity: 0.6 }, disabled && { opacity: 0.3 }]}
    >
      <Text style={s.btnText}>{label}</Text>
    </Pressable>
  );
}

export function TopBar() {
  const { h, undo, redo, save, load, reset, setMode } = useStudio();
  return (
    <View style={s.topBar}>
      <Btn label="↶" onPress={undo} disabled={!h.past.length} />
      <Btn label="↷" onPress={redo} disabled={!h.future.length} />
      <Btn label="Save" onPress={save} wide />
      <Btn label="Load" onPress={load} wide />
      <Btn label="New" onPress={reset} wide />
      <View style={{ flex: 1 }} />
      <Btn label="▶ Play" onPress={() => setMode('play')} wide accent />
    </View>
  );
}

const SHAPES: Shape[] = ['block', 'sphere', 'cylinder', 'wedge'];

export function AddBar() {
  const add = useStudio((st) => st.add);
  return (
    <View style={s.addBar}>
      {SHAPES.map((sh) => (
        <Btn key={sh} label={`+ ${sh}`} onPress={() => add(sh)} wide />
      ))}
    </View>
  );
}

function Stepper({ label, value, onChange, step }: { label: string; value: number; onChange: (v: number) => void; step: number }) {
  return (
    <View style={s.row}>
      <Text style={s.lbl}>{label}</Text>
      <Btn label="−" onPress={() => onChange(+(value - step).toFixed(2))} />
      <Text style={s.val}>{value.toFixed(1)}</Text>
      <Btn label="+" onPress={() => onChange(+(value + step).toFixed(2))} />
    </View>
  );
}

export function Properties() {
  const { selected, h, patch, remove, duplicate, step, setStep } = useStudio();
  const part: Part | undefined = h.present.parts.find((p) => p.id === selected);
  if (!part) return null;
  const setVec = (key: 'pos' | 'size', i: number, v: number) => {
    const next: Vec3 = [...part[key]];
    next[i] = key === 'size' ? Math.max(0.2, v) : v;
    patch(part.id, { [key]: next });
  };
  return (
    <View style={s.panel}>
      <ScrollView>
        <Text style={s.title}>{part.name}</Text>
        <View style={s.row}>
          <Text style={s.lbl}>Step</Text>
          {[0.5, 1, 5].map((v) => (
            <Btn key={v} label={String(v)} onPress={() => setStep(v)} accent={step === v} />
          ))}
        </View>
        {(['X', 'Y', 'Z'] as const).map((a, i) => (
          <Stepper key={'p' + a} label={`Move ${a}`} value={part.pos[i]} step={step} onChange={(v) => setVec('pos', i, v)} />
        ))}
        {(['X', 'Y', 'Z'] as const).map((a, i) => (
          <Stepper key={'s' + a} label={`Size ${a}`} value={part.size[i]} step={step} onChange={(v) => setVec('size', i, v)} />
        ))}
        <Stepper label="Rotate" value={part.rotY} step={step === 1 ? 15 : step * 15} onChange={(v) => patch(part.id, { rotY: v })} />
        <View style={[s.row, { flexWrap: 'wrap' }]}>
          {PALETTE.map((c) => (
            <Pressable key={c} onPress={() => patch(part.id, { color: c })} style={[s.swatch, { backgroundColor: c }, part.color === c && s.swatchOn]} />
          ))}
        </View>
        <View style={s.row}>
          <Btn label="Duplicate" onPress={() => duplicate(part.id)} wide />
          <Btn label="Delete" onPress={() => remove(part.id)} wide />
        </View>
      </ScrollView>
    </View>
  );
}

/** On-screen joystick + jump button shown in Play mode. */
export function PlayControls({ input }: { input: React.MutableRefObject<{ move: [number, number]; jump: boolean }> }) {
  const setMode = useStudio((st) => st.setMode);
  const origin = useRef({ x: 0, y: 0 });
  const knob = useRef(new Animated.ValueXY({ x: 0, y: 0 })).current;
  const R = 50;
  const pad = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onPanResponderGrant: (e) => { origin.current = { x: e.nativeEvent.locationX, y: e.nativeEvent.locationY }; },
      onPanResponderMove: (_e, g) => {
        const len = Math.hypot(g.dx, g.dy) || 1;
        const k = Math.min(1, len / R);
        const nx = (g.dx / len) * k;
        const ny = (g.dy / len) * k;
        input.current.move = [nx, ny];
        knob.setValue({ x: nx * R, y: ny * R });
      },
      onPanResponderRelease: () => {
        input.current.move = [0, 0];
        knob.setValue({ x: 0, y: 0 });
      },
    }),
  ).current;
  return (
    <>
      <View style={s.topBar}>
        <Btn label="■ Stop" onPress={() => setMode('edit')} wide accent />
      </View>
      <View style={s.joyBase} {...pad.panHandlers}>
        <Animated.View style={[s.joyKnob, { transform: knob.getTranslateTransform() }]} pointerEvents="none" />
      </View>
      <Pressable style={s.jump} onPressIn={() => { input.current.jump = true; }}>
        <Text style={s.btnText}>JUMP</Text>
      </Pressable>
    </>
  );
}

const s = StyleSheet.create({
  btn: { minHeight: BTN, minWidth: BTN, paddingHorizontal: 10, borderRadius: 10, backgroundColor: '#2b2f3a', alignItems: 'center', justifyContent: 'center', margin: 3 },
  btnText: { color: '#fff', fontWeight: '700', fontSize: 15 },
  topBar: { position: 'absolute', top: 0, left: 0, right: 0, flexDirection: 'row', alignItems: 'center', padding: 6, backgroundColor: 'rgba(20,22,30,0.85)' },
  addBar: { position: 'absolute', left: 0, right: 0, bottom: 0, flexDirection: 'row', justifyContent: 'center', padding: 6, backgroundColor: 'rgba(20,22,30,0.85)' },
  panel: { position: 'absolute', right: 0, top: 62, bottom: 62, width: 260, padding: 10, backgroundColor: 'rgba(20,22,30,0.92)', borderTopLeftRadius: 12, borderBottomLeftRadius: 12 },
  title: { color: '#fff', fontSize: 17, fontWeight: '800', marginBottom: 6 },
  row: { flexDirection: 'row', alignItems: 'center', marginVertical: 2 },
  lbl: { color: '#aab', width: 66, fontSize: 13 },
  val: { color: '#fff', width: 52, textAlign: 'center', fontVariant: ['tabular-nums'] },
  swatch: { width: 36, height: 36, borderRadius: 18, margin: 4, borderWidth: 2, borderColor: 'transparent' },
  swatchOn: { borderColor: '#fff' },
  joyBase: { position: 'absolute', left: 30, bottom: 40, width: 130, height: 130, borderRadius: 65, backgroundColor: 'rgba(0,0,0,0.3)', alignItems: 'center', justifyContent: 'center' },
  joyKnob: { width: 60, height: 60, borderRadius: 30, backgroundColor: 'rgba(255,255,255,0.8)' },
  jump: { position: 'absolute', right: 40, bottom: 60, width: 90, height: 90, borderRadius: 45, backgroundColor: '#2e7dff', alignItems: 'center', justifyContent: 'center' },
});
