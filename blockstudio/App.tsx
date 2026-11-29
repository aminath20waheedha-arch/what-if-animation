import React, { useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { Viewport } from './src/Viewport';
import { AddBar, PlayControls, Properties, TopBar } from './src/UI';
import { useStudio } from './src/store';

export default function App() {
  const mode = useStudio((s) => s.mode);
  const load = useStudio((s) => s.load);
  const input = useRef<{ move: [number, number]; jump: boolean }>({ move: [0, 0], jump: false });
  useEffect(() => { load(); }, [load]);
  return (
    <View style={styles.root}>
      <StatusBar hidden />
      <Viewport input={input} />
      {mode === 'edit' ? (
        <>
          <TopBar />
          <Properties />
          <AddBar />
        </>
      ) : (
        <PlayControls input={input} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({ root: { flex: 1, backgroundColor: '#000' } });
