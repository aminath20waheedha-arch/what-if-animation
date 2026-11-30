import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, GestureResponderEvent, HostInstance, PanResponder, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import * as E from './edits';
import { search } from './explorerFilter';
import { Icon, IconName } from './icons';
import { PopMenu, MenuEntry, MenuState } from './Menu';
import { Instance, World, isAncestor, isService, makeContainer, makePart } from './model';
import { useStudio } from './store';
import { T } from './theme';

/** Row metrics (docs/STUDIO_REFERENCE.md §2): dense like the desktop tree, whole row tappable. */
export const ROW = 28;
const INDENT = 14;

export const CLASS_TINT: Record<string, string> = {
  Workspace: '#5aa9ff', Players: '#6fb7ff', Lighting: T.iLight, MaterialService: '#c0c0c0', ReplicatedFirst: T.iStorage,
  ReplicatedStorage: T.iStorage, ServerScriptService: T.iScript, ServerStorage: T.iService, StarterGui: T.iGui,
  StarterPack: '#d7a05a', StarterPlayer: '#8fc7ff', Teams: '#ff8a8a', SoundService: '#7fd6ff', TextChatService: '#9bd28a',
  Model: T.iModel, Folder: T.iFolder, SpawnLocation: '#9fd36a', Part: T.iPart,
};
const CLASS_ICON: Record<string, IconName> = {
  Workspace: 'workspace', Players: 'players', Lighting: 'lighting', MaterialService: 'material', ReplicatedFirst: 'replicatedStorage',
  ReplicatedStorage: 'replicatedStorage', ServerScriptService: 'serverScriptService', ServerStorage: 'replicatedStorage',
  StarterGui: 'starterGui', StarterPack: 'toolbox', StarterPlayer: 'players', Teams: 'flagTeams', SoundService: 'sound',
  TextChatService: 'chat', Model: 'model', Folder: 'folder', SpawnLocation: 'spawn',
};
const SHAPE_ICON: Record<string, IconName> = { Block: 'part', Ball: 'ball', Cylinder: 'cylinder', Wedge: 'wedge', CornerWedge: 'wedge' };

export function iconFor(inst: Instance): { name: IconName; tint: string } {
  if (inst.props && inst.className === 'Part') return { name: SHAPE_ICON[inst.props.shape] ?? 'part', tint: T.iPart };
  return { name: CLASS_ICON[inst.className] ?? 'part', tint: CLASS_TINT[inst.className] ?? T.text };
}

interface Row { inst: Instance; depth: number; hasKids: boolean; match: boolean }

function buildRows(w: World, expanded: Record<string, boolean>, matches: Set<string> | null): Row[] {
  const rows: Row[] = [];
  const kidsOf = new Map<string, Instance[]>();
  for (const id of w.order) {
    const i = w.byId[id];
    if (i.parent) (kidsOf.get(i.parent) ?? kidsOf.set(i.parent, []).get(i.parent)!).push(i);
  }
  // While searching: show matches plus their ancestors, fully expanded.
  let visible: Set<string> | null = null;
  if (matches) {
    visible = new Set();
    for (const id of matches) {
      visible.add(id);
      let p = w.byId[id]?.parent;
      while (p) { visible.add(p); p = w.byId[p]?.parent ?? null; }
    }
  }
  const walk = (inst: Instance, depth: number) => {
    if (visible && !visible.has(inst.id)) return;
    const kids = kidsOf.get(inst.id) ?? [];
    rows.push({ inst, depth, hasKids: kids.length > 0, match: !matches || matches.has(inst.id) });
    if (visible || expanded[inst.id]) for (const k of kids) walk(k, depth + 1);
  };
  for (const id of w.order) if (!w.byId[id].parent) walk(w.byId[id], 0);
  return rows;
}

