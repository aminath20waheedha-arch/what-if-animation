import React, { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { Icon, IconName } from './icons';
import { T } from './theme';

export type MenuEntry =
  | { sep: true }
  | { label: string; icon?: IconName; run?: () => void; danger?: boolean; disabled?: boolean; checked?: boolean; hint?: string; sub?: MenuEntry[] };

export interface MenuState { items: MenuEntry[]; x: number; y: number; title?: string }

const ROW = 36; // compact like the desktop context menu, still an easy finger target across its width

/**
 * Pop-up menu at a screen point (context menus, split-button drop-downs). Items can be
 * separators, checkable, disabled, or open a submenu (shown in place with a back row).
 */
export function PopMenu({ menu, onClose }: { menu: MenuState | null; onClose: () => void }) {
  const { width, height } = useWindowDimensions();
  const [stack, setStack] = useState<{ title: string; items: MenuEntry[] }[]>([]);
  if (!menu) return null;
  const level = stack.length ? stack[stack.length - 1] : { title: menu.title ?? '', items: menu.items };
  const rows = level.items.length + (stack.length ? 1 : 0) + (level.title ? 1 : 0);
  const h = Math.min(height - 24, rows * ROW + 12);
  const w = 240;
  const left = Math.max(8, Math.min(menu.x, width - w - 8));
  const top = Math.max(8, Math.min(menu.y, height - h - 8));
  const close = () => { setStack([]); onClose(); };
  return (
    <Modal visible transparent animationType="none" onRequestClose={close} supportedOrientations={['portrait', 'landscape']}>
      <Pressable style={StyleSheet.absoluteFill} onPress={close}>
        <View style={[m.box, { left, top, width: w, maxHeight: h }]} onStartShouldSetResponder={() => true}>
          <ScrollView bounces={false}>
            {level.title ? <Text style={m.title} numberOfLines={1}>{level.title}</Text> : null}
            {stack.length > 0 && (
              <Pressable style={m.row} onPress={() => setStack(stack.slice(0, -1))}>
                <Icon name="chevronRight" size={14} color={T.dim} />
                <Text style={[m.text, { color: T.dim }]}>Back</Text>
              </Pressable>
            )}
            {level.items.map((it, i) =>
              'sep' in it ? <View key={'s' + i} style={m.sep} /> : (
                <Pressable
                  key={it.label}
                  disabled={it.disabled}
                  style={({ pressed }) => [m.row, pressed && { backgroundColor: T.accentDim }, it.disabled && { opacity: 0.4 }]}
                  onPress={() => {
                    if (it.sub) { setStack([...stack, { title: it.label, items: it.sub }]); return; }
                    close();
                    it.run?.();
                  }}
                >
                  <View style={m.check}>{it.checked ? <Text style={m.checkMark}>✓</Text> : it.icon ? <Icon name={it.icon} size={15} color={it.danger ? T.danger : T.text} /> : null}</View>
                  <Text style={[m.text, it.danger && { color: T.danger }]} numberOfLines={1}>{it.label}</Text>
                  {it.hint ? <Text style={m.hint}>{it.hint}</Text> : null}
                  {it.sub ? <Icon name="chevronRight" size={14} color={T.dim} /> : null}
                </Pressable>
              ),
            )}
          </ScrollView>
        </View>
      </Pressable>
    </Modal>
  );
}

const m = StyleSheet.create({
  box: { position: 'absolute', backgroundColor: '#2b2b2b', borderRadius: 6, borderWidth: 1, borderColor: '#454545', paddingVertical: 4, shadowColor: '#000', shadowOpacity: 0.5, shadowRadius: 8, elevation: 8 },
  title: { color: T.dim, fontSize: 11, fontWeight: '700', paddingHorizontal: 12, height: ROW, textAlignVertical: 'center', lineHeight: ROW },
  row: { flexDirection: 'row', alignItems: 'center', height: ROW, paddingHorizontal: 8, gap: 8 },
  check: { width: 18, alignItems: 'center' },
  checkMark: { color: T.text, fontWeight: '900', fontSize: 13 },
  text: { color: T.text, fontSize: 13, flex: 1 },
  hint: { color: T.faint, fontSize: 11 },
  sep: { height: 1, backgroundColor: '#454545', marginVertical: 4, marginHorizontal: 6 },
});
