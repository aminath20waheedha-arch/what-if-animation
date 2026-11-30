import React from 'react';
import { FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Icon } from './icons';
import { LogLine, OutputPrefs, useStudio } from './store';
import { T } from './theme';

/** Output (docs/STUDIO_REFERENCE.md §8): type filter, text filter, timestamps, Clear. */
const LEVELS: [OutputPrefs['level'], string][] = [['all', 'All'], ['info', 'Info'], ['warn', 'Warning'], ['error', 'Error']];
const COLOR = { info: T.text, warn: '#ffb84d', error: '#ff5c5c' };

const stamp = (t: number) => {
  const d = new Date(t);
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
};

export function Output() {
  const output = useStudio((s) => s.output);
  const prefs = useStudio((s) => s.outputPrefs);
  const { setOutputPrefs, clearOutput } = useStudio.getState();
  const text = prefs.text.trim().toLowerCase();
  const lines = output.filter((l: LogLine) => (prefs.level === 'all' || l.level === prefs.level) && (!text || l.text.toLowerCase().includes(text)));
  return (
    <View style={{ flex: 1 }}>
      <View style={o.bar}>
        {LEVELS.map(([k, label]) => (
          <Pressable key={k} style={[o.chip, prefs.level === k && o.chipOn]} onPress={() => setOutputPrefs({ level: k })} accessibilityRole="button" accessibilityState={{ selected: prefs.level === k }}>
            <Text style={[o.chipText, prefs.level === k && { color: '#fff' }]}>{label}</Text>
          </Pressable>
        ))}
        <View style={o.search}>
          <Icon name="search" size={12} color={T.faint} />
          <TextInput style={o.searchInput} value={prefs.text} onChangeText={(t) => setOutputPrefs({ text: t })} placeholder="Filter" placeholderTextColor={T.faint} autoCapitalize="none" autoCorrect={false} />
        </View>
        <Pressable style={[o.chip, prefs.timestamps && o.chipOn]} onPress={() => setOutputPrefs({ timestamps: !prefs.timestamps })} accessibilityLabel="Show timestamps">
          <Text style={[o.chipText, prefs.timestamps && { color: '#fff' }]}>Time</Text>
        </Pressable>
        <Pressable style={o.chip} onPress={clearOutput} accessibilityLabel="Clear output (Ctrl+K)"><Icon name="delete" size={13} color={T.dim} /></Pressable>
      </View>
      <FlatList
        data={[...lines].reverse()}
        keyExtractor={(l) => String(l.id)}
        renderItem={({ item }) => (
          <Text style={[o.line, { color: COLOR[item.level] }]} selectable>
            {prefs.timestamps ? <Text style={{ color: T.faint }}>{stamp(item.time)}  </Text> : null}
            {item.text}
          </Text>
        )}
        ListEmptyComponent={<Text style={[o.line, { color: T.faint }]}>No output.</Text>}
      />
    </View>
  );
}

const o = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 6, paddingVertical: 4, borderBottomWidth: 1, borderBottomColor: T.divider },
  chip: { height: 26, paddingHorizontal: 8, borderRadius: 4, justifyContent: 'center', alignItems: 'center', backgroundColor: T.panelAlt },
  chipOn: { backgroundColor: T.accentDim },
  chipText: { color: T.dim, fontSize: 11, fontWeight: '600' },
  search: { flex: 1, flexDirection: 'row', alignItems: 'center', height: 26, paddingHorizontal: 6, borderRadius: 4, backgroundColor: T.panelAlt, gap: 4, minWidth: 60 },
  searchInput: { flex: 1, color: T.text, fontSize: 11, paddingVertical: 0, height: 24 },
  line: { fontFamily: 'monospace', fontSize: 11, paddingHorizontal: 8, paddingVertical: 2 },
});
