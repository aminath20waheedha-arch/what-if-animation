import React, { useRef, useState } from 'react';
import { HostInstance, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { cam, resetCam } from './camera';
import { patchProps, partsIn } from './edits';
import { Icon, IconName } from './icons';
import { Shape, boundsOf } from './model';
import { useSession } from './session';
import { RibbonTab, useStudio } from './store';
import { T, TOUCH } from './theme';

const TABS: RibbonTab[] = ['Home', 'Model', 'View', 'Test'];
const MOVE_STEPS = [0.125, 0.25, 0.5, 1, 2, 4];
const ROT_STEPS = [1, 5, 15, 45, 90];

export function focusSelection() {
  const s = useStudio.getState();
  const b = boundsOf(s.world, s.selection);
  if (!b) { resetCam(); return; }
  cam.target = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2];
  cam.dist = Math.min(300, Math.max(8, Math.hypot(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]) * 1.4));
}

// ---------- small building blocks ----------

interface MenuItem { label: string; icon?: IconName; danger?: boolean; run: () => void }
interface MenuState { items: MenuItem[]; x: number; y: number }

function PopMenu({ menu, onClose }: { menu: MenuState | null; onClose: () => void }) {
  return (
    <Modal visible={!!menu} transparent animationType="none" onRequestClose={onClose} supportedOrientations={['portrait', 'landscape']}>
      <Pressable style={StyleSheet.absoluteFill} onPress={onClose}>
        {menu && (
          <View style={[r.menu, { left: Math.max(4, menu.x), top: menu.y }]}>
            {menu.items.map((it) => (
              <Pressable key={it.label} style={({ pressed }) => [r.menuItem, pressed && { backgroundColor: T.tabOn }]} onPress={() => { onClose(); it.run(); }}>
                {it.icon ? <Icon name={it.icon} size={18} color={it.danger ? T.danger : T.text} /> : <View style={{ width: 18 }} />}
                <Text style={[r.menuText, it.danger && { color: T.danger }]}>{it.label}</Text>
              </Pressable>
            ))}
          </View>
        )}
      </Pressable>
    </Modal>
  );
}

/** Big icon-over-label tool, as in the desktop ribbon. Optional ▾ opens a menu. */
function Tool({ icon, label, onPress, active, disabled, tint, onMenu }: {
  icon: IconName; label: string; onPress: () => void; active?: boolean; disabled?: boolean; tint?: string; onMenu?: (x: number, y: number) => void;
}) {
  const ref = useRef<HostInstance>(null);
  const openMenu = () => ref.current?.measureInWindow((x, y, _w, h) => onMenu?.(x, y + h));
  return (
    <View ref={ref} style={r.toolWrap}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ selected: !!active, disabled: !!disabled }}
        onPress={onPress}
        onLongPress={onMenu ? openMenu : undefined}
        disabled={disabled}
        style={({ pressed }) => [r.tool, active && r.toolOn, pressed && { backgroundColor: T.tabOn }, disabled && { opacity: 0.35 }]}
      >
        <Icon name={icon} size={24} color={tint ?? T.text} />
        <Text style={r.toolLabel} numberOfLines={1}>{label}</Text>
      </Pressable>
      {onMenu && (
        <Pressable style={r.caret} onPress={openMenu} accessibilityLabel={`${label} options`} hitSlop={6}>
          <Icon name="chevronDown" size={12} color={T.dim} />
        </Pressable>
      )}
    </View>
  );
}

const Divider = () => <View style={r.divider} />;

/** Snap tile: checkbox (toggle) + icon and value (tap to cycle). Full ribbon height for touch. */
function SnapTile({ on, onToggle, icon, value, onCycle, label }: { on: boolean; onToggle: () => void; icon: IconName; value: string; onCycle: () => void; label: string }) {
  return (
    <View style={r.snapTile}>
      <Pressable onPress={onToggle} style={r.snapCheckHit} accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={`${label} snapping`}>
        <View style={[r.snapCheck, on && { backgroundColor: T.accent, borderColor: T.accent }]}>{on ? <Text style={r.checkMark}>✓</Text> : null}</View>
      </Pressable>
      <Pressable onPress={onCycle} style={r.snapValue} accessibilityRole="button" accessibilityLabel={`${label} step ${value}`}>
        <Icon name={icon} size={16} color={on ? T.text : T.faint} />
        <Text style={[r.snapText, !on && { color: T.faint }]}>{value}</Text>
        <Icon name="chevronDown" size={12} color={T.dim} />
      </Pressable>
    </View>
  );
}