export function Explorer() {
  const world = useStudio((s) => s.world);
  const expanded = useStudio((s) => s.expanded);
  const selection = useStudio((s) => s.selection);
  const multi = useStudio((s) => s.multi);
  const query = useStudio((s) => s.explorerQuery);
  const renamingId = useStudio((s) => s.renamingId);
  const clipboard = useStudio((s) => s.clipboard);
  const incrementNames = useStudio((s) => s.incrementNames);
  const expandOnSelect = useStudio((s) => s.expandOnSelect);
  const st = useStudio.getState;
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const matches = useMemo(() => search(world, query), [world, query]);
  const rows = useMemo(() => buildRows(world, expanded, matches), [world, expanded, matches]);

  // "Expand hierarchy when selecting": selecting in the 3D view reveals the item here.
  useEffect(() => { if (expandOnSelect && selection.length) st().revealInExplorer(selection); }, [selection, expandOnSelect, st]);

  // ---- drag to reparent (long-press, then drag without lifting) ----
  const listRef = useRef<HostInstance>(null);
  const listTop = useRef(0);
  const scrollY = useRef(0);
  const drag = useRef<{ ids: string[]; armed: boolean; active: boolean; startY: number; rowId: string } | null>(null);
  const pendingMenu = useRef<{ inst: Instance; x: number; y: number } | null>(null);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const rowAt = (pageY: number) => rowsRef.current[Math.floor((pageY - listTop.current + scrollY.current) / ROW)];
  const pan = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponderCapture: () => false,
    onMoveShouldSetPanResponderCapture: (_e, g) => !!drag.current?.armed && Math.abs(g.dy) + Math.abs(g.dx) > 6,
    onPanResponderGrant: () => { if (drag.current) drag.current.active = true; },
    onPanResponderMove: (e) => {
      const r = rowAt(e.nativeEvent.pageY);
      const d = drag.current;
      const ok = r && d && !d.ids.includes(r.inst.id) && !r.inst.props && !d.ids.some((id) => isAncestor(world, id, r.inst.id));
      setDropTarget(ok ? r.inst.id : null);
    },
    onPanResponderRelease: (e) => {
      const r = rowAt(e.nativeEvent.pageY);
      const d = drag.current;
      drag.current = null;
      setDropTarget(null);
      if (!r || !d || r.inst.props) return;
      st().setSelection(d.ids);
      st().reparentSelection(r.inst.id);
    },
    onPanResponderTerminate: () => { drag.current = null; setDropTarget(null); },
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [world]);

  const onTap = (inst: Instance) => {
    drag.current = null;
    if (isService(inst.className)) { st().setSelection([]); st().toggleExpanded(inst.id); return; }
    if (multi) st().setSelection(selection.includes(inst.id) ? selection.filter((x) => x !== inst.id) : [...selection, inst.id]);
    else st().setSelection([inst.id]);
  };

  const insertInto = (parent: string, what: 'Part' | 'SpawnLocation' | 'Model' | 'Folder') => {
    let inst: Instance;
    if (what === 'Model' || what === 'Folder') inst = makeContainer(what, parent);
    else {
      inst = makePart('Block', parent, { position: [0, 0.5, 0] });
      if (what === 'SpawnLocation') inst = { ...inst, className: 'SpawnLocation', name: 'SpawnLocation', props: { ...inst.props!, size: [12, 1, 12], anchored: true } };
    }
    st().insertInstances([inst], `Insert ${what}`);
    st().revealInExplorer([inst.id]);
  };
  const insertMenu = (parent: string): MenuEntry[] => [
    { label: 'Part', icon: 'part', run: () => insertInto(parent, 'Part') },
    { label: 'SpawnLocation', icon: 'spawn', run: () => insertInto(parent, 'SpawnLocation') },
    { label: 'Model', icon: 'model', run: () => insertInto(parent, 'Model') },
    { label: 'Folder', icon: 'folder', run: () => insertInto(parent, 'Folder') },
  ];

  const openContext = (inst: Instance, x: number, y: number) => {
    const svc = isService(inst.className);
    const sel = svc ? [] : selection.includes(inst.id) ? selection : [inst.id];
    if (!svc) st().setSelection(sel);
    const container = !inst.props;
    const items: MenuEntry[] = svc ? [
      { label: 'Paste Into', icon: 'paste', disabled: !clipboard, hint: 'Ctrl+Shift+V', run: () => { st().setSelection([inst.id]); st().pasteInto(); } },
      { label: 'Insert Object', icon: 'plus', hint: 'Ctrl+I', sub: insertMenu(inst.id) },
      { sep: true },
      { label: 'Select Children', run: () => { st().setSelection([inst.id]); st().selectChildren(); } },
      { label: 'Expand All', run: () => st().setExpandedDeep(inst.id, true) },
      { label: 'Collapse All', run: () => st().setExpandedDeep(inst.id, false) },
    ] : [
      { label: 'Cut', icon: 'cut', hint: 'Ctrl+X', run: () => st().cutSelection() },
      { label: 'Copy', icon: 'copy', hint: 'Ctrl+C', run: () => st().copySelection() },
      { label: 'Paste Into', icon: 'paste', hint: 'Ctrl+Shift+V', disabled: !clipboard || !container, run: () => st().pasteInto() },
      { label: 'Duplicate', icon: 'duplicate', hint: 'Ctrl+D', run: () => st().duplicateSelection() },
      { label: 'Delete', icon: 'delete', danger: true, hint: 'Del', run: () => st().deleteSelection() },
      { label: 'Rename', icon: 'rename', hint: 'F2', disabled: sel.length !== 1, run: () => { setDraft(inst.name); st().setRenaming(inst.id); } },
      { sep: true },
      { label: 'Group', icon: 'group', hint: 'Ctrl+G', run: () => st().groupSelection() },
      { label: 'Group as a Folder', icon: 'folder', hint: 'Alt+Ctrl+G', run: () => st().apply(E.group(st().world, st().selection, 'Folder'), 'Group as Folder') },
      { label: 'Ungroup', icon: 'ungroup', hint: 'Ctrl+U', disabled: !sel.some((id) => !world.byId[id]?.props), run: () => st().ungroupSelection() },
      { sep: true },
      { label: 'Hierarchy', sub: [
        { label: 'Select Children', run: () => st().selectChildren() },
        { label: 'Select Parent(s)', run: () => st().selectParents() },
        { label: 'Expand All', disabled: !container, run: () => st().setExpandedDeep(inst.id, true) },
        { label: 'Collapse All', disabled: !container, run: () => st().setExpandedDeep(inst.id, false) },
      ] },
      { label: 'Insert Object', icon: 'plus', hint: 'Ctrl+I', disabled: !container, sub: insertMenu(inst.id) },
      { sep: true },
      { label: 'Copy as JSON', run: () => {
        const p = inst.props;
        const json = JSON.stringify({ ClassName: inst.className, Name: inst.name, ...(p ? { Anchored: p.anchored, CanCollide: p.canCollide, Locked: p.locked, Material: p.material, Color: p.color, Transparency: p.transparency, Size: p.size, Position: p.position, Orientation: p.orientation } : {}) });
        st().log(json);
      } },
    ];
    setMenu({ items, x, y, title: svc ? inst.name : sel.length > 1 ? `${sel.length} items` : `${inst.className} "${inst.name}"` });
  };

  const commitRename = () => {
    const id = useStudio.getState().renamingId;
    if (id) st().apply(E.rename(st().world, id, draft), 'Rename');
    st().setRenaming(null);
  };

  return (
    <View style={{ flex: 1 }}>
      <View style={x.searchBar}>
        <Icon name="search" size={14} color={T.faint} />
        <TextInput
          style={x.searchInput}
          value={query}
          onChangeText={(q) => st().setExplorerQuery(q)}
          placeholder="Filter workspace (Ctrl+Shift+X)"
          placeholderTextColor={T.faint}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
          accessibilityLabel="Explorer search"
        />
        {query ? (
          <Pressable style={x.barBtn} onPress={() => st().setExplorerQuery('')} accessibilityLabel="Clear search"><Icon name="close" size={14} color={T.dim} /></Pressable>
        ) : null}
        <Pressable
          style={x.barBtn}
          accessibilityLabel="Explorer options"
          onPress={(e) => setMenu({
            x: e.nativeEvent.pageX - 220, y: e.nativeEvent.pageY + 12, title: 'Explorer', items: [
              { label: 'Increment names for new instances', checked: incrementNames, run: () => st().setExplorerOption({ incrementNames: !incrementNames }) },
              { label: 'Expand hierarchy when selecting', checked: expandOnSelect, run: () => st().setExplorerOption({ expandOnSelect: !expandOnSelect }) },
              { sep: true },
              { label: 'Collapse All', run: () => { for (const id of world.order) if (!world.byId[id].parent) st().setExpandedDeep(id, false); } },
            ],
          })}
        >
          <Icon name="more" size={16} color={T.dim} />
        </Pressable>
      </View>
      {matches && <Text style={x.resultCount}>{matches.size} result{matches.size === 1 ? '' : 's'}</Text>}
      <View
        ref={listRef}
        style={{ flex: 1 }}
        onLayout={() => listRef.current?.measureInWindow((_x, y) => { listTop.current = y; })}
        {...pan.panHandlers}
      >
        <FlatList
          data={rows}
          keyExtractor={(r) => r.inst.id}
          initialNumToRender={40}
          windowSize={9}
          scrollEnabled={!drag.current?.active}
          onScroll={(e) => { scrollY.current = e.nativeEvent.contentOffset.y; }}
          scrollEventThrottle={16}
          getItemLayout={(_d, i) => ({ length: ROW, offset: ROW * i, index: i })}
          keyboardShouldPersistTaps="handled"
          renderItem={({ item }) => {
            const { inst } = item;
            const sel = selection.includes(inst.id);
            const ic = iconFor(inst);
            const isOpen = !!expanded[inst.id] || !!matches;
            const svc = isService(inst.className);
            const showPlus = sel ? !inst.props : false;
            return (
              <Pressable
                onPress={() => onTap(inst)}
                delayLongPress={350}
                onLongPress={(e: GestureResponderEvent) => {
                  // Long-press arms a drag. If the finger lifts without dragging, the context menu opens
                  // (the touch version of right-click). Opening it now would block the drag.
                  const ids = svc ? [] : selection.includes(inst.id) ? selection : [inst.id];
                  drag.current = { ids, armed: !svc, active: false, startY: e.nativeEvent.pageY, rowId: inst.id };
                  pendingMenu.current = { inst, x: e.nativeEvent.pageX, y: e.nativeEvent.pageY };
                }}
                onPressOut={() => {
                  const pm = pendingMenu.current;
                  if (!pm) return;
                  // The drag responder may be taking over right now; decide after it has.
                  setTimeout(() => {
                    pendingMenu.current = null;
                    if (drag.current?.active) return;
                    openContext(pm.inst, pm.x, pm.y);
                  }, 40);
                }}
                style={[x.row, sel && x.rowSel, dropTarget === inst.id && x.rowDrop]}
                accessibilityRole="button"
                accessibilityState={{ selected: sel, expanded: item.hasKids ? isOpen : undefined }}
                accessibilityLabel={`${inst.className} ${inst.name}`}
              >
                <View style={{ width: 4 + item.depth * INDENT }} />
                <Pressable
                  style={x.chev}
                  hitSlop={{ top: 0, bottom: 0, left: 6, right: 0 }}
                  onPress={() => item.hasKids && !matches && st().toggleExpanded(inst.id)}
                  onLongPress={() => item.hasKids && st().setExpandedDeep(inst.id, !isOpen)}
                  accessibilityLabel={item.hasKids ? (isOpen ? 'Collapse' : 'Expand') : undefined}
                >
                  {item.hasKids ? <Icon name={isOpen ? 'chevronDown' : 'chevronRight'} size={13} color={T.dim} /> : null}
                </Pressable>
                <Icon name={ic.name} size={15} color={ic.tint} />
                {renamingId === inst.id ? (
                  <TextInput
                    style={x.renameInput}
                    value={draft}
                    onChangeText={setDraft}
                    autoFocus
                    selectTextOnFocus
                    onSubmitEditing={commitRename}
                    onBlur={commitRename}
                    returnKeyType="done"
                    autoCorrect={false}
                    autoCapitalize="none"
                  />
                ) : (
                  <Text style={[x.name, !item.match && { color: T.faint }, inst.props?.locked && { fontStyle: 'italic' }]} numberOfLines={1}>{inst.name}</Text>
                )}
                {inst.props?.locked ? <Icon name="lock" size={11} color={T.faint} /> : null}
                {(showPlus || svc) && (
                  <Pressable
                    style={x.plus}
                    onPress={(e) => setMenu({ x: e.nativeEvent.pageX - 200, y: e.nativeEvent.pageY + 8, title: `Insert into ${inst.name}`, items: insertMenu(inst.id) })}
                    accessibilityLabel={`Insert object into ${inst.name}`}
                  >
                    <Icon name="plusCircle" size={15} color={svc ? T.faint : T.text} />
                  </Pressable>
                )}
              </Pressable>
            );
          }}
        />
      </View>
      <PopMenu menu={menu} onClose={() => { setMenu(null); if (drag.current && !drag.current.active) drag.current = null; }} />
    </View>
  );
}

