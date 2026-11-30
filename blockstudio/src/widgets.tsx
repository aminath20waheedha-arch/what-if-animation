import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Icon, IconName } from './icons';
import { T, TOUCH } from './theme';

export function ToolButton({ icon, label, onPress, active, disabled, testID }: {
  icon: IconName; label: string; onPress: () => void; active?: boolean; disabled?: boolean; testID?: string;
}) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: !!active, disabled: !!disabled }}
      onPress={onPress}
      disabled={disabled}
      hitSlop={4}
      style={({ pressed }) => [w.tool, active && w.toolOn, pressed && { opacity: 0.6 }, disabled && { opacity: 0.35 }]}
    >
      <Icon name={icon} size={22} color={active ? '#fff' : T.text} />
      <Text style={w.toolLabel} numberOfLines={1}>{label}</Text>
    </Pressable>
  );
}

export function SmallButton({ label, onPress, active, icon, danger }: { label?: string; onPress: () => void; active?: boolean; icon?: IconName; danger?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label ?? icon}
      onPress={onPress}
      style={({ pressed }) => [w.small, active && w.toolOn, danger && { backgroundColor: T.danger }, pressed && { opacity: 0.6 }]}
    >
      {icon && <Icon name={icon} size={18} color="#fff" />}
      {label ? <Text style={w.smallText}>{label}</Text> : null}
    </Pressable>
  );
}

/** Numeric text field that commits on submit/blur. Shows the external value when not editing. */
export function NumField({ value, onCommit, label, color, min, max }: {
  value: number; onCommit: (v: number) => void; label?: string; color?: string; min?: number; max?: number;
}) {
  const fmt = (v: number) => String(Math.round(v * 1000) / 1000);
  const [text, setText] = useState(fmt(value));
  const [editing, setEditing] = useState(false);
  useEffect(() => { if (!editing) setText(fmt(value)); }, [value, editing]);
  const commit = () => {
    setEditing(false);
    const v = parseFloat(text.replace(',', '.'));
    if (!Number.isFinite(v)) { setText(fmt(value)); return; }
    const c = Math.min(max ?? Infinity, Math.max(min ?? -Infinity, v));
    if (c !== value) onCommit(c);
    setText(fmt(c));
  };
  return (
    <View style={w.numWrap}>
      {label ? <Text style={[w.numLabel, color ? { color } : null]}>{label}</Text> : null}
      <TextInput
        style={w.num}
        value={text}
        onFocus={() => setEditing(true)}
        onChangeText={setText}
        onBlur={commit}
        onSubmitEditing={commit}
        keyboardType="numbers-and-punctuation"
        returnKeyType="done"
        selectTextOnFocus
        accessibilityLabel={label}
      />
    </View>
  );
}

export function TextField({ value, onCommit }: { value: string; onCommit: (v: string) => void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <TextInput
      style={[w.num, { flex: 1, textAlign: 'left' }]}
      value={text}
      onChangeText={setText}
      onBlur={() => text !== value && onCommit(text)}
      onSubmitEditing={() => text !== value && onCommit(text)}
      returnKeyType="done"
      autoCorrect={false}
    />
  );
}

export function Toggle({ value, onChange, label }: { value: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <Pressable accessibilityRole="switch" accessibilityState={{ checked: value }} accessibilityLabel={label} onPress={() => onChange(!value)} style={w.toggleRow}>
      <View style={[w.check, value && { backgroundColor: T.accent, borderColor: T.accent }]}>{value ? <Text style={w.checkMark}>✓</Text> : null}</View>
    </Pressable>
  );
}

export const w = StyleSheet.create({
  tool: { minWidth: 56, minHeight: 52, paddingHorizontal: 6, paddingVertical: 4, borderRadius: 8, alignItems: 'center', justifyContent: 'center', marginHorizontal: 2 },
  toolOn: { backgroundColor: T.accent },
  toolLabel: { color: T.text, fontSize: 11, marginTop: 2 },
  small: { minWidth: TOUCH, minHeight: TOUCH, paddingHorizontal: 10, borderRadius: 8, backgroundColor: '#3a3d44', alignItems: 'center', justifyContent: 'center', margin: 3, flexDirection: 'row', gap: 6 },
  smallText: { color: '#fff', fontWeight: '600', fontSize: 14 },
  numWrap: { flex: 1, flexDirection: 'row', alignItems: 'center', marginHorizontal: 2 },
  numLabel: { color: T.dim, fontWeight: '700', width: 14, fontSize: 12 },
  num: { flex: 1, minHeight: TOUCH, color: T.text, backgroundColor: T.panelAlt, borderRadius: 6, paddingHorizontal: 6, textAlign: 'right', fontVariant: ['tabular-nums'], borderWidth: 1, borderColor: T.border },
  toggleRow: { minHeight: TOUCH, minWidth: TOUCH, justifyContent: 'center', alignItems: 'flex-start' },
  check: { width: 28, height: 28, borderRadius: 6, borderWidth: 2, borderColor: T.dim, alignItems: 'center', justifyContent: 'center' },
  checkMark: { color: '#fff', fontWeight: '900' },
});