// ---------- ribbon ----------

export function Ribbon({ onExport, onPublish }: { onExport: () => void; onPublish: () => void }) {
  const s = useStudio();
  const session = useSession();
  const [menu, setMenu] = useState<MenuState | null>(null);
  const fileRef = useRef<HostInstance>(null);
  const hasSel = s.selection.length > 0;
  const selParts = hasSel ? partsIn(s.world, s.selection) : [];
  const allAnchored = selParts.length > 0 && selParts.every((p) => p.props!.anchored);
  const allCollide = selParts.length > 0 && selParts.every((p) => p.props!.canCollide);
  const next = <V,>(list: V[], v: V) => list[(list.indexOf(v) + 1) % list.length];
  const at = (y: number): [number, number, number] => [Math.round(cam.target[0]), y, Math.round(cam.target[2])];
  const insert = (shape: Shape) => s.insertPart(shape, at(shape === 'Ball' || shape === 'Cylinder' ? 1 : 0.5));
  const name = session.index.projects.find((p) => p.id === session.projectId)?.name ?? 'Untitled';

  const partMenu = (x: number, y: number) => setMenu({
    x, y, items: [
      { label: 'Block', icon: 'part', run: () => insert('Block') },
      { label: 'Sphere', icon: 'ball', run: () => insert('Ball') },
      { label: 'Cylinder', icon: 'cylinder', run: () => insert('Cylinder') },
      { label: 'Wedge', icon: 'wedge', run: () => insert('Wedge') },
    ],
  });
  const openFile = () => fileRef.current?.measureInWindow((x, y, _w, h) => setMenu({
    x, y: y + h, items: [
      { label: 'Home (save and close)', icon: 'home', run: () => session.closeToHome() },
      { label: 'Save', icon: 'save', run: () => session.save().then(() => s.log('Saved')) },
      { label: 'Export world JSON', icon: 'export', run: onExport },
      { label: 'Publish', icon: 'publish', run: onPublish },
    ],
  }));

  const transformTools = (
    <>
      <Tool icon="select" label="Select" active={s.tool === 'select'} onPress={() => s.setTool('select')} />
      <Tool icon="move" label="Move" active={s.tool === 'move'} onPress={() => s.setTool('move')} />
      <Tool icon="scale" label="Scale" active={s.tool === 'scale'} onPress={() => s.setTool('scale')} />
      <Tool icon="rotate" label="Rotate" active={s.tool === 'rotate'} onPress={() => s.setTool('rotate')} />
    </>
  );
  const snaps = (
    <>
      <SnapTile label="Move" on={s.snap.enabled} onToggle={() => s.setSnap({ enabled: !s.snap.enabled })} icon="move" value={`${s.snap.move} studs`} onCycle={() => s.setSnap({ move: next(MOVE_STEPS, s.snap.move) })} />
      <SnapTile label="Rotate" on={s.snap.rotateEnabled} onToggle={() => s.setSnap({ rotateEnabled: !s.snap.rotateEnabled })} icon="rotate" value={`${s.snap.rotate}°`} onCycle={() => s.setSnap({ rotate: next(ROT_STEPS, s.snap.rotate) })} />
    </>
  );
  const panels = (
    <>
      <Tool icon="explorer" label="Explorer" active={s.panels.explorer} onPress={() => s.togglePanel('explorer')} />
      <Tool icon="properties" label="Properties" active={s.panels.properties} onPress={() => s.togglePanel('properties')} />
      <Tool icon="toolbox" label="Toolbox" active={s.panels.toolbox} onPress={() => s.togglePanel('toolbox')} />
    </>
  );

  return (
    <View style={r.wrap}>
      {/* top bar: File, play controls, tabs, undo/redo, publish */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={r.topBar} keyboardShouldPersistTaps="handled">
        <View ref={fileRef}>
          <Pressable style={r.fileBtn} onPress={openFile} accessibilityRole="button" accessibilityLabel="File menu">
            <Text style={r.fileText}>FILE</Text>
          </Pressable>
        </View>
        <Text style={r.projectName} numberOfLines={1}>{name}</Text>
        <Pressable style={r.playBtn} onPress={() => s.setMode('play')} accessibilityRole="button" accessibilityLabel="Play">
          <Icon name="play" size={18} color="#4a9bff" />
        </Pressable>
        <Pressable style={r.playBtn} disabled accessibilityLabel="Stop">
          <Icon name="stop" size={16} color="#7a2a2a" />
        </Pressable>
        <View style={r.tabs}>
          {TABS.map((t) => (
            <Pressable key={t} onPress={() => s.setTab(t)} style={[r.tab, s.tab === t && r.tabOn]} accessibilityRole="tab" accessibilityState={{ selected: s.tab === t }}>
              <Text style={[r.tabText, s.tab === t && { color: '#fff' }]}>{t}</Text>
            </Pressable>
          ))}
        </View>
        <Pressable style={r.iconBtn} onPress={s.undo} disabled={s.journal.cursor === 0} accessibilityLabel="Undo">
          <Icon name="undo" size={20} color={s.journal.cursor === 0 ? T.faint : T.text} />
        </Pressable>
        <Pressable style={r.iconBtn} onPress={s.redo} disabled={s.journal.cursor >= s.journal.ops.length} accessibilityLabel="Redo">
          <Icon name="redo" size={20} color={s.journal.cursor >= s.journal.ops.length ? T.faint : T.text} />
        </Pressable>
        <Pressable style={r.publish} onPress={onPublish} accessibilityRole="button" accessibilityLabel="Publish">
          <Icon name="publish" size={16} color="#fff" />
          <Text style={r.publishText}>Publish</Text>
        </Pressable>
      </ScrollView>

      {/* tool ribbon */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={r.bar} keyboardShouldPersistTaps="handled">
        {s.tab === 'Home' && (
          <>
            {transformTools}
            <Divider />
            {snaps}
            <Divider />
            <Tool icon="part" label="Part" tint={T.iPart} onPress={() => insert('Block')} onMenu={partMenu} />
            <Tool icon="toolbox" label="Toolbox" tint={T.iStorage} onPress={() => s.showPanel('toolbox')} />
            <Divider />
            <Tool icon="material" label="Material" disabled={!selParts.length} onPress={() => s.showPanel('properties')} />
            <Tool icon="color" label="Color" disabled={!selParts.length} onPress={() => s.showPanel('properties')} />
            <Tool icon="group" label="Group" tint={T.iModel} disabled={!hasSel} onPress={s.groupSelection} />
            <Tool icon="anchor" label="Anchor" active={allAnchored} disabled={!selParts.length}
              onPress={() => s.apply(patchProps(s.world, selParts.map((p) => p.id), { anchored: !allAnchored }), 'Anchor')} />
            <Divider />
            <Tool icon="plus" label={s.multi ? 'Multi on' : 'Multi'} active={s.multi} onPress={() => s.setMulti(!s.multi)} />
            <Tool icon="copy" label="Copy" disabled={!hasSel} onPress={s.copySelection} />
            <Tool icon="paste" label="Paste" disabled={!s.clipboard} onPress={s.pasteClipboard} />
            <Tool icon="duplicate" label="Duplicate" disabled={!hasSel} onPress={s.duplicateSelection} />
            <Tool icon="delete" label="Delete" disabled={!hasSel} onPress={s.deleteSelection} />
            <Divider />
            {panels}
          </>
        )}
        {s.tab === 'Model' && (
          <>
            {transformTools}
            <Divider />
            {snaps}
            <Divider />
            <Tool icon="part" label="Block" tint={T.iPart} onPress={() => insert('Block')} />
            <Tool icon="ball" label="Sphere" tint={T.iPart} onPress={() => insert('Ball')} />
            <Tool icon="cylinder" label="Cylinder" tint={T.iPart} onPress={() => insert('Cylinder')} />
            <Tool icon="wedge" label="Wedge" tint={T.iPart} onPress={() => insert('Wedge')} />
            <Divider />
            <Tool icon="group" label="Group" tint={T.iModel} disabled={!hasSel} onPress={s.groupSelection} />
            <Tool icon="ungroup" label="Ungroup" disabled={!hasSel} onPress={s.ungroupSelection} />
            <Tool icon="model" label="Model" tint={T.iModel} onPress={() => s.insertContainer('Model')} />
            <Tool icon="folder" label="Folder" tint={T.iFolder} onPress={() => s.insertContainer('Folder')} />
            <Divider />
            <Tool icon="anchor" label="Anchor" active={allAnchored} disabled={!selParts.length}
              onPress={() => s.apply(patchProps(s.world, selParts.map((p) => p.id), { anchored: !allAnchored }), 'Anchor')} />
            <Tool icon="part" label="Collide" active={allCollide} disabled={!selParts.length}
              onPress={() => s.apply(patchProps(s.world, selParts.map((p) => p.id), { canCollide: !allCollide }), 'CanCollide')} />
          </>
        )}
        {s.tab === 'View' && (
          <>
            {panels}
            <Tool icon="output" label="Output" active={s.panels.output} onPress={() => s.togglePanel('output')} />
            <Divider />
            <Tool icon="grid" label="Grid" active={s.showGrid} onPress={s.toggleGrid} />
            <Tool icon="focus" label="Focus" onPress={focusSelection} />
            <Tool icon="camera" label="Reset cam" onPress={resetCam} />
          </>
        )}
        {s.tab === 'Test' && (
          <>
            <Tool icon="play" label="Play" tint="#4a9bff" onPress={() => s.setMode('play')} />
            <Divider />
            <Tool icon="output" label="Output" active={s.panels.output} onPress={() => s.togglePanel('output')} />
            <Tool icon="export" label="Export" onPress={onExport} />
            <Tool icon="publish" label="Publish" onPress={onPublish} />
          </>
        )}
      </ScrollView>
      <PopMenu menu={menu} onClose={() => setMenu(null)} />
    </View>
  );
}

const r = StyleSheet.create({
  wrap: { backgroundColor: T.ribbon, borderBottomWidth: 1, borderBottomColor: T.border },
  topBar: { flexDirection: 'row', alignItems: 'center', backgroundColor: T.bar, paddingHorizontal: 6, minHeight: TOUCH, flexGrow: 1 },
  fileBtn: { minHeight: TOUCH, paddingHorizontal: 10, justifyContent: 'center' },
  fileText: { color: T.text, fontSize: 12, fontWeight: '700', letterSpacing: 0.5 },
  projectName: { color: T.dim, fontSize: 12, maxWidth: 140, marginRight: 6 },
  playBtn: { width: TOUCH, height: TOUCH, alignItems: 'center', justifyContent: 'center' },
  tabs: { flexDirection: 'row', alignItems: 'center', marginHorizontal: 8, flexGrow: 1, justifyContent: 'center' },
  tab: { minHeight: 36, paddingHorizontal: 16, borderRadius: 6, justifyContent: 'center', marginHorizontal: 2 },
  tabOn: { backgroundColor: T.tabOn },
  tabText: { color: T.dim, fontWeight: '600', fontSize: 14 },
  iconBtn: { width: TOUCH, height: TOUCH, alignItems: 'center', justifyContent: 'center' },
  publish: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: T.accent, borderRadius: 6, minHeight: 36, paddingHorizontal: 12, marginLeft: 6 },
  publishText: { color: '#fff', fontWeight: '700', fontSize: 13 },
  bar: { paddingHorizontal: 4, paddingVertical: 4, alignItems: 'center' },
  toolWrap: { flexDirection: 'row', alignItems: 'center' },
  tool: { minWidth: 58, minHeight: 56, paddingHorizontal: 6, paddingVertical: 4, borderRadius: 6, alignItems: 'center', justifyContent: 'center' },
  toolOn: { backgroundColor: T.toolOn },
  toolLabel: { color: T.text, fontSize: 11, marginTop: 4 },
  caret: { width: 18, height: 56, alignItems: 'center', justifyContent: 'center', marginLeft: -8 },
  divider: { width: 1, alignSelf: 'stretch', backgroundColor: T.divider, marginHorizontal: 6, marginVertical: 6 },
  snapTile: { flexDirection: 'row', alignItems: 'center', height: 56, marginHorizontal: 2 },
  snapCheckHit: { width: TOUCH, height: 56, alignItems: 'center', justifyContent: 'center' },
  snapCheck: { width: 18, height: 18, borderRadius: 3, borderWidth: 1.5, borderColor: T.dim, alignItems: 'center', justifyContent: 'center' },
  checkMark: { color: '#fff', fontSize: 12, fontWeight: '900' },
  snapValue: { flexDirection: 'row', alignItems: 'center', gap: 6, height: TOUCH, minWidth: 96, paddingHorizontal: 8, borderRadius: 4, backgroundColor: T.panelAlt, borderWidth: 1, borderColor: T.divider },
  snapText: { color: T.text, fontSize: 12, flex: 1, fontVariant: ['tabular-nums'] },
  menu: { position: 'absolute', minWidth: 220, backgroundColor: T.panel, borderRadius: 6, borderWidth: 1, borderColor: T.divider, paddingVertical: 4 },
  menuItem: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: TOUCH, paddingHorizontal: 12 },
  menuText: { color: T.text, fontSize: 14 },
});
