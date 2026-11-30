import React, { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { PlayControls } from './src/Controls';
import { Icon, vanillaActive } from './src/icons';
import { PanelHost } from './src/Panels';
import { Input } from './src/physics';
import { loadJournal, saveJournal } from './src/persist';
import { Ribbon } from './src/Ribbon';
import { useStudio } from './src/store';
import { T, TOUCH } from './src/theme';
import { Viewport } from './src/Viewport';
import { SheetKind, WorldSheet } from './src/WorldSheet';

function usePersistence() {
  const dirty = useStudio((s) => s.dirty);
  const loaded = useRef(false);
  useEffect(() => {
    const st = useStudio.getState();
    loadJournal()
      .then(({ journal, source }) => {
        if (journal) { st.loadJournal(journal); st.log(`Loaded world (${source}, ${journal.ops.length} journal ops)`); }
        else st.log('New world');
      })
      .catch((e) => st.log(`Could not load: ${e}`, 'error'))
      .finally(() => { loaded.current = true; });
    st.log(vanillaActive ? 'Icons: Vanilla (local, personal use)' : 'Icons: Lucide fallback');
  }, []);
  // Debounced autosave of the journal after every change.
  useEffect(() => {
    if (!loaded.current || dirty === 0) return;
    const id = setTimeout(() => {
      saveJournal(useStudio.getState().journal).catch((e) => useStudio.getState().log(`Autosave failed: ${e}`, 'error'));
    }, 600);
    return () => clearTimeout(id);
  }, [dirty]);
}

function Studio() {
  const mode = useStudio((s) => s.mode);
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const landscape = width > height;
  const input = useRef<Input>({ move: [0, 0], jump: false });
  const fps = useRef(0);
  const [panelsOpen, setPanelsOpen] = useState(true);
  const [sheet, setSheet] = useState<SheetKind>(null);
  const anyPanel = useStudio((s) => Object.values(s.panels).some(Boolean));
  usePersistence();

  if (mode === 'play') {
    return (
      <View style={st.root}>
        <Viewport input={input} fps={fps} />
        <PlayControls input={input} fps={fps} />
      </View>
    );
  }

  const showPanels = panelsOpen && anyPanel;
  const panel = showPanels ? (
    <View style={landscape
      ? [st.side, { width: Math.min(340, width * 0.38), paddingRight: insets.right }]
      : [st.bottom, { height: Math.round(height * 0.42), paddingBottom: insets.bottom }]}>
      <PanelHost onClose={() => setPanelsOpen(false)} />
    </View>
  ) : null;

  return (
    <View style={st.root}>
      <View style={{ paddingTop: insets.top, paddingLeft: insets.left, paddingRight: insets.right, backgroundColor: T.panel }}>
        <Ribbon onExport={() => setSheet('export')} onPublish={() => setSheet('publish')} />
      </View>
      <View style={{ flex: 1, flexDirection: landscape ? 'row' : 'column' }}>
        <View style={{ flex: 1 }}>
          <Viewport input={input} fps={fps} />
          {!showPanels && (
            <Pressable style={[st.fab, { right: insets.right + 12, bottom: insets.bottom + 12 }]} onPress={() => setPanelsOpen(true)} accessibilityLabel="Show panels">
              <Icon name="explorer" size={22} color="#fff" />
              <Text style={{ color: '#fff', fontWeight: '700' }}>Panels</Text>
            </Pressable>
          )}
        </View>
        {panel}
      </View>
      <WorldSheet kind={sheet} onClose={() => setSheet(null)} />
    </View>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <Studio />
    </SafeAreaProvider>
  );
}

const st = StyleSheet.create({
  root: { flex: 1, backgroundColor: T.bg },
  side: { borderLeftWidth: 1, borderLeftColor: T.border, backgroundColor: T.panel },
  bottom: { borderTopWidth: 1, borderTopColor: T.border, backgroundColor: T.panel },
  fab: { position: 'absolute', minHeight: TOUCH, paddingHorizontal: 14, borderRadius: 22, backgroundColor: T.accent, flexDirection: 'row', alignItems: 'center', gap: 8 },
});
