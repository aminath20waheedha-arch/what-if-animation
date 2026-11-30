import React, { useRef, useState } from 'react';
import { HostInstance, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { cam, resetCam } from './camera';
import { ColorPicker } from './ColorPicker';
import * as E from './edits';
import { Icon, IconName } from './icons';
import { MenuEntry, MenuState, PopMenu } from './Menu';
import { MATERIALS, Material, Shape, boundsOf } from './model';
import { useSession } from './session';
import { PlayMode, RibbonTab, useStudio } from './store';
import { T } from './theme';

/**
 * Mezzanine + toolbar, after docs/STUDIO_REFERENCE.md §1 and §4.
 * Mezzanine: FILE ▾ | test mode ▾ ▶ ⏸ ■ | Home Model | undo redo Publish.
 * Toolbar options (long-press an empty area = right-click on desktop): Collapse toolbar,
 * Compact toolbar, Show labels.
 */
const TABS: RibbonTab[] = ['Home', 'Model'];
const MOVE_STEPS = [0.125, 0.25, 0.5, 1, 2, 4, 8];
const ROT_STEPS = [1, 5, 15, 30, 45, 90];
const MODE_LABEL: Record<PlayMode, string> = { test: 'Test', testHere: 'Test Here', run: 'Run' };
const BAR = 40; // mezzanine height

export function focusSelection() {
  const s = useStudio.getState();
  const b = boundsOf(s.world, s.selection);
  if (!b) { resetCam(); return; }
  cam.target = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2];
  cam.dist = Math.min(300, Math.max(8, Math.hypot(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]) * 1.4));
}

type OpenMenu = (items: MenuEntry[], x: number, y: number, title?: string) => void;

/** Toolbar button. With `menu` it becomes a split button: main part acts, ▾ opens the menu. */
function Tool({ icon, label, onPress, active, disabled, tint, menu, openMenu, badge }: {
  icon: IconName; label: string; onPress: () => void; active?: boolean; disabled?: boolean; tint?: string;
  menu?: () => MenuEntry[]; openMenu?: OpenMenu; badge?: React.ReactNode;
}) {
  const { compact, showLabels } = useStudio((s) => s.toolbar);
  const ref = useRef<HostInstance>(null);
  const h = compact ? 44 : 56;
  const showMenu = () => ref.current?.measureInWindow((x, y, _w, hh) => menu && openMenu?.(menu(), x, y + hh, label));
  return (
    <View ref={ref} style={r.toolWrap}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ selected: !!active, disabled: !!disabled }}
        onPress={onPress}
        onLongPress={menu ? showMenu : undefined}
        disabled={disabled}
        style={({ pressed }) => [r.tool, { height: h, minWidth: showLabels ? (compact ? 46 : 56) : 40 }, active && r.toolOn, pressed && { backgroundColor: T.tabOn }, disabled && { opacity: 0.35 }]}
      >
        <View>
          <Icon name={icon} size={compact ? 19 : 24} color={tint ?? T.text} />
          {badge}
        </View>
        {showLabels && <Text style={[r.toolLabel, { fontSize: compact ? 10 : 11 }]} numberOfLines={1}>{label}</Text>}
      </Pressable>
      {menu && (
        <Pressable style={[r.caret, { height: h }]} onPress={showMenu} accessibilityLabel={`${label} options`}>
          <Icon name="chevronDown" size={11} color={T.dim} />
        </Pressable>
      )}
    </View>
  );
}

const Divider = () => <View style={r.divider} />;

