import React, { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { cam } from './camera';
import { Icon, IconName } from './icons';
import { Shape, Vec3 } from './model';
import { PREFABS } from './prefabs';
import { useStudio } from './store';
import { T } from './theme';

/**
 * Toolbox (docs/STUDIO_REFERENCE.md §7). The desktop has Creator Store / Inventory / Recent /
 * Creations backed by the online store. BlockStudio has no store, so it offers Basic Parts,
 * Models (built-in prefabs) and Recent, with the same search box. Tap inserts at the camera focus.
 */
type Section = 'parts' | 'models' | 'recent';
interface Item { key: string; label: string; icon: IconName; tint: string; insert: () => void }

const SHAPE_ITEMS: { shape: Shape; label: string; icon: IconName }[] = [
  { shape: 'Block', label: 'Block', icon: 'part' }, { shape: 'Ball', label: 'Sphere', icon: 'ball' },
  { shape: 'Wedge', label: 'Wedge', icon: 'wedge' }, { shape: 'CornerWedge', label: 'Corner Wedge', icon: 'wedge' },
  { shape: 'Cylinder', label: 'Cylinder', icon: 'cylinder' },
];

export function Toolbox() {
  const [section, setSection] = useState<Section>('parts');
  const [q, setQ] = useState('');
  const recent = useStudio((s) => s.recentInserts);
  const st = useStudio.getState;
  const at = (): Vec3 => [Math.round(cam.target[0]), 0, Math.round(cam.target[2])];

  const all: Item[] = [
    ...SHAPE_ITEMS.map((s) => ({
      key: 'part:' + s.shape, label: s.label, icon: s.icon, tint: T.iPart,
      insert: () => { const a = at(); st().insertPart(s.shape, [a[0], s.shape === 'Block' || s.shape === 'Wedge' ? 0.5 : 1, a[2]]); },
    })),
    ...PREFABS.filter((pf) => pf.key !== 'futsal' && pf.key !== 'pitch').map((pf) => ({
      key: 'model:' + pf.key, label: pf.label, icon: (pf.key === 'spawn' ? 'spawn' : 'model') as IconName, tint: pf.key === 'spawn' ? '#9fd36a' : T.iModel,
      insert: () => st().insertInstances(pf.build(at()), `Insert ${pf.label}`),
    })),
  ];
  const byKey = new Map(all.map((i) => [i.key, i]));
  const list = section === 'recent'
    ? recent.map((k) => byKey.get(k)).filter(Boolean) as Item[]
    : all.filter((i) => i.key.startsWith(section === 'parts' ? 'part:' : 'model:'));
  const shown = q.trim() ? list.filter((i) => i.label.toLowerCase().includes(q.trim().toLowerCase())) : list;

  return (
    <View style={{ flex: 1 }}>
      <View style={t.tabs}>
        {([['parts', 'Basic Parts'], ['models', 'Models'], ['recent', 'Recent']] as [Section, string][]).map(([k, label]) => (
          <Pressable key={k} style={[t.tab, section === k && t.tabOn]} onPress={() => setSection(k)} accessibilityRole="tab" accessibilityState={{ selected: section === k }}>
            <Text style={[t.tabText, section === k && { color: '#fff' }]}>{label}</Text>
          </Pressable>
        ))}
      </View>
      <View style={t.search}>
        <Icon name="search" size={13} color={T.faint} />
        <TextInput style={t.searchInput} value={q} onChangeText={setQ} placeholder="Search" placeholderTextColor={T.faint} autoCapitalize="none" autoCorrect={false} />
      </View>
      <ScrollView contentContainerStyle={t.grid}>
        {shown.map((i) => (
          <Pressable key={i.key} style={({ pressed }) => [t.card, pressed && { backgroundColor: T.tabOn }]} onPress={() => { i.insert(); st().noteInsert(i.key); }} accessibilityRole="button" accessibilityLabel={`Insert ${i.label}`}>
            <View style={t.thumb}><Icon name={i.icon} size={28} color={i.tint} /></View>
            <Text style={t.label} numberOfLines={2}>{i.label}</Text>
          </Pressable>
        ))}
        {!shown.length && <Text style={t.empty}>{section === 'recent' ? 'Items you insert show up here.' : 'No matches.'}</Text>}
      </ScrollView>
    </View>
  );
}

const t = StyleSheet.create({
  tabs: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: T.divider },
  tab: { flex: 1, height: 32, alignItems: 'center', justifyContent: 'center', borderBottomWidth: 2, borderBottomColor: 'transparent' },
  tabOn: { borderBottomColor: T.accent },
  tabText: { color: T.dim, fontSize: 12, fontWeight: '600' },
  search: { flexDirection: 'row', alignItems: 'center', height: 30, margin: 6, paddingHorizontal: 8, borderRadius: 4, backgroundColor: T.panelAlt, borderWidth: 1, borderColor: T.divider, gap: 6 },
  searchInput: { flex: 1, color: T.text, fontSize: 12, paddingVertical: 0, height: 28 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: 4, paddingBottom: 12 },
  card: { width: 76, margin: 3, borderRadius: 6, padding: 4, alignItems: 'center' },
  thumb: { width: 64, height: 56, borderRadius: 4, backgroundColor: T.panelAlt, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: T.divider },
  label: { color: T.text, fontSize: 11, marginTop: 4, textAlign: 'center' },
  empty: { color: T.dim, fontSize: 12, padding: 8 },
});
