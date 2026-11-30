import React, { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { ColorPicker, hexToRgb, parseColor } from './ColorPicker';
import * as E from './edits';
import { Icon } from './icons';
import { MenuState, PopMenu } from './Menu';
import { Instance, MATERIALS, PartProps, SHAPES, Vec3, World, clampSize } from './model';
import { useStudio } from './store';
import { T } from './theme';

/** Row metrics (docs/STUDIO_REFERENCE.md §3). */
const ROW = 28;
const NAME_COL = '42%';

type Mixed<V> = V | undefined; // undefined = values differ across the selection

function common<V>(items: Instance[], get: (p: PartProps) => V): Mixed<V> {
  if (!items.length) return undefined;
  const first = JSON.stringify(get(items[0].props!));
  return items.every((i) => JSON.stringify(get(i.props!)) === first) ? get(items[0].props!) : undefined;
}

const fmt = (n: number) => String(Math.round(n * 1000) / 1000);

// ---------- value editors ----------

function TextValue({ value, onCommit, placeholder, numeric }: { value: string; onCommit: (t: string) => void; placeholder?: string; numeric?: boolean }) {
  const [text, setText] = useState(value);
  const [editing, setEditing] = useState(false);
  useEffect(() => { if (!editing) setText(value); }, [value, editing]);
  const commit = () => { setEditing(false); if (text !== value) onCommit(text); };
  return (
    <TextInput
      style={p.input}
      value={text}
      onFocus={() => setEditing(true)}
      onChangeText={setText}
      onBlur={commit}
      onSubmitEditing={commit}
      placeholder={placeholder}
      placeholderTextColor={T.faint}
      keyboardType={numeric ? 'numbers-and-punctuation' : 'default'}
      returnKeyType="done"
      selectTextOnFocus
      autoCorrect={false}
      autoCapitalize="none"
    />
  );
}

function Check({ value, onChange }: { value: Mixed<boolean>; onChange: (v: boolean) => void }) {
  return (
    <Pressable style={p.checkHit} onPress={() => onChange(!value)} accessibilityRole="checkbox" accessibilityState={{ checked: value === undefined ? 'mixed' : value }}>
      <View style={[p.check, value && { backgroundColor: T.accent, borderColor: T.accent }]}>
        {value === undefined ? <Text style={p.checkMark}>–</Text> : value ? <Text style={p.checkMark}>✓</Text> : null}
      </View>
    </Pressable>
  );
}

function EnumValue({ value, options, onPick }: { value: Mixed<string>; options: readonly string[]; onPick: (v: string) => void }) {
  const [menu, setMenu] = useState<MenuState | null>(null);
  return (
    <>
      <Pressable
        style={p.enumBtn}
        onPress={(e) => setMenu({ x: e.nativeEvent.pageX - 120, y: e.nativeEvent.pageY + 10, items: options.map((o) => ({ label: o, checked: o === value, run: () => onPick(o) })) })}
        accessibilityRole="button"
      >
        <Text style={p.valueText} numberOfLines={1}>{value ?? ''}</Text>
        <Icon name="chevronDown" size={12} color={T.dim} />
      </Pressable>
      <PopMenu menu={menu} onClose={() => setMenu(null)} />
    </>
  );
}

// ---------- rows ----------

function Row({ name, children, indent = 0 }: { name: string; children: React.ReactNode; indent?: number }) {
  return (
    <View style={p.row}>
      <View style={[p.nameCell, { paddingLeft: 8 + indent }]}><Text style={p.nameText} numberOfLines={1}>{name}</Text></View>
      <View style={p.valueCell}>{children}</View>
    </View>
  );
}

function Vec3Row({ name, value, onCommit, min, max }: { name: string; value: [Mixed<number>, Mixed<number>, Mixed<number>]; onCommit: (axis: number | 'all', v: number | Vec3) => void; min?: number; max?: number }) {
  const [open, setOpen] = useState(false);
  const shown = value.map((v) => (v === undefined ? '' : fmt(v))).join(', ');
  const clamp = (v: number) => Math.min(max ?? Infinity, Math.max(min ?? -Infinity, v));
  return (
    <>
      <View style={p.row}>
        <Pressable style={[p.nameCell, { flexDirection: 'row', alignItems: 'center', paddingLeft: 2 }]} onPress={() => setOpen(!open)} accessibilityLabel={`${open ? 'Collapse' : 'Expand'} ${name}`}>
          <Icon name={open ? 'chevronDown' : 'chevronRight'} size={12} color={T.dim} />
          <Text style={[p.nameText, { marginLeft: 2 }]} numberOfLines={1}>{name}</Text>
        </Pressable>
        <View style={p.valueCell}>
          <TextValue
            value={shown}
            numeric
            onCommit={(t) => {
              const parts = t.split(',').map((x) => parseFloat(x.trim()));
              if (parts.length === 3 && parts.every(Number.isFinite)) onCommit('all', parts.map(clamp) as Vec3);
            }}
          />
        </View>
      </View>
      {open && (['X', 'Y', 'Z'] as const).map((a, i) => (
        <Row key={a} name={a} indent={18}>
          <TextValue value={value[i] === undefined ? '' : fmt(value[i]!)} numeric onCommit={(t) => { const v = parseFloat(t); if (Number.isFinite(v)) onCommit(i, clamp(v)); }} />
        </Row>
      ))}
    </>
  );
}

function Section({ title, children, show }: { title: string; children: React.ReactNode; show: boolean }) {
  const collapsed = useStudio((s) => !!s.collapsedSections[title]);
  const toggle = useStudio((s) => s.toggleSection);
  if (!show) return null;
  return (
    <View>
      <Pressable style={p.sectionHead} onPress={() => toggle(title)} accessibilityRole="button" accessibilityState={{ expanded: !collapsed }}>
        <Icon name={collapsed ? 'chevronRight' : 'chevronDown'} size={12} color={T.dim} />
        <Text style={p.sectionTitle}>{title}</Text>
      </Pressable>
      {!collapsed && children}
    </View>
  );
}

// ---------- panel ----------

/** Window title, as on desktop: `Properties - Part "Name"` (or `Properties - 3 items`). */
export function usePropertiesTitle(): string {
  return useStudio((s) => {
    const insts = s.selection.map((id) => s.world.byId[id]).filter(Boolean);
    if (!insts.length) return 'Properties';
    if (insts.length > 1) return `Properties - ${insts.length} items`;
    return `Properties - ${insts[0].className} "${insts[0].name}"`;
  });
}

export function Properties() {
  const world = useStudio((s) => s.world);
  const selection = useStudio((s) => s.selection);
  const apply = useStudio((s) => s.apply);
  const [filter, setFilter] = useState('');
  const [picker, setPicker] = useState(false);

  const insts = selection.map((id) => world.byId[id]).filter(Boolean) as Instance[];
  const first = insts[0];
  // Parts are edited directly; a selected Model edits the parts inside it.
  const parts = insts.every((i) => i.props) ? insts : E.partsIn(world, selection);
  const has = parts.length > 0;
  const f = filter.trim().toLowerCase();
  const vis = (name: string) => !f || name.toLowerCase().includes(f);
  const set = (patch: Partial<PartProps> | ((pp: PartProps) => Partial<PartProps>), label: string) =>
    apply(E.patchProps(world, parts.map((t) => t.id), patch), label);
  const vecCommit = (key: 'size' | 'position' | 'orientation') => (axis: number | 'all', v: number | Vec3) =>
    set((pp) => {
      const next: Vec3 = axis === 'all' ? [...(v as Vec3)] : [...pp[key]];
      if (axis !== 'all') next[axis] = v as number;
      if (key === 'size') next.forEach((n, i) => { next[i] = clampSize(n); });
      if (key === 'orientation') next.forEach((n, i) => { next[i] = ((n + 180) % 360 + 360) % 360 - 180; });
      return { [key]: next };
    }, key[0].toUpperCase() + key.slice(1));
  const vec = (key: 'size' | 'position' | 'orientation') =>
    [0, 1, 2].map((i) => common(parts, (pp) => pp[key][i])) as [Mixed<number>, Mixed<number>, Mixed<number>];

  const color = common(parts, (pp) => pp.color);

  return (
    <View style={{ flex: 1 }}>
      <View style={p.filterBar}>
        <Icon name="search" size={13} color={T.faint} />
        <TextInput style={p.filterInput} value={filter} onChangeText={setFilter} placeholder="Filter Properties (Ctrl+Shift+P)" placeholderTextColor={T.faint} autoCapitalize="none" autoCorrect={false} />
      </View>
      {!first ? <Text style={p.empty}>Select an object to see its properties.</Text> : (
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: 24 }}>
          {has && (
            <Section title="Appearance" show={vis('Color') || vis('Material') || vis('Transparency')}>
              {vis('Color') && (
                <Row name="Color">
                  <Pressable onPress={() => setPicker(true)} style={[p.swatch, { backgroundColor: color ?? '#000' }]} accessibilityLabel="Open color picker" />
                  <TextValue value={color ? hexToRgb(color).join(', ') : ''} numeric onCommit={(t) => { const h = parseColor(t); if (h) set({ color: h }, 'Color'); }} />
                </Row>
              )}
              {vis('Material') && <Row name="Material"><EnumValue value={common(parts, (pp) => pp.material)} options={MATERIALS} onPick={(m) => set({ material: m as PartProps['material'] }, 'Material')} /></Row>}
              {vis('Transparency') && (
                <Row name="Transparency">
                  <TextValue value={(() => { const v = common(parts, (pp) => pp.transparency); return v === undefined ? '' : fmt(v); })()} numeric
                    onCommit={(t) => { const v = parseFloat(t); if (Number.isFinite(v)) set({ transparency: Math.min(1, Math.max(0, v)) }, 'Transparency'); }} />
                </Row>
              )}
            </Section>
          )}
          <Section title="Data" show={vis('ClassName') || vis('Name') || vis('Parent')}>
            {vis('ClassName') && <Row name="ClassName"><Text style={[p.valueText, p.readOnly]} numberOfLines={1}>{insts.every((i) => i.className === first.className) ? first.className : ''}</Text></Row>}
            {vis('Name') && (
              <Row name="Name">
                <TextValue value={insts.every((i) => i.name === first.name) ? first.name : ''} onCommit={(t) => apply({ drafts: insts.flatMap((i) => E.rename(world, i.id, t).drafts) }, 'Rename')} />
              </Row>
            )}
            {vis('Parent') && <Row name="Parent"><Text style={[p.valueText, p.readOnly]} numberOfLines={1}>{insts.every((i) => i.parent === first.parent) && first.parent ? world.byId[first.parent]?.name : ''}</Text></Row>}
          </Section>
          {has && (
            <>
              <Section title="Behavior" show={vis('Locked')}>
                <Row name="Locked"><Check value={common(parts, (pp) => pp.locked)} onChange={(v) => set({ locked: v }, 'Locked')} /></Row>
              </Section>
              <Section title="Collision" show={vis('CanCollide')}>
                <Row name="CanCollide"><Check value={common(parts, (pp) => pp.canCollide)} onChange={(v) => set({ canCollide: v }, 'CanCollide')} /></Row>
              </Section>
              <Section title="Part" show={vis('Anchored') || vis('Shape')}>
                {vis('Anchored') && <Row name="Anchored"><Check value={common(parts, (pp) => pp.anchored)} onChange={(v) => set({ anchored: v }, 'Anchored')} /></Row>}
                {vis('Shape') && <Row name="Shape"><EnumValue value={common(parts, (pp) => pp.shape)} options={SHAPES} onPick={(v) => set({ shape: v as PartProps['shape'] }, 'Shape')} /></Row>}
              </Section>
              <Section title="Transform" show={vis('Size') || vis('Position') || vis('Orientation')}>
                {vis('Size') && <Vec3Row name="Size" value={vec('size')} min={0.001} max={2048} onCommit={vecCommit('size')} />}
                {vis('Position') && <Vec3Row name="Position" value={vec('position')} onCommit={vecCommit('position')} />}
                {vis('Orientation') && <Vec3Row name="Orientation" value={vec('orientation')} onCommit={vecCommit('orientation')} />}
              </Section>
            </>
          )}
          {!has && insts.length > 0 && <Text style={p.empty}>This {first.className} has no parts yet.</Text>}
        </ScrollView>
      )}
      <ColorPicker visible={picker} value={color ?? '#a3a2a5'} onPick={(h) => set({ color: h }, 'Color')} onClose={() => setPicker(false)} />
    </View>
  );
}

