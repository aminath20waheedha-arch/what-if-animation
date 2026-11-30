import React, { useMemo } from 'react';
import { FlatList, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { cam } from './camera';
import { patchProps, partsIn, rename } from './edits';
import { Icon, IconName } from './icons';
import { Instance, MATERIALS, PALETTE, PartProps, SHAPES, Vec3, World, clampSize, isService } from './model';
import { PREFABS } from './prefabs';
import { PanelName, useStudio } from './store';
import { T, TOUCH } from './theme';
import { NumField, SmallButton, TextField, Toggle } from './widgets';

// ---------------- Explorer ----------------

const CLASS_TINT: Record<string, string> = {
  Workspace: '#5aa9ff', Lighting: T.iLight, ReplicatedStorage: T.iStorage, ServerScriptService: T.iScript,
  StarterGui: T.iGui, Model: T.iModel, Folder: T.iFolder, SpawnLocation: '#9fd36a',
};
const CLASS_ICON: Record<string, IconName> = {
  Workspace: 'workspace', Lighting: 'lighting', ReplicatedStorage: 'replicatedStorage',
  ServerScriptService: 'serverScriptService', StarterGui: 'starterGui', Model: 'model', Folder: 'folder', SpawnLocation: 'spawn',
};
const SHAPE_ICON: Record<string, IconName> = { Block: 'part', Ball: 'ball', Cylinder: 'cylinder', Wedge: 'wedge' };

interface Row { inst: Instance; depth: number; hasKids: boolean }

function flatten(w: World, expanded: Record<string, boolean>): Row[] {
  const rows: Row[] = [];
  const kidsOf = new Map<string, Instance[]>();
  for (const id of w.order) {
    const i = w.byId[id];
    if (i.parent) (kidsOf.get(i.parent) ?? kidsOf.set(i.parent, []).get(i.parent)!).push(i);
  }
  const walk = (inst: Instance, depth: number) => {
    const kids = kidsOf.get(inst.id) ?? [];
    rows.push({ inst, depth, hasKids: kids.length > 0 });
    if (expanded[inst.id]) for (const k of kids) walk(k, depth + 1);
  };
  for (const id of w.order) if (!w.byId[id].parent) walk(w.byId[id], 0);
  return rows;
}

export function Explorer() {
  const world = useStudio((s) => s.world);
  const expanded = useStudio((s) => s.expanded);
  const selection = useStudio((s) => s.selection);
  const multi = useStudio((s) => s.multi);
  const { toggleExpanded, setSelection } = useStudio.getState();
  const rows = useMemo(() => flatten(world, expanded), [world, expanded]);
  const onTap = (inst: Instance) => {
    if (isService(inst.className)) { toggleExpanded(inst.id); return; }
    if (multi) setSelection(selection.includes(inst.id) ? selection.filter((x) => x !== inst.id) : [...selection, inst.id]);
    else setSelection([inst.id]);
  };
  return (
    <FlatList
      data={rows}
      keyExtractor={(r) => r.inst.id}
      initialNumToRender={30}
      windowSize={7}
      getItemLayout={(_d, i) => ({ length: TOUCH, offset: TOUCH * i, index: i })}
      renderItem={({ item }) => {
        const sel = selection.includes(item.inst.id);
        const icon = item.inst.props ? (item.inst.className === 'SpawnLocation' ? 'spawn' : SHAPE_ICON[item.inst.props.shape]) : CLASS_ICON[item.inst.className] ?? 'part';
        return (
          <View style={[p.row, sel && { backgroundColor: T.accentDim }]}>
            <View style={{ width: item.depth * 14 }} />
            <Pressable style={p.chev} onPress={() => item.hasKids && toggleExpanded(item.inst.id)} accessibilityLabel={expanded[item.inst.id] ? 'Collapse' : 'Expand'}>
              {item.hasKids ? <Icon name={expanded[item.inst.id] ? 'chevronDown' : 'chevronRight'} size={16} color={T.dim} /> : null}
            </Pressable>
            <Pressable style={p.rowMain} onPress={() => onTap(item.inst)} accessibilityRole="button" accessibilityState={{ selected: sel }}>
              <Icon name={icon} size={18} color={item.inst.props && item.inst.className === 'Part' ? T.iPart : CLASS_TINT[item.inst.className] ?? T.text} />
              <Text style={p.rowText} numberOfLines={1}>{item.inst.name}</Text>
            </Pressable>
          </View>
        );
      }}
    />
  );
}

// ---------------- Properties ----------------

function Section({ title, children: kids }: { title: string; children: React.ReactNode }) {
  return (
    <View style={p.section}>
      <Text style={p.sectionTitle}>{title}</Text>
      {kids}
    </View>
  );
}

function PropRow({ label, children: kids }: { label: string; children: React.ReactNode }) {
  return (
    <View style={p.propRow}>
      <Text style={p.propLabel}>{label}</Text>
      <View style={p.propValue}>{kids}</View>
    </View>
  );
}

function Vec3Row({ label, value, onCommit, min, max }: { label: string; value: Vec3; onCommit: (axis: number, v: number) => void; min?: number; max?: number }) {
  const colors = [T.axisX, T.axisY, T.axisZ];
  return (
    <PropRow label={label}>
      {(['X', 'Y', 'Z'] as const).map((a, i) => (
        <NumField key={a} label={a} color={colors[i]} value={value[i]} min={min} max={max} onCommit={(v) => onCommit(i, v)} />
      ))}
    </PropRow>
  );
}

export function Properties() {
  const world = useStudio((s) => s.world);
  const selection = useStudio((s) => s.selection);
  const apply = useStudio((s) => s.apply);
  if (!selection.length) return <Text style={p.empty}>Select something in the viewport or Explorer.</Text>;
  const first = world.byId[selection[0]];
  if (!first) return null;
  const ps = partsIn(world, selection);
  const directParts = selection.map((id) => world.byId[id]).filter((i) => i?.props);
  // Properties edit the selected parts directly. For Models, they edit every part inside.
  const targets = directParts.length === selection.length ? directParts : ps;
  const ref = targets[0]?.props;
  const set = (patch: Partial<PartProps> | ((pp: PartProps) => Partial<PartProps>), label: string) =>
    apply(patchProps(world, targets.map((t) => t.id), patch), label);
  const setAxis = (key: 'size' | 'position' | 'orientation', axis: number, v: number) =>
    set((pp) => {
      const next: Vec3 = [...pp[key]];
      next[axis] = key === 'size' ? clampSize(v) : v;
      return { [key]: next };
    }, key[0].toUpperCase() + key.slice(1));

  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: 40 }}>
      <Section title={selection.length > 1 ? `${selection.length} selected` : first.className}>
        {selection.length === 1 && (
          <PropRow label="Name">
            <TextField value={first.name} onCommit={(v) => apply(rename(world, first.id, v), 'Rename')} />
          </PropRow>
        )}
        {targets.length > 1 && <Text style={p.hint}>Edits apply to {targets.length} parts. Values shown are from the first.</Text>}
      </Section>
      {ref && (
        <>
          <Section title="Behavior">
            <PropRow label="Anchored"><Toggle label="Anchored" value={ref.anchored} onChange={(v) => set({ anchored: v }, 'Anchored')} /></PropRow>
            <PropRow label="CanCollide"><Toggle label="CanCollide" value={ref.canCollide} onChange={(v) => set({ canCollide: v }, 'CanCollide')} /></PropRow>
          </Section>
          <Section title="Appearance">
            <PropRow label="Color">
              <TextField value={ref.color} onCommit={(v) => /^#?[0-9a-f]{6}$/i.test(v.trim()) && set({ color: ('#' + v.trim().replace('#', '')).toLowerCase() }, 'Color')} />
            </PropRow>
            <View style={p.swatches}>
              {PALETTE.map((c) => (
                <Pressable key={c} accessibilityLabel={`Color ${c}`} onPress={() => set({ color: c }, 'Color')} style={[p.swatch, { backgroundColor: c }, ref.color === c && p.swatchOn]} />
              ))}
            </View>
            <PropRow label="Material">
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                {MATERIALS.map((m) => <SmallButton key={m} label={m} active={ref.material === m} onPress={() => set({ material: m }, 'Material')} />)}
              </ScrollView>
            </PropRow>
            <PropRow label="Transparency">
              <NumField value={ref.transparency} min={0} max={1} onCommit={(v) => set({ transparency: v }, 'Transparency')} />
            </PropRow>
            <PropRow label="Shape">
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                {SHAPES.map((sh) => <SmallButton key={sh} label={sh} active={ref.shape === sh} onPress={() => set({ shape: sh }, 'Shape')} />)}
              </ScrollView>
            </PropRow>
          </Section>
          <Section title="Transform">
            <Vec3Row label="Size" value={ref.size} min={0.05} max={2048} onCommit={(a, v) => setAxis('size', a, v)} />
            <Vec3Row label="Position" value={ref.position} onCommit={(a, v) => setAxis('position', a, v)} />
            <Vec3Row label="Orientation" value={ref.orientation} onCommit={(a, v) => setAxis('orientation', a, ((v + 180) % 360 + 360) % 360 - 180)} />
          </Section>
        </>
      )}
    </ScrollView>
  );
}

