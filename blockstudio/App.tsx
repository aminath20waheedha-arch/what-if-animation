import React, { useEffect, useRef, useState } from 'react';
import { BackHandler, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { PlayControls } from './src/Controls';
import { Icon, vanillaActive } from './src/icons';
import { DockPanel, Explorer, Output, PanelHost, Properties, Toolbox } from './src/Panels';
import { Input } from './src/physics';
import { Ribbon } from './src/Ribbon';
import { useSession } from './src/session';
import { StartPage } from './src/StartPage';
import { useStudio } from './src/store';
import { T, TOUCH } from './src/theme';
import { Viewport } from './src/Viewport';
import { SheetKind, WorldSheet } from './src/WorldSheet';

/** Debounced autosave of the open project after every journal change. */
function useAutosave() {
  const dirty = useStudio((s) => s.dirty);
  const first = useRef(dirty);
  useEffect(() => {
    if (dirty === first.current) return;
    const id = setTimeout(() => {
      useSession.getState().save().catch((e) => useStudio.getState().log(`Autosave failed: ${e}`, 'error'));
    }, 800);
    return () => clearTimeout(id);
  }, [dirty]);
}

function Editor() {
  const mode = useStudio((s) => s.mode);
  const panels = useStudio((s) => s.panels);
  const togglePanel = useStudio((s) => s.togglePanel);
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const landscape = width > height;
  const input = useRef<Input>({ move: [0, 0], jump: false });
  const fps = useRef(0);
  const [sheetOpen, setSheetOpen] = useState(true);
  const [sheet, setSheet] = useState<SheetKind>(null);
  useAutosave();

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (useStudio.getState().mode === 'play') { useStudio.getState().setMode('edit'); return true; }
      useSession.getState().closeToHome();
      return true;
    });
    return () => sub.remove();
  }, []);

  if (mode === 'play') {
    return (
      <View style={st.root}>
        <Viewport input={input} fps={fps} />
        <PlayControls input={input} fps={fps} />
      </View>
    );
  }

  const anyPanel = Object.values(panels).some(Boolean);
  const dockW = Math.min(320, Math.round(width * 0.32));

  return (
    <View style={st.root}>
      <View style={{ paddingTop: insets.top, paddingLeft: insets.left, paddingRight: insets.right, backgroundColor: T.bar }}>
        <Ribbon onExport={() => setSheet('export')} onPublish={() => setSheet('publish')} />
      </View>
      {landscape ? (
        <View style={{ flex: 1, flexDirection: 'row', paddingBottom: insets.bottom }}>
          {panels.toolbox && (
            <View style={[st.dockLeft, { width: dockW, paddingLeft: insets.left }]}>
              <DockPanel title="Toolbox" onClose={() => togglePanel('toolbox')}><Toolbox /></DockPanel>
            </View>
          )}
          <View style={{ flex: 1 }}>
            <View style={{ flex: 1 }}><Viewport input={input} fps={fps} /></View>
            {panels.output && (
              <View style={st.outputDock}>
                <DockPanel title="Output" onClose={() => togglePanel('output')}><Output /></DockPanel>
              </View>
            )}
          </View>
          {(panels.explorer || panels.properties) && (
            <View style={[st.dockRight, { width: dockW, paddingRight: insets.right }]}>
              {panels.explorer && <View style={{ flex: 1 }}><DockPanel title="Explorer" onClose={() => togglePanel('explorer')}><Explorer /></DockPanel></View>}
              {panels.explorer && panels.properties && <View style={st.splitter} />}
              {panels.properties && <View style={{ flex: 1.2 }}><DockPanel title="Properties" onClose={() => togglePanel('properties')}><Properties /></DockPanel></View>}
            </View>
          )}
        </View>
      ) : (
        <View style={{ flex: 1 }}>
          <View style={{ flex: 1 }}>
            <Viewport input={input} fps={fps} />
            {!(sheetOpen && anyPanel) && (
              <Pressable style={[st.fab, { right: insets.right + 12, bottom: insets.bottom + 12 }]} onPress={() => setSheetOpen(true)} accessibilityLabel="Show panels">
                <Icon name="explorer" size={20} color="#fff" />
                <Text style={{ color: '#fff', fontWeight: '700' }}>Panels</Text>
              </Pressable>
            )}
          </View>
          {sheetOpen && anyPanel && (
            <View style={[st.bottom, { height: Math.round(height * 0.42), paddingBottom: insets.bottom }]}>
              <PanelHost onClose={() => setSheetOpen(false)} />
            </View>
          )}
        </View>
      )}
      <WorldSheet kind={sheet} onClose={() => setSheet(null)} />
    </View>
  );
}

function Root() {
  const screen = useSession((s) => s.screen);
  useEffect(() => {
    useSession.getState().init();
    useStudio.getState().log(vanillaActive ? 'Icons: Vanilla (local, personal use)' : 'Icons: Lucide fallback');
  }, []);
  return screen === 'home' ? <StartPage /> : <Editor />;
}

export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <Root />
    </SafeAreaProvider>
  );
}

const st = StyleSheet.create({
  root: { flex: 1, backgroundColor: T.bg },
  dockLeft: { borderRightWidth: 1, borderRightColor: T.border, backgroundColor: T.panel },
  dockRight: { borderLeftWidth: 1, borderLeftColor: T.border, backgroundColor: T.panel },
  splitter: { height: 2, backgroundColor: T.border },
  outputDock: { height: 150, borderTopWidth: 1, borderTopColor: T.border },
  bottom: { borderTopWidth: 1, borderTopColor: T.border, backgroundColor: T.panel },
  fab: { position: 'absolute', minHeight: TOUCH, paddingHorizontal: 14, borderRadius: 22, backgroundColor: T.accent, flexDirection: 'row', alignItems: 'center', gap: 8 },
});