const p = StyleSheet.create({
  filterBar: { flexDirection: 'row', alignItems: 'center', height: 30, marginHorizontal: 6, marginVertical: 4, paddingHorizontal: 8, borderRadius: 4, backgroundColor: T.panelAlt, borderWidth: 1, borderColor: T.divider, gap: 6 },
  filterInput: { flex: 1, minWidth: 0, color: T.text, fontSize: 12, paddingVertical: 0, height: 28 },
  empty: { color: T.dim, padding: 12, fontSize: 12 },
  sectionHead: { flexDirection: 'row', alignItems: 'center', height: 26, paddingHorizontal: 4, backgroundColor: T.panelHeader, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: T.divider, gap: 4 },
  sectionTitle: { color: T.text, fontSize: 12, fontWeight: '700' },
  row: { flexDirection: 'row', height: ROW, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: T.divider },
  nameCell: { width: NAME_COL, justifyContent: 'center', paddingRight: 4, borderRightWidth: StyleSheet.hairlineWidth, borderRightColor: T.divider },
  nameText: { color: T.text, fontSize: 12 },
  valueCell: { flex: 1, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 4, gap: 6 },
  valueText: { color: T.text, fontSize: 12, flex: 1 },
  readOnly: { color: T.dim },
  input: { flex: 1, height: ROW - 2, color: T.text, fontSize: 12, paddingVertical: 0, paddingHorizontal: 4 },
  checkHit: { height: ROW, paddingHorizontal: 4, justifyContent: 'center' },
  check: { width: 16, height: 16, borderRadius: 3, borderWidth: 1.5, borderColor: T.dim, alignItems: 'center', justifyContent: 'center' },
  checkMark: { color: '#fff', fontSize: 11, fontWeight: '900', lineHeight: 13 },
  enumBtn: { flex: 1, height: ROW, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 4 },
  swatch: { width: 16, height: 16, borderRadius: 2, borderWidth: 1, borderColor: '#000' },
});
