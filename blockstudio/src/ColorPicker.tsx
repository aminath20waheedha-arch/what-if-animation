import React, { useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { T, TOUCH } from './theme';

/** Classic studio colour palette (name, hex). Shown as swatches; the name is the a11y label. */
export const BRICK_COLORS: [string, string][] = [
  ['White', '#f2f3f3'], ['Institutional white', '#f8f8f8'], ['Light stone grey', '#e5e4df'], ['Medium stone grey', '#a3a2a5'],
  ['Dark stone grey', '#635f62'], ['Black', '#1b2a35'], ['Really black', '#111111'], ['Smoky grey', '#5b5d69'],
  ['Bright red', '#c4281c'], ['Really red', '#ff0000'], ['Maroon', '#750000'], ['Sand red', '#957977'],
  ['Bright orange', '#da8541'], ['Neon orange', '#d5733d'], ['Nougat', '#cc8e69'], ['Reddish brown', '#694028'],
  ['Bright yellow', '#f5cd30'], ['New Yeller', '#ffff00'], ['Pastel yellow', '#ffffcc'], ['Brick yellow', '#d7c59a'],
  ['Bright green', '#4b974b'], ['Lime green', '#00ff00'], ['Dark green', '#287f47'], ['Earth green', '#27462d'],
  ['Olive', '#c1be42'], ['Teal', '#12eed4'], ['Toothpaste', '#00ffff'], ['Cyan', '#04afec'],
  ['Pastel blue', '#80bbdb'], ['Medium blue', '#6e99ca'], ['Bright blue', '#0d69ac'], ['Really blue', '#0000ff'],
  ['Lavender', '#8c5b9f'], ['Bright violet', '#6b327c'], ['Magenta', '#aa00aa'], ['Hot pink', '#ff00bf'],
  ['Pink', '#ff66cc'], ['Brown', '#7c5c46'], ['Light reddish violet', '#e8bac8'], ['Pine Cone', '#6c584b'],
];

export const hexToRgb = (hex: string): [number, number, number] => {
  const n = parseInt(hex.replace('#', ''), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
export const rgbToHex = (r: number, g: number, b: number) =>
  '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');

/** Parse "r, g, b" (0-255) or "#rrggbb". */
export function parseColor(text: string): string | null {
  const t = text.trim();
  if (/^#?[0-9a-f]{6}$/i.test(t)) return '#' + t.replace('#', '').toLowerCase();
  const m = t.match(/^\[?\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\]?$/);
  if (!m) return null;
  const [r, g, b] = [+m[1], +m[2], +m[3]];
  if ([r, g, b].some((v) => v > 255)) return null;
  return rgbToHex(r, g, b);
}

/**
 * Colour picker for the toolbar's Color drop-down and the Properties swatch: palette, an RGB
 * field, and (toolbar only) "Click object" to start painting parts.
 */
export function ColorPicker({ visible, value, onPick, onClose, onClickObject }: {
  visible: boolean; value: string; onPick: (hex: string) => void; onClose: () => void; onClickObject?: () => void;
}) {
  const [text, setText] = useState('');
  useEffect(() => { if (visible) setText(hexToRgb(value).join(', ')); }, [visible, value]);
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} supportedOrientations={['portrait', 'landscape']}>
      <Pressable style={c.backdrop} onPress={onClose}>
        <View style={c.box} onStartShouldSetResponder={() => true}>
          <Text style={c.title}>Color</Text>
          <ScrollView style={{ maxHeight: 220 }} contentContainerStyle={c.grid}>
            {BRICK_COLORS.map(([name, hex]) => (
              <Pressable key={hex} accessibilityLabel={name} onPress={() => { onPick(hex); setText(hexToRgb(hex).join(', ')); }}
                style={[c.swatch, { backgroundColor: hex }, value === hex && c.swatchOn]} />
            ))}
          </ScrollView>
          <View style={c.row}>
            <View style={[c.preview, { backgroundColor: value }]} />
            <TextInput
              style={c.input}
              value={text}
              onChangeText={setText}
              onSubmitEditing={() => { const h = parseColor(text); if (h) onPick(h); }}
              onBlur={() => { const h = parseColor(text); if (h) onPick(h); }}
              placeholder="R, G, B"
              placeholderTextColor={T.faint}
              keyboardType="numbers-and-punctuation"
              accessibilityLabel="RGB value"
            />
          </View>
          <View style={c.row}>
            {onClickObject && (
              <Pressable style={c.btn} onPress={() => { onClickObject(); onClose(); }} accessibilityRole="button">
                <Text style={c.btnText}>Click object</Text>
              </Pressable>
            )}
            <View style={{ flex: 1 }} />
            <Pressable style={[c.btn, { backgroundColor: T.accent }]} onPress={onClose} accessibilityRole="button"><Text style={c.btnText}>Done</Text></Pressable>
          </View>
        </View>
      </Pressable>
    </Modal>
  );
}

const c = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center', padding: 16 },
  box: { width: 300, maxWidth: '100%', backgroundColor: T.panel, borderRadius: 8, padding: 12, borderWidth: 1, borderColor: T.divider },
  title: { color: T.text, fontWeight: '700', fontSize: 14, marginBottom: 8 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  swatch: { width: 30, height: 30, borderRadius: 4, borderWidth: 2, borderColor: 'transparent' },
  swatchOn: { borderColor: '#fff' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10 },
  preview: { width: 30, height: 30, borderRadius: 4, borderWidth: 1, borderColor: T.divider },
  input: { flex: 1, height: 34, color: T.text, backgroundColor: T.panelAlt, borderRadius: 4, borderWidth: 1, borderColor: T.divider, paddingHorizontal: 8, fontSize: 13 },
  btn: { minHeight: TOUCH - 8, paddingHorizontal: 14, borderRadius: 6, backgroundColor: T.tabOn, alignItems: 'center', justifyContent: 'center' },
  btnText: { color: '#fff', fontWeight: '700', fontSize: 13 },
});
