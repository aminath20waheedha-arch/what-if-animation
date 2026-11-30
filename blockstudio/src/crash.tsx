/**
 * Crash catcher. Release builds normally close the app on an uncaught JavaScript error, which
 * leaves nothing to report. This shows the error on screen instead, so it can be screenshotted.
 * Native (Java/C++) crashes still close the app; this only covers JavaScript.
 */
import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

type Listener = (e: { message: string; stack: string; fatal: boolean }) => void;
let current: { message: string; stack: string; fatal: boolean } | null = null;
const listeners = new Set<Listener>();

export function report(err: unknown, fatal: boolean) {
  const e = err as Error;
  current = { message: String(e?.message ?? err), stack: String(e?.stack ?? ''), fatal };
  listeners.forEach((l) => l(current!));
}

/** Install as early as possible (index.ts imports this first). */
export function installCrashHandler() {
  const EU = (globalThis as any).ErrorUtils;
  if (!EU?.setGlobalHandler) return;
  const previous = EU.getGlobalHandler?.();
  EU.setGlobalHandler((error: unknown, isFatal?: boolean) => {
    report(error, !!isFatal);
    // Non-fatal errors keep the default behaviour (yellow box in dev, log in release).
    if (!isFatal && previous) previous(error, isFatal);
  });
}

export function CrashScreen({ error }: { error: { message: string; stack: string; fatal?: boolean } }) {
  return (
    <View style={s.root}>
      <Text style={s.title}>BlockStudio hit an error</Text>
      <Text style={s.sub}>Please take a screenshot of this screen and send it over.</Text>
      <ScrollView style={s.box} contentContainerStyle={{ padding: 12 }}>
        <Text style={s.msg} selectable>{error.message}</Text>
        <Text style={s.stack} selectable>{error.stack.split('\n').slice(0, 30).join('\n')}</Text>
      </ScrollView>
    </View>
  );
}

/** Catches render errors and anything reported by the global handler. */
export class CrashBoundary extends React.Component<{ children: React.ReactNode }, { error: { message: string; stack: string } | null }> {
  state = { error: current as { message: string; stack: string } | null };
  private listener: Listener = (e) => { if (e.fatal) this.setState({ error: e }); };
  componentDidMount() { listeners.add(this.listener); }
  componentWillUnmount() { listeners.delete(this.listener); }
  static getDerivedStateFromError(e: Error) { return { error: { message: String(e?.message ?? e), stack: String(e?.stack ?? '') } }; }
  componentDidCatch(e: Error, info: { componentStack?: string | null }) {
    this.setState({ error: { message: String(e?.message ?? e), stack: `${e?.stack ?? ''}\n\nComponent stack:${info?.componentStack ?? ''}` } });
  }
  render() { return this.state.error ? <CrashScreen error={this.state.error} /> : this.props.children; }
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#1b1b1b', paddingTop: 48, paddingHorizontal: 16, paddingBottom: 24 },
  title: { color: '#ff6b6b', fontSize: 20, fontWeight: '800' },
  sub: { color: '#cfcfcf', fontSize: 14, marginTop: 6, marginBottom: 12 },
  box: { flex: 1, backgroundColor: '#111', borderRadius: 8, borderWidth: 1, borderColor: '#333' },
  msg: { color: '#fff', fontSize: 14, fontWeight: '700', marginBottom: 10 },
  stack: { color: '#bbb', fontSize: 11, fontFamily: 'monospace' },
});
