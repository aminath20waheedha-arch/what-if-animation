import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Explorer } from './ExplorerPanel';
import { Icon, IconName } from './icons';
import { Output } from './OutputPanel';
import { Properties } from './PropertiesPanel';
import { PanelName, useStudio } from './store';
import { T } from './theme';
import { Toolbox } from './ToolboxPanel';

export { Explorer, Output, Properties, Toolbox };

/** Docked window frame: compact title bar with the window name and a close button. */
export function DockPanel({ title, onClose, children: kids }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <View style={p.dock}>
      <View style={p.dockHead}>
        <Text style={p.dockTitle} numberOfLines={1}>{title}</Text>
        <Pressable style={p.close} onPress={onClose} accessibilityLabel={`Close ${title}`} hitSlop={6}><Icon name="close" size={14} color={T.dim} /></Pressable>
      </View>
      <View style={{ flex: 1 }}>{kids}</View>
    </View>
  );
}

const PANEL_META: Record<PanelName, { label: string; icon: IconName; C: React.ComponentType }> = {
  explorer: { label: 'Explorer', icon: 'explorer', C: Explorer },
  properties: { label: 'Properties', icon: 'properties', C: Properties },
  toolbox: { label: 'Toolbox', icon: 'toolbox', C: Toolbox },
  output: { label: 'Output', icon: 'output', C: Output },
};

/** Portrait: the open windows share one sheet, switched by tabs (like a tabbed dock group). */
export function PanelHost({ onClose }: { onClose: () => void }) {
  const panels = useStudio((s) => s.panels);
  const active = useStudio((s) => s.activePanel);
  const showPanel = useStudio((s) => s.showPanel);
  const open = (Object.keys(PANEL_META) as PanelName[]).filter((k) => panels[k]);
  const current = open.includes(active) ? active : open[0];
  if (!current) return null;
  const { C } = PANEL_META[current];
  return (
    <View style={p.dock}>
      <View style={p.hostTabs}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          {open.map((k) => (
            <Pressable key={k} style={[p.hostTab, k === current && p.hostTabOn]} onPress={() => showPanel(k)} accessibilityRole="tab" accessibilityState={{ selected: k === current }}>
              <Icon name={PANEL_META[k].icon} size={13} color={k === current ? '#fff' : T.dim} />
              <Text style={[p.hostTabText, k === current && { color: '#fff' }]}>{PANEL_META[k].label}</Text>
            </Pressable>
          ))}
        </ScrollView>
        <Pressable style={p.close} onPress={onClose} accessibilityLabel="Hide windows" hitSlop={6}><Icon name="chevronDown" size={16} color={T.dim} /></Pressable>
      </View>
      <View style={{ flex: 1 }}><C /></View>
    </View>
  );
}

const p = StyleSheet.create({
  dock: { flex: 1, backgroundColor: T.panel },
  dockHead: { flexDirection: 'row', alignItems: 'center', height: 26, paddingLeft: 8, backgroundColor: T.panelHeader, borderBottomWidth: 1, borderBottomColor: T.border },
  dockTitle: { flex: 1, color: T.dim, fontSize: 12, fontWeight: '600' },
  close: { width: 32, height: 26, alignItems: 'center', justifyContent: 'center' },
  hostTabs: { flexDirection: 'row', alignItems: 'center', height: 30, backgroundColor: T.panelHeader, borderBottomWidth: 1, borderBottomColor: T.border },
  hostTab: { height: 30, paddingHorizontal: 10, flexDirection: 'row', alignItems: 'center', gap: 5 },
  hostTabOn: { backgroundColor: T.panel, borderTopWidth: 2, borderTopColor: T.accent },
  hostTabText: { color: T.dim, fontWeight: '600', fontSize: 12 },
});
