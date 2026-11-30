import React, { useEffect, useRef, useState } from 'react';
import { BackHandler, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { PlayControls } from './src/Controls';
import { Icon, vanillaActive } from './src/icons';
import { DockPanel, Explorer, Output, PanelHost, Properties, Toolbox } from './src/Panels';
import { Input } from './src/physics';
import { Ribbon } from './src/Ribbon';
import { Splitter } from './src/Splitter';
import { useSession } from './src/session';
import { StartPage } from './src/StartPage';
import { useStudio } from './src/store';
import { T, TOUCH } from './src/theme';
import { Viewport } from './src/Viewport';
import { usePropertiesTitle } from './src/PropertiesPanel';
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
  // All hooks must run before the Play-mode early return below (React requires the same hooks
  // on every render; putting these after it crashed Play with "Rendered fewer hooks").
  const layout = useStudio((s) => s.layout);
  const propsTitle = usePropertiesTitle();
  const setLayout = useStudio((s) => s.setLayout);
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
  // Value at drag start; splitters report total movement since then.
  const base = useRef(0);
  const rightH = useRef(1);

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

  return (
    <View style={st.root}>
      <View style={{ paddingTop: insets.top, paddingLeft: insets.left, paddingRight: insets.right, backgroundColor: T.bar }}>
        <Ribbon onExport={() => setSheet('export')} onPublish={() => setSheet('publish')} />
      </View>
      {landscape ? (
        <View style={{ flex: 1, flexDirection: 'row', paddingBottom: insets.bottom }}>
          {panels.toolbox && (
            <>
              <View style={[st.dockLeft, { width: layout.leftW + insets.left, paddingLeft: insets.left }]}>
                <DockPanel title="Toolbox" onClose={() => togglePanel('toolbox')}><Toolbox /></DockPanel>
              </View>
              <Splitter direction="vertical" onStart={() => { base.current = layout.leftW; }} onDrag={(d) => setLayout({ leftW: clamp(base.current + d, 160, width * 0.4) })} />
            </>
          )}
          <View style={{ flex: 1 }}>
            <View style={{ flex: 1 }}><Viewport input={input} fps={fps} /></View>
            {panels.output && (
              <>
                <Splitter direction="horizontal" onStart={() => { base.current = layout.outputH; }} onDrag={(d) => setLayout({ outputH: clamp(base.current - d, 60, height * 0.6) })} />
                <View style={{ height: layout.outputH }}>
                  <DockPanel title="Output" onClose={() => togglePanel('output')}><Output /></DockPanel>
                </View>
              </>
            )}
          </View>
          {(panels.explorer || panels.properties) && (
            <>
              <Splitter direction="vertical" onStart={() => { base.current = layout.rightW; }} onDrag={(d) => setLayout({ rightW: clamp(base.current - d, 170, width * 0.5) })} />
              <View style={[st.dockRight, { width: layout.rightW + insets.right, paddingRight: insets.right }]} onLayout={(e) => { rightH.current = e.nativeEvent.layout.height; }}>
                {panels.explorer && <View style={{ flex: panels.properties ? layout.explorerFrac : 1 }}><DockPanel title="Explorer" onClose={() => togglePanel('explorer')}><Explorer /></DockPanel></View>}
                {panels.explorer && panels.properties && (
                  <Splitter direction="horizontal" onStart={() => { base.current = layout.explorerFrac; }} onDrag={(d) => setLayout({ explorerFrac: clamp(base.current + d / rightH.current, 0.15, 0.85) })} />
                )}
                {panels.properties && <View style={{ flex: panels.explorer ? 1 - layout.explorerFrac : 1 }}><DockPanel title={propsTitle} onClose={() => togglePanel('properties')}><Properties /></DockPanel></View>}
              </View>
            </>
          )}
        </View>
      ) : (
        <View style={{ flex: 1 }}>
          <View style={{ flex: 1 }}>
            <Viewport input={input} fps={fps} />
            {!(sheetOpen && anyPanel) && (
              <Pressable style={[st.fab, { right: insets.right + 12, bottom: insets.bottom + 12 }]} onPress={() => setSheetOpen(true)} accessibilityLabel="Show windows">
                <Icon name="explorer" size={18} color="#fff" />
                <Text style={{ color: '#fff', fontWeight: '700', fontSize: 12 }}>Windows</Text>
              </Pressable>
            )}
          </View>
          {sheetOpen && anyPanel && (
            <>
              <Splitter direction="horizontal" onStart={() => { base.current = layout.sheetFrac; }} onDrag={(d) => setLayout({ sheetFrac: clamp(base.current - d / height, 0.18, 0.75) })} />
              <View style={[st.bottom, { height: Math.round(height * layout.sheetFrac), paddingBottom: insets.bottom }]}>
                <PanelHost onClose={() => setSheetOpen(false)} />
              </View>
            </>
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
  fab: { position: 'absolute', minHeight: 40, paddingHorizontal: 12, borderRadius: 20, backgroundColor: T.accent, flexDirection: 'row', alignItems: 'center', gap: 8 },
});