const x = StyleSheet.create({
  searchBar: { flexDirection: 'row', alignItems: 'center', height: 32, overflow: 'hidden', marginHorizontal: 6, marginVertical: 4, paddingLeft: 8, borderRadius: 4, backgroundColor: T.panelAlt, borderWidth: 1, borderColor: T.divider, gap: 6 },
  searchInput: { flex: 1, minWidth: 0, color: T.text, fontSize: 12, paddingVertical: 0, height: 30 },
  barBtn: { width: 32, height: 30, alignItems: 'center', justifyContent: 'center' },
  resultCount: { color: T.faint, fontSize: 11, paddingHorizontal: 10, paddingBottom: 2 },
  row: { height: ROW, flexDirection: 'row', alignItems: 'center', paddingRight: 4, gap: 6 },
  rowSel: { backgroundColor: T.accentDim },
  rowDrop: { borderWidth: 1, borderColor: T.accent, backgroundColor: '#1d3357' },
  chev: { width: 18, height: ROW, alignItems: 'center', justifyContent: 'center', marginRight: -2 },
  name: { color: T.text, fontSize: 13, flex: 1 },
  renameInput: { flex: 1, height: ROW - 4, color: T.text, fontSize: 13, paddingVertical: 0, paddingHorizontal: 4, backgroundColor: T.panelAlt, borderWidth: 1, borderColor: T.accent, borderRadius: 2 },
  plus: { width: 28, height: ROW, alignItems: 'center', justifyContent: 'center' },
});
