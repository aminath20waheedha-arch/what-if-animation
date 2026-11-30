import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { cam, resetCam } from './camera';
import { patchProps, partsIn } from './edits';
import { boundsOf } from './model';
import { RibbonTab, useStudio } from './store';
import { T, TOUCH } from './theme';
import { ToolButton } from './widgets';

const TABS: RibbonTab[] = ['Home', 'Model', 'View', 'Test'];
const MOVE_STEPS = [0.25, 1, 4];
const ROT_STEPS = [5, 15, 45, 90];

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={r.group}>
      <View style={r.groupRow}>{children}</View>
      <Text style={r.groupTitle}>{title}</Text>
    </View>
  );
}

export function focusSelection() {
  const s = useStudio.getState();
  const b = boundsOf(s.world, s.selection);
  if (!b) { resetCam(); return; }
  cam.target = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2];
  cam.dist = Math.min(300, Math.max(8, Math.hypot(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]) * 1.4));
}

export function Ribbon({ onExport, onPublish }: { onExport: () => void; onPublish: () => void }) {
  const s = useStudio();
  const hasSel = s.selection.length > 0;
  const selParts = hasSel ? partsIn(s.world, s.selection) : [];
  const allAnchored = selParts.length > 0 && selParts.every((p) => p.props!.anchored);
  const allCollide = selParts.length > 0 && selParts.every((p) => p.props!.canCollide);
  const cycle = <V,>(list: V[], v: V) => list[(list.indexOf(v) + 1) % list.length];

  return (
    <View style={r.wrap}>
      <View style={r.tabs}>
        <Text style={r.brand}>BlockStudio</Text>
        {TABS.map((t) => (
          <Pressable key={t} onPress={() => s.setTab(t)} style={[r.tab, s.tab === t && r.tabOn]} accessibilityRole="tab" accessibilityState={{ selected: s.tab === t }}>
            <Text style={[r.tabText, s.tab === t && { color: '#fff' }]}>{t}</Text>
          </Pressable>
        ))}
        <View style={{ flex: 1 }} />
        <ToolButton icon="undo" label="Undo" onPress={s.undo} disabled={s.journal.cursor === 0} />
        <ToolButton icon="redo" label="Redo" onPress={s.redo} disabled={s.journal.cursor >= s.journal.ops.length} />
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={r.bar} keyboardShouldPersistTaps="handled">
        {s.tab === 'Home' && (
          <>
            <Group title="Clipboard">
              <ToolButton icon="paste" label="Paste" onPress={s.pasteClipboard} disabled={!s.clipboard} />
              <ToolButton icon="copy" label="Copy" onPress={s.copySelection} disabled={!hasSel} />
              <ToolButton icon="duplicate" label="Duplicate" onPress={s.duplicateSelection} disabled={!hasSel} />
            </Group>
            <Group title="Tools">
              <ToolButton icon="select" label="Select" active={s.tool === 'select'} onPress={() => s.setTool('select')} />
              <ToolButton icon="move" label="Move" active={s.tool === 'move'} onPress={() => s.setTool('move')} />
              <ToolButton icon="scale" label="Scale" active={s.tool === 'scale'} onPress={() => s.setTool('scale')} />
              <ToolButton icon="rotate" label="Rotate" active={s.tool === 'rotate'} onPress={() => s.setTool('rotate')} />
              <ToolButton icon="plus" label={s.multi ? 'Multi on' : 'Multi'} active={s.multi} onPress={() => s.setMulti(!s.multi)} />
            </Group>
            <Group title="Snap">
              <ToolButton icon="snap" label={s.snap.enabled ? 'Snap on' : 'Snap off'} active={s.snap.enabled} onPress={() => s.setSnap({ enabled: !s.snap.enabled })} />
              <ToolButton icon="move" label={`${s.snap.move} st`} onPress={() => s.setSnap({ move: cycle(MOVE_STEPS, s.snap.move) })} />
              <ToolButton icon="rotate" label={`${s.snap.rotate}°`} onPress={() => s.setSnap({ rotate: cycle(ROT_STEPS, s.snap.rotate) })} />
            </Group>
            <Group title="Insert">
              <ToolButton icon="part" label="Part" onPress={() => s.insertPart('Block', [cam.target[0], 0.5, cam.target[2]])} />
              <ToolButton icon="toolbox" label="Toolbox" onPress={() => s.showPanel('toolbox')} />
            </Group>
            <Group title="Edit">
              <ToolButton icon="delete" label="Delete" onPress={s.deleteSelection} disabled={!hasSel} />
            </Group>
          </>
        )}
        {s.tab === 'Model' && (
          <>
            <Group title="Tools">
              <ToolButton icon="select" label="Select" active={s.tool === 'select'} onPress={() => s.setTool('select')} />
              <ToolButton icon="move" label="Move" active={s.tool === 'move'} onPress={() => s.setTool('move')} />
              <ToolButton icon="scale" label="Scale" active={s.tool === 'scale'} onPress={() => s.setTool('scale')} />
              <ToolButton icon="rotate" label="Rotate" active={s.tool === 'rotate'} onPress={() => s.setTool('rotate')} />
            </Group>
            <Group title="Parts">
              <ToolButton icon="part" label="Block" onPress={() => s.insertPart('Block', [cam.target[0], 0.5, cam.target[2]])} />
              <ToolButton icon="ball" label="Ball" onPress={() => s.insertPart('Ball', [cam.target[0], 1, cam.target[2]])} />
              <ToolButton icon="cylinder" label="Cylinder" onPress={() => s.insertPart('Cylinder', [cam.target[0], 1, cam.target[2]])} />
              <ToolButton icon="wedge" label="Wedge" onPress={() => s.insertPart('Wedge', [cam.target[0], 0.5, cam.target[2]])} />
            </Group>
            <Group title="Hierarchy">
              <ToolButton icon="group" label="Group" onPress={s.groupSelection} disabled={!hasSel} />
              <ToolButton icon="ungroup" label="Ungroup" onPress={s.ungroupSelection} disabled={!hasSel} />
              <ToolButton icon="model" label="Model" onPress={() => s.insertContainer('Model')} />
              <ToolButton icon="folder" label="Folder" onPress={() => s.insertContainer('Folder')} />
            </Group>
            <Group title="Physics">
              <ToolButton icon="anchor" label="Anchor" active={allAnchored} disabled={!selParts.length}
                onPress={() => s.apply(patchProps(s.world, selParts.map((p) => p.id), { anchored: !allAnchored }), 'Anchor')} />
              <ToolButton icon="part" label="Collide" active={allCollide} disabled={!selParts.length}
                onPress={() => s.apply(patchProps(s.world, selParts.map((p) => p.id), { canCollide: !allCollide }), 'CanCollide')} />
            </Group>
          </>
        )}
        {s.tab === 'View' && (
          <>
            <Group title="Panels">
              <ToolButton icon="explorer" label="Explorer" active={s.panels.explorer} onPress={() => s.togglePanel('explorer')} />
              <ToolButton icon="properties" label="Properties" active={s.panels.properties} onPress={() => s.togglePanel('properties')} />
              <ToolButton icon="toolbox" label="Toolbox" active={s.panels.toolbox} onPress={() => s.togglePanel('toolbox')} />
              <ToolButton icon="output" label="Output" active={s.panels.output} onPress={() => s.togglePanel('output')} />
            </Group>
            <Group title="Viewport">
              <ToolButton icon="grid" label="Grid" active={s.showGrid} onPress={s.toggleGrid} />
              <ToolButton icon="focus" label="Focus" onPress={focusSelection} />
              <ToolButton icon="camera" label="Reset cam" onPress={resetCam} />
            </Group>
          </>
        )}
        {s.tab === 'Test' && (
          <>
            <Group title="Simulate">
              <ToolButton icon="play" label="Play" onPress={() => s.setMode('play')} />
            </Group>
            <Group title="World">
              <ToolButton icon="new" label="New" onPress={s.newWorld} />
              <ToolButton icon="export" label="Export" onPress={onExport} />
              <ToolButton icon="publish" label="Publish" onPress={onPublish} />
            </Group>
          </>
        )}
      </ScrollView>
    </View>
  );
}

const r = StyleSheet.create({
  wrap: { backgroundColor: T.panel, borderBottomWidth: 1, borderBottomColor: T.border },
  tabs: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 6 },
  brand: { color: T.accent, fontWeight: '900', marginRight: 8, fontSize: 14 },
  tab: { minHeight: TOUCH, paddingHorizontal: 12, justifyContent: 'center', borderBottomWidth: 2, borderBottomColor: 'transparent' },
  tabOn: { borderBottomColor: T.accent },
  tabText: { color: T.dim, fontWeight: '700' },
  bar: { paddingHorizontal: 4, paddingBottom: 2, alignItems: 'stretch' },
  group: { borderRightWidth: 1, borderRightColor: T.border, paddingHorizontal: 4, alignItems: 'center' },
  groupRow: { flexDirection: 'row', alignItems: 'center' },
  groupTitle: { color: T.dim, fontSize: 10, marginTop: 1 },
});