/** Snapping control: checkbox + increment (tap the value to step through presets). */
function Snap({ on, onToggle, icon, value, onCycle, label }: { on: boolean; onToggle: () => void; icon: IconName; value: string; onCycle: () => void; label: string }) {
  const { compact } = useStudio((s) => s.toolbar);
  const h = compact ? 44 : 56;
  return (
    <View style={[r.snap, { height: h }]}>
      <Pressable onPress={onToggle} style={[r.snapCheckHit, { height: h }]} accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={`${label} snapping`}>
        <View style={[r.snapCheck, on && { backgroundColor: T.accent, borderColor: T.accent }]}>{on ? <Text style={r.checkMark}>✓</Text> : null}</View>
      </Pressable>
      <Pressable onPress={onCycle} style={r.snapValue} accessibilityRole="button" accessibilityLabel={`${label} increment ${value}`}>
        <Icon name={icon} size={14} color={on ? T.text : T.faint} />
        <Text style={[r.snapText, !on && { color: T.faint }]}>{value}</Text>
      </Pressable>
    </View>
  );
}

export function Ribbon({ onExport, onPublish }: { onExport: () => void; onPublish: () => void }) {
  const s = useStudio();
  const session = useSession();
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [colorOpen, setColorOpen] = useState(false);
  const [peek, setPeek] = useState(false); // collapsed toolbar shown temporarily
  const fileRef = useRef<HostInstance>(null);
  const modeRef = useRef<HostInstance>(null);
  const openMenu: OpenMenu = (items, x, y, title) => setMenu({ items, x, y, title });

  const hasSel = s.selection.length > 0;
  const selParts = hasSel ? E.partsIn(s.world, s.selection) : [];
  const ids = selParts.map((p) => p.id);
  const allAnchored = selParts.length > 0 && selParts.every((p) => p.props!.anchored);
  const allLocked = selParts.length > 0 && selParts.every((p) => p.props!.locked);
  const allCollide = selParts.length > 0 && selParts.every((p) => p.props!.canCollide);
  const next = <V,>(list: V[], v: V) => list[(list.indexOf(v) + 1) % list.length];
  const at = (y: number): [number, number, number] => [Math.round(cam.target[0]), y, Math.round(cam.target[2])];
  const insert = (shape: Shape) => s.insertPart(shape, at(shape === 'Block' || shape === 'Wedge' ? 0.5 : 1));
  const name = session.index.projects.find((p) => p.id === session.projectId)?.name ?? 'Untitled';
  const toolbarHidden = s.toolbar.collapsed && !peek;
  const tool = (fn: () => void) => () => { fn(); setPeek(false); };

  const partMenu = (): MenuEntry[] => [
    { label: 'Block', icon: 'part', run: () => insert('Block') },
    { label: 'Sphere', icon: 'ball', run: () => insert('Ball') },
    { label: 'Wedge', icon: 'wedge', run: () => insert('Wedge') },
    { label: 'Corner Wedge', icon: 'wedge', run: () => insert('CornerWedge') },
    { label: 'Cylinder', icon: 'cylinder', run: () => insert('Cylinder') },
  ];
  const materialMenu = (): MenuEntry[] => [
    { label: 'Click object', icon: 'paint', checked: s.paint?.kind === 'material', run: () => s.setPaint(s.paint?.kind === 'material' ? null : { kind: 'material' }) },
    { sep: true },
    ...MATERIALS.map((m) => ({
      label: m, checked: m === s.currentMaterial,
      run: () => { s.setCurrentMaterial(m as Material); if (ids.length) s.apply(E.patchProps(s.world, ids, { material: m as Material }), 'Material'); },
    })),
  ];
  const groupMenu = (): MenuEntry[] => [
    { label: 'Group', icon: 'group', hint: 'Ctrl+G', disabled: !hasSel, run: s.groupSelection },
    { label: 'Group as Folder', icon: 'folder', hint: 'Alt+Ctrl+G', disabled: !hasSel, run: () => s.apply(E.group(s.world, s.selection, 'Folder'), 'Group as Folder') },
    { label: 'Ungroup', icon: 'ungroup', hint: 'Ctrl+U', disabled: !hasSel, run: s.ungroupSelection },
  ];
  const lockMenu = (): MenuEntry[] => [
    { label: 'Click object to lock', icon: 'paint', checked: s.paint?.kind === 'lock', run: () => s.setPaint(s.paint?.kind === 'lock' ? null : { kind: 'lock' }) },
    { label: 'Unlock All', run: () => {
      const locked = Object.values(s.world.byId).filter((i) => i.props?.locked).map((i) => i.id);
      s.apply(E.patchProps(s.world, locked, { locked: false }), 'Unlock All');
    } },
  ];
  const anchorMenu = (): MenuEntry[] => [
    { label: 'Click object to anchor', icon: 'paint', checked: s.paint?.kind === 'anchor', run: () => s.setPaint(s.paint?.kind === 'anchor' ? null : { kind: 'anchor' }) },
  ];

  const windowMenu = (): MenuEntry[] => [
    ...(['explorer', 'properties', 'toolbox', 'output'] as const).map((k) => ({
      label: k[0].toUpperCase() + k.slice(1), checked: s.panels[k], run: () => s.togglePanel(k),
    })),
    { sep: true },
    { label: 'Camera joystick', icon: 'camera', checked: s.flyControls, run: () => s.setFlyControls(!s.flyControls) },
  ];
  const toolbarOptions = (): MenuEntry[] => [
    { label: 'Collapse toolbar', checked: s.toolbar.collapsed, run: () => { s.setToolbar({ collapsed: !s.toolbar.collapsed }); setPeek(false); } },
    { label: 'Compact toolbar', checked: s.toolbar.compact, run: () => s.setToolbar({ compact: !s.toolbar.compact }) },
    { label: 'Show labels', checked: s.toolbar.showLabels, run: () => s.setToolbar({ showLabels: !s.toolbar.showLabels }) },
  ];
  const openFile = () => fileRef.current?.measureInWindow((x, y, _w, h) => openMenu([
    { label: 'Home (save and close)', icon: 'home', run: () => session.closeToHome() },
    { label: 'Save', icon: 'save', hint: 'Ctrl+S', run: () => session.save().then(() => s.log('Saved')) },
    { label: 'Export world JSON', icon: 'export', run: onExport },
    { label: 'Publish', icon: 'publish', run: onPublish },
    { sep: true },
    { label: 'Window', icon: 'explorer', sub: windowMenu() },
    { label: 'Toolbar', icon: 'menu', sub: toolbarOptions() },
  ], x, y + h, 'File'));
  const openMode = () => modeRef.current?.measureInWindow((x, y, _w, h) => openMenu((['test', 'testHere', 'run'] as PlayMode[]).map((m) => ({
    label: MODE_LABEL[m], checked: s.playMode === m, hint: m === 'test' ? 'F5' : m === 'run' ? 'F8' : undefined, run: () => s.setPlayMode(m),
  })), x, y + h, 'Testing mode'));

  const transform = (
    <>
      <Tool icon="select" label="Select" active={s.tool === 'select'} onPress={tool(() => s.setTool('select'))} />
      <Tool icon="move" label="Move" active={s.tool === 'move'} onPress={tool(() => s.setTool('move'))} />
      <Tool icon="scale" label="Scale" active={s.tool === 'scale'} onPress={tool(() => s.setTool('scale'))} />
      <Tool icon="rotate" label="Rotate" active={s.tool === 'rotate'} onPress={tool(() => s.setTool('rotate'))} />
      <Tool icon="local" label={s.space === 'local' ? 'Local' : 'World'} active={s.space === 'local'} onPress={() => s.setSpace(s.space === 'local' ? 'world' : 'local')} />
      <Divider />
      <Snap label="Move" on={s.snap.enabled} onToggle={() => s.setSnap({ enabled: !s.snap.enabled })} icon="move" value={`${s.snap.move} studs`} onCycle={() => s.setSnap({ move: next(MOVE_STEPS, s.snap.move) })} />
      <Snap label="Rotate" on={s.snap.rotateEnabled} onToggle={() => s.setSnap({ rotateEnabled: !s.snap.rotateEnabled })} icon="rotate" value={`${s.snap.rotate}°`} onCycle={() => s.setSnap({ rotate: next(ROT_STEPS, s.snap.rotate) })} />
    </>
  );
  const windows = (
    <>
      <Tool icon="explorer" label="Explorer" active={s.panels.explorer} onPress={() => s.togglePanel('explorer')} />
      <Tool icon="properties" label="Properties" active={s.panels.properties} onPress={() => s.togglePanel('properties')} />
      <Tool icon="toolbox" label="Toolbox" active={s.panels.toolbox} onPress={() => s.togglePanel('toolbox')} />
    </>
  );
  const editGroup = (
    <>
      <Tool icon="plus" label={s.multi ? 'Multi on' : 'Multi'} active={s.multi} onPress={() => s.setMulti(!s.multi)} />
      <Tool icon="copy" label="Copy" disabled={!hasSel} onPress={s.copySelection} />
      <Tool icon="paste" label="Paste" disabled={!s.clipboard} onPress={s.pasteClipboard} />
      <Tool icon="duplicate" label="Duplicate" disabled={!hasSel} onPress={s.duplicateSelection} />
      <Tool icon="delete" label="Delete" disabled={!hasSel} onPress={s.deleteSelection} />
    </>
  );
  const colorBadge = <View style={[r.colorBadge, { backgroundColor: s.currentColor }]} />;

  return (
    <View style={r.wrap}>
      {/* mezzanine */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={r.mezz} keyboardShouldPersistTaps="handled">
        <View ref={fileRef}>
          <Pressable style={r.fileBtn} onPress={openFile} accessibilityRole="button" accessibilityLabel="File menu"><Text style={r.fileText}>FILE</Text></Pressable>
        </View>
        <View ref={modeRef}>
          <Pressable style={r.modeBtn} onPress={openMode} accessibilityRole="button" accessibilityLabel={`Testing mode ${MODE_LABEL[s.playMode]}`}>
            <Text style={r.modeText}>{MODE_LABEL[s.playMode]}</Text>
            <Icon name="chevronDown" size={12} color={T.dim} />
          </Pressable>
        </View>
        <Pressable style={r.iconBtn} onPress={() => s.setMode('play')} accessibilityRole="button" accessibilityLabel="Play"><Icon name="play" size={17} color="#4a9bff" /></Pressable>
        <Pressable style={r.iconBtn} disabled accessibilityLabel="Pause"><Icon name="pause" size={16} color={T.faint} /></Pressable>
        <Pressable style={r.iconBtn} disabled accessibilityLabel="Stop"><Icon name="stop" size={15} color="#6a2a2a" /></Pressable>
        <View style={r.tabs}>
          {TABS.map((t) => (
            <Pressable key={t} onPress={() => { s.setTab(t); if (s.toolbar.collapsed) setPeek(s.tab === t ? !peek : true); }} style={[r.tab, s.tab === t && r.tabOn]} accessibilityRole="tab" accessibilityState={{ selected: s.tab === t }}>
              <Text style={[r.tabText, s.tab === t && { color: '#fff' }]}>{t}</Text>
            </Pressable>
          ))}
        </View>
        <Text style={r.projectName} numberOfLines={1}>{name}</Text>
        <Pressable style={r.iconBtn} onPress={s.undo} disabled={s.journal.cursor === 0} accessibilityLabel="Undo"><Icon name="undo" size={18} color={s.journal.cursor === 0 ? T.faint : T.text} /></Pressable>
        <Pressable style={r.iconBtn} onPress={s.redo} disabled={s.journal.cursor >= s.journal.ops.length} accessibilityLabel="Redo"><Icon name="redo" size={18} color={s.journal.cursor >= s.journal.ops.length ? T.faint : T.text} /></Pressable>
        <Pressable style={r.publish} onPress={onPublish} accessibilityRole="button" accessibilityLabel="Publish">
          <Icon name="publish" size={14} color="#fff" />
          <Text style={r.publishText}>Publish</Text>
        </Pressable>
      </ScrollView>

      {/* toolbar */}
      {!toolbarHidden && (
        <Pressable onLongPress={(e) => openMenu(toolbarOptions(), e.nativeEvent.pageX, e.nativeEvent.pageY, 'Toolbar')} delayLongPress={400} accessibilityHint="Long-press for toolbar options">
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={r.bar} keyboardShouldPersistTaps="handled">
            {s.tab === 'Home' && (
              <>
                {transform}
                <Divider />
                <Tool icon="part" label="Part" tint={T.iPart} onPress={tool(() => insert('Block'))} menu={partMenu} openMenu={openMenu} />
                <Divider />
                <Tool icon="material" label="Material" active={s.paint?.kind === 'material'} onPress={() => ids.length && s.apply(E.patchProps(s.world, ids, { material: s.currentMaterial }), 'Material')} menu={materialMenu} openMenu={openMenu} />
                <View style={r.toolWrap}>
                  <Tool icon="color" label="Color" active={s.paint?.kind === 'color'} badge={colorBadge} onPress={() => ids.length && s.apply(E.patchProps(s.world, ids, { color: s.currentColor }), 'Color')} />
                  <Pressable style={[r.caret, { height: s.toolbar.compact ? 44 : 56 }]} onPress={() => setColorOpen(true)} accessibilityLabel="Color options"><Icon name="chevronDown" size={11} color={T.dim} /></Pressable>
                </View>
                <Divider />
                <Tool icon="group" label="Group" tint={T.iModel} disabled={!hasSel} onPress={s.groupSelection} menu={groupMenu} openMenu={openMenu} />
                <Tool icon="lock" label="Lock" active={allLocked || s.paint?.kind === 'lock'} disabled={!selParts.length && s.paint?.kind !== 'lock'} onPress={() => s.apply(E.patchProps(s.world, ids, { locked: !allLocked }), allLocked ? 'Unlock' : 'Lock')} menu={lockMenu} openMenu={openMenu} />
                <Tool icon="anchor" label="Anchor" active={allAnchored || s.paint?.kind === 'anchor'} disabled={!selParts.length && s.paint?.kind !== 'anchor'} onPress={() => s.apply(E.patchProps(s.world, ids, { anchored: !allAnchored }), 'Anchor')} menu={anchorMenu} openMenu={openMenu} />
                <Divider />
                {windows}
                <Divider />
                {editGroup}
              </>
            )}
            {s.tab === 'Model' && (
              <>
                {transform}
                <Divider />
                <Tool icon="part" label="Block" tint={T.iPart} onPress={() => insert('Block')} />
                <Tool icon="ball" label="Sphere" tint={T.iPart} onPress={() => insert('Ball')} />
                <Tool icon="wedge" label="Wedge" tint={T.iPart} onPress={() => insert('Wedge')} />
                <Tool icon="wedge" label="Corner" tint={T.iPart} onPress={() => insert('CornerWedge')} />
                <Tool icon="cylinder" label="Cylinder" tint={T.iPart} onPress={() => insert('Cylinder')} />
                <Divider />
                <Tool icon="rotate" label="Rotate 90°" disabled={!hasSel} onPress={() => s.rotate90(1)} />
                <Tool icon="rotate" label="Tilt 90°" disabled={!hasSel} onPress={() => s.rotate90(0)} />
                <Divider />
                <Tool icon="group" label="Group" tint={T.iModel} disabled={!hasSel} onPress={s.groupSelection} menu={groupMenu} openMenu={openMenu} />
                <Tool icon="ungroup" label="Ungroup" disabled={!hasSel} onPress={s.ungroupSelection} />
                <Tool icon="model" label="Model" tint={T.iModel} onPress={() => s.insertContainer('Model')} />
                <Tool icon="folder" label="Folder" tint={T.iFolder} onPress={() => s.insertContainer('Folder')} />
                <Divider />
                <Tool icon="anchor" label="Anchor" active={allAnchored} disabled={!selParts.length} onPress={() => s.apply(E.patchProps(s.world, ids, { anchored: !allAnchored }), 'Anchor')} />
                <Tool icon="part" label="Collisions" active={allCollide} disabled={!selParts.length} onPress={() => s.apply(E.patchProps(s.world, ids, { canCollide: !allCollide }), 'CanCollide')} />
                <Divider />
                <Tool icon="focus" label="Focus" onPress={focusSelection} />
                <Tool icon="grid" label="Grid" active={s.showGrid} onPress={s.toggleGrid} />
                <Tool icon="camera" label="Reset cam" onPress={resetCam} />
                <Tool icon="output" label="Output" active={s.panels.output} onPress={() => s.togglePanel('output')} />
              </>
            )}
          </ScrollView>
        </Pressable>
      )}
      <PopMenu menu={menu} onClose={() => setMenu(null)} />
      <ColorPicker
        visible={colorOpen}
        value={s.currentColor}
        onPick={(h) => { s.setCurrentColor(h); if (ids.length) s.apply(E.patchProps(s.world, ids, { color: h }), 'Color'); }}
        onClose={() => setColorOpen(false)}
        onClickObject={() => s.setPaint({ kind: 'color' })}
      />
    </View>
  );
}

const r = StyleSheet.create({
  wrap: { backgroundColor: T.ribbon, borderBottomWidth: 1, borderBottomColor: T.border },
  mezz: { flexDirection: 'row', alignItems: 'center', backgroundColor: T.bar, paddingHorizontal: 4, height: BAR, flexGrow: 1 },
  fileBtn: { height: BAR, paddingHorizontal: 10, justifyContent: 'center' },
  fileText: { color: T.text, fontSize: 11, fontWeight: '700', letterSpacing: 0.5 },
  modeBtn: { height: 30, flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, borderRadius: 4, backgroundColor: '#262626', borderWidth: 1, borderColor: T.divider, marginRight: 2 },
  modeText: { color: T.text, fontSize: 12 },
  iconBtn: { width: 36, height: BAR, alignItems: 'center', justifyContent: 'center' },
  tabs: { flexDirection: 'row', alignItems: 'center', marginHorizontal: 6, flexGrow: 1, justifyContent: 'center' },
  tab: { height: 30, paddingHorizontal: 14, borderRadius: 5, justifyContent: 'center', marginHorizontal: 1 },
  tabOn: { backgroundColor: T.tabOn },
  tabText: { color: T.dim, fontWeight: '600', fontSize: 13 },
  projectName: { color: T.faint, fontSize: 11, maxWidth: 120, marginHorizontal: 6 },
  publish: { flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: T.accent, borderRadius: 5, height: 30, paddingHorizontal: 10, marginLeft: 4 },
  publishText: { color: '#fff', fontWeight: '700', fontSize: 12 },
  bar: { paddingHorizontal: 2, paddingVertical: 2, alignItems: 'center' },
  toolWrap: { flexDirection: 'row', alignItems: 'center' },
  tool: { paddingHorizontal: 4, borderRadius: 5, alignItems: 'center', justifyContent: 'center' },
  toolOn: { backgroundColor: T.toolOn },
  toolLabel: { color: T.text, marginTop: 2 },
  caret: { width: 16, alignItems: 'center', justifyContent: 'center', marginLeft: -4 },
  divider: { width: 1, height: 30, backgroundColor: T.divider, marginHorizontal: 4 },
  snap: { flexDirection: 'row', alignItems: 'center', marginHorizontal: 1 },
  snapCheckHit: { width: 30, alignItems: 'center', justifyContent: 'center' },
  snapCheck: { width: 15, height: 15, borderRadius: 3, borderWidth: 1.5, borderColor: T.dim, alignItems: 'center', justifyContent: 'center' },
  checkMark: { color: '#fff', fontSize: 10, fontWeight: '900', lineHeight: 12 },
  snapValue: { flexDirection: 'row', alignItems: 'center', gap: 4, height: 30, minWidth: 78, paddingHorizontal: 6, borderRadius: 4, backgroundColor: T.panelAlt, borderWidth: 1, borderColor: T.divider },
  snapText: { color: T.text, fontSize: 11, fontVariant: ['tabular-nums'] },
  colorBadge: { position: 'absolute', right: -3, bottom: -2, width: 9, height: 9, borderRadius: 2, borderWidth: 1, borderColor: '#000' },
});
