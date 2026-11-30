import React, { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { exportWorld } from './exporter';
import { writeExport } from './persist';
import { PublishSettings, loadSettings, publishWorld, saveSettings } from './publish';
import { useStudio } from './store';
import { T, TOUCH } from './theme';
import { SmallButton } from './widgets';

export type SheetKind = 'export' | 'publish' | null;

export function WorldSheet({ kind, onClose }: { kind: SheetKind; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const [s, setS] = useState<PublishSettings>({ workerUrl: '', token: '', worldId: 'world1' });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const log = useStudio((st) => st.log);
  useEffect(() => { if (kind) { setMsg(''); loadSettings().then(setS).catch(() => {}); } }, [kind]);

  const doExport = async () => {
    const file = exportWorld(useStudio.getState().world, s.worldId);
    const uri = await writeExport(`${s.worldId || 'world'}.blockstudio.json`, JSON.stringify(file));
    const m = `Exported ${file.instances.length} instances to ${uri}`;
    setMsg(m); log(m);
  };
  const doPublish = async () => {
    setBusy(true); setMsg('Publishing...');
    try {
      await saveSettings(s);
      const m = await publishWorld(s, exportWorld(useStudio.getState().world, s.worldId));
      setMsg(m); log(m);
    } catch (e) {
      const m = String((e as Error).message ?? e);
      setMsg(m); log(m, 'error');
    } finally { setBusy(false); }
  };

  return (
    <Modal visible={!!kind} transparent animationType="slide" onRequestClose={onClose} supportedOrientations={['portrait', 'landscape']}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={st.backdrop}>
        <View style={[st.sheet, { paddingBottom: insets.bottom + 12, paddingLeft: insets.left + 12, paddingRight: insets.right + 12 }]}>
          <ScrollView keyboardShouldPersistTaps="handled">
            <Text style={st.title}>{kind === 'publish' ? 'Publish world' : 'Export world'}</Text>
            <Text style={st.label}>World id (DataStore key)</Text>
            <TextInput style={st.input} value={s.worldId} onChangeText={(v) => setS({ ...s, worldId: v })} autoCapitalize="none" autoCorrect={false} />
            {kind === 'publish' && (
              <>
                <Text style={st.label}>Worker URL</Text>
                <TextInput style={st.input} value={s.workerUrl} onChangeText={(v) => setS({ ...s, workerUrl: v })} placeholder="https://blockstudio-publish.example.workers.dev" placeholderTextColor={T.dim} autoCapitalize="none" autoCorrect={false} keyboardType="url" />
                <Text style={st.label}>Publish token (not the Roblox API key)</Text>
                <TextInput style={st.input} value={s.token} onChangeText={(v) => setS({ ...s, token: v })} secureTextEntry autoCapitalize="none" autoCorrect={false} />
              </>
            )}
            {msg ? <Text style={st.msg}>{msg}</Text> : null}
            <View style={st.row}>
              <SmallButton label="Close" onPress={onClose} />
              <View style={{ flex: 1 }} />
              {kind === 'export' && <SmallButton label="Export JSON" icon="export" active onPress={doExport} />}
              {kind === 'publish' && <SmallButton label={busy ? 'Publishing...' : 'Publish'} icon="publish" active onPress={busy ? () => {} : doPublish} />}
            </View>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const st = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.4)' },
  sheet: { backgroundColor: T.panel, borderTopLeftRadius: 16, borderTopRightRadius: 16, padding: 12, maxHeight: '85%' },
  title: { color: T.text, fontSize: 18, fontWeight: '800', marginBottom: 8 },
  label: { color: T.dim, marginTop: 8, marginBottom: 4 },
  input: { minHeight: TOUCH, backgroundColor: T.panelAlt, color: T.text, borderRadius: 8, paddingHorizontal: 10, borderWidth: 1, borderColor: T.border },
  msg: { color: T.text, marginTop: 10 },
  row: { flexDirection: 'row', alignItems: 'center', marginTop: 12 },
});