// ---------------- Toolbox ----------------

export function Toolbox() {
  const { insertPart, insertInstances } = useStudio.getState();
  const at = (): Vec3 => [Math.round(cam.target[0]), 0, Math.round(cam.target[2])];
  const basic: { shape: 'Block' | 'Ball' | 'Cylinder' | 'Wedge'; icon: IconName }[] = [
    { shape: 'Block', icon: 'part' }, { shape: 'Ball', icon: 'ball' }, { shape: 'Cylinder', icon: 'cylinder' }, { shape: 'Wedge', icon: 'wedge' },
  ];
  return (
    <ScrollView contentContainerStyle={p.grid}>
      {basic.map((b) => (
        <Pressable key={b.shape} style={p.card} onPress={() => { const a = at(); insertPart(b.shape, [a[0], b.shape === 'Ball' || b.shape === 'Cylinder' ? 1 : 0.5, a[2]]); }} accessibilityRole="button" accessibilityLabel={`Insert ${b.shape}`}>
          <Icon name={b.icon} size={30} />
          <Text style={p.cardText}>{b.shape}</Text>
        </Pressable>
      ))}
      {PREFABS.filter((pf) => pf.key !== 'futsal' && pf.key !== 'pitch').map((pf) => (
        <Pressable key={pf.key} style={p.card} onPress={() => insertInstances(pf.build(at()), `Insert ${pf.label}`)} accessibilityRole="button" accessibilityLabel={`Insert ${pf.label}`}>
          <Icon name={pf.key === 'spawn' ? 'spawn' : 'model'} size={30} />
          <Text style={p.cardText}>{pf.label}</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

// ---------------- Output ----------------

export function Output() {
  const output = useStudio((s) => s.output);
  const clear = useStudio((s) => s.clearOutput);
  const color = { info: T.text, warn: T.warn, error: T.danger };
  return (
    <View style={{ flex: 1 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'flex-end' }}>
        <SmallButton label="Clear" onPress={clear} />
      </View>
      <FlatList
        data={[...output].reverse()}
        keyExtractor={(l) => String(l.id)}
        renderItem={({ item }) => (
          <Text style={[p.log, { color: color[item.level] }]}>
            <Text style={{ color: T.dim }}>{new Date(item.time).toLocaleTimeString()}  </Text>
            {item.text}
          </Text>
        )}
      />
    </View>
  );
}

// ---------------- Docked panel frame ----------------

export function DockPanel({ title, onClose, children: kids }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <View style={p.dock}>
      <View style={p.dockHead}>
        <View style={{ width: TOUCH }} />
        <Text style={p.dockTitle}>{title}</Text>
        <Pressable style={p.close} onPress={onClose} accessibilityLabel={`Close ${title}`}><Icon name="close" size={16} color={T.dim} /></Pressable>
      </View>
      <View style={{ flex: 1 }}>{kids}</View>
    </View>
  );
}

// ---------------- Host ----------------

const PANEL_META: Record<PanelName, { label: string; icon: IconName; C: React.ComponentType }> = {
  explorer: { label: 'Explorer', icon: 'explorer', C: Explorer },
  properties: { label: 'Properties', icon: 'properties', C: Properties },
  toolbox: { label: 'Toolbox', icon: 'toolbox', C: Toolbox },
  output: { label: 'Output', icon: 'output', C: Output },
};

/** Tabbed host for the open panels: docked on the side in landscape, a bottom sheet in portrait. */
export function PanelHost({ onClose }: { onClose: () => void }) {
  const panels = useStudio((s) => s.panels);
  const active = useStudio((s) => s.activePanel);
  const showPanel = useStudio((s) => s.showPanel);
  const togglePanel = useStudio((s) => s.togglePanel);
  const open = (Object.keys(PANEL_META) as PanelName[]).filter((k) => panels[k]);
  const current = open.includes(active) ? active : open[0];
  if (!current) return null;
  const { C } = PANEL_META[current];
  return (
    <View style={p.host}>
      <View style={p.hostTabs}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          {open.map((k) => (
            <Pressable key={k} style={[p.hostTab, k === current && p.hostTabOn]} onPress={() => showPanel(k)} onLongPress={() => togglePanel(k)} accessibilityRole="tab">
              <Icon name={PANEL_META[k].icon} size={16} color={k === current ? '#fff' : T.dim} />
              <Text style={[p.hostTabText, k === current && { color: '#fff' }]}>{PANEL_META[k].label}</Text>
            </Pressable>
          ))}
        </ScrollView>
        <Pressable style={p.close} onPress={onClose} accessibilityLabel="Hide panels"><Icon name="close" size={18} color={T.dim} /></Pressable>
      </View>
      <View style={{ flex: 1 }}><C /></View>
    </View>
  );
}

const p = StyleSheet.create({
  row: { height: TOUCH, flexDirection: 'row', alignItems: 'center' },
  chev: { width: 28, height: TOUCH, alignItems: 'center', justifyContent: 'center' },
  rowMain: { flex: 1, height: TOUCH, flexDirection: 'row', alignItems: 'center', gap: 8, paddingRight: 8 },
  rowText: { color: T.text, fontSize: 14, flexShrink: 1 },
  empty: { color: T.dim, padding: 16 },
  hint: { color: T.dim, fontSize: 12, marginVertical: 4 },
  section: { paddingHorizontal: 8, paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: T.border },
  sectionTitle: { color: T.dim, fontWeight: '800', fontSize: 12, marginBottom: 4, textTransform: 'uppercase' },
  propRow: { flexDirection: 'row', alignItems: 'center', minHeight: TOUCH + 4 },
  propLabel: { color: T.text, width: 92, fontSize: 13 },
  propValue: { flex: 1, flexDirection: 'row', alignItems: 'center' },
  swatches: { flexDirection: 'row', flexWrap: 'wrap', marginVertical: 4 },
  swatch: { width: TOUCH, height: TOUCH, borderRadius: 8, margin: 3, borderWidth: 2, borderColor: 'transparent' },
  swatchOn: { borderColor: '#fff' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', padding: 6 },
  card: { width: 96, height: 84, margin: 4, borderRadius: 10, backgroundColor: T.panelAlt, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: T.border },
  cardText: { color: T.text, fontSize: 12, marginTop: 6, textAlign: 'center' },
  log: { fontFamily: 'monospace', fontSize: 12, paddingHorizontal: 8, paddingVertical: 3 },
  host: { flex: 1, backgroundColor: T.panel },
  hostTabs: { flexDirection: 'row', alignItems: 'center', borderBottomWidth: 1, borderBottomColor: T.border },
  hostTab: { minHeight: TOUCH, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 6 },
  hostTabOn: { backgroundColor: T.accentDim },
  hostTabText: { color: T.dim, fontWeight: '700', fontSize: 13 },
  close: { width: TOUCH, height: TOUCH, alignItems: 'center', justifyContent: 'center' },
  dock: { flex: 1, backgroundColor: T.panel },
  dockHead: { flexDirection: 'row', alignItems: 'center', backgroundColor: T.panelHeader, borderBottomWidth: 1, borderBottomColor: T.border, height: 36 },
  dockTitle: { flex: 1, textAlign: 'center', color: T.dim, fontSize: 13, fontWeight: '600' },
});

