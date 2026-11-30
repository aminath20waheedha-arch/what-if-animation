import { create } from 'zustand';
import * as E from './edits';
import {
  Draft, Journal, canRedo, canUndo, commitTx, current, newJournal, redo as jRedo, replay, undo as jUndo,
} from './journal';
import { Instance, Material, PALETTE, Shape, World, boundsOf, children, isService, makeContainer, makePart, selectionRoot, starterWorld } from './model';
import { rotateDrafts } from './gizmo';
import { loadSettings, previousCrash, saveSettings } from './breadcrumbs';

export type Tool = 'select' | 'move' | 'scale' | 'rotate';
export type PanelName = 'explorer' | 'properties' | 'toolbox' | 'output';
export type RibbonTab = 'Home' | 'Model' | 'View' | 'Test';
export type LogLevel = 'info' | 'warn' | 'error';
export interface LogLine { id: number; time: number; level: LogLevel; text: string }

/** Sizes of the docked windows (points / fractions). Changed by dragging splitters. */
export interface Layout { leftW: number; rightW: number; explorerFrac: number; outputH: number; sheetFrac: number }
export const DEFAULT_LAYOUT: Layout = { leftW: 240, rightW: 240, explorerFrac: 0.45, outputH: 120, sheetFrac: 0.38 };

export type Paint = null | { kind: 'color' } | { kind: 'material' } | { kind: 'anchor' } | { kind: 'lock' };
export type PlayMode = 'test' | 'testHere' | 'run';
export interface ToolbarPrefs { compact: boolean; showLabels: boolean; collapsed: boolean }
export interface OutputPrefs { level: 'all' | LogLevel; text: string; timestamps: boolean }

export interface Snap { enabled: boolean; rotateEnabled: boolean; move: number; rotate: number }

interface State {
  journal: Journal;
  world: World;
  /** Transient world shown while a handle drag is in progress (not journaled). */
  live: World | null;
  selection: string[];
  multi: boolean; // tap adds to selection instead of replacing it
  clipboard: E.Clipboard | null;
  tool: Tool;
  snap: Snap;
  mode: 'edit' | 'play';
  tab: RibbonTab;
  panels: Record<PanelName, boolean>;
  activePanel: PanelName;
  expanded: Record<string, boolean>;
  output: LogLine[];
  showGrid: boolean;
  layout: Layout;
  paint: Paint;
  currentColor: string;
  currentMaterial: Material;
  space: 'world' | 'local';
  dragReadout: string | null;
  toolbar: ToolbarPrefs;
  playMode: PlayMode;
  paused: boolean;
  outputPrefs: OutputPrefs;
  explorerQuery: string;
  renamingId: string | null;
  collapsedSections: Record<string, boolean>;
  recentInserts: string[];
  incrementNames: boolean;
  safeMode: boolean;
  lastCrash: string[] | null;
  expandOnSelect: boolean;
  /** A finger is on the 3D view: render continuously instead of on demand. */
  interacting: boolean;
  /** Edit-mode camera joystick and up/down buttons. */
  flyControls: boolean;
  setInteracting: (v: boolean) => void;
  setFlyControls: (v: boolean) => void;
  dirty: number; // bumps on every journal change; persistence watches it

  apply: (r: E.EditResult, label: string) => boolean;
  tapInstance: (id: string | null) => void;
  setSelection: (ids: string[]) => void;
  setMulti: (v: boolean) => void;
  setTool: (t: Tool) => void;
  setSnap: (s: Partial<Snap>) => void;
  setMode: (m: 'edit' | 'play') => void;
  setTab: (t: RibbonTab) => void;
  togglePanel: (p: PanelName) => void;
  showPanel: (p: PanelName) => void;
  toggleExpanded: (id: string) => void;
  toggleGrid: () => void;
  setLayout: (p: Partial<Layout>) => void;
  setPaint: (p: Paint) => void;
  setCurrentColor: (c: string) => void;
  setCurrentMaterial: (m: Material) => void;
  setSpace: (s: 'world' | 'local') => void;
  setDragReadout: (t: string | null) => void;
  setToolbar: (p: Partial<ToolbarPrefs>) => void;
  setPlayMode: (m: PlayMode) => void;
  setPaused: (p: boolean) => void;
  setOutputPrefs: (p: Partial<OutputPrefs>) => void;
  setExplorerQuery: (q: string) => void;
  setRenaming: (id: string | null) => void;
  toggleSection: (name: string) => void;
  noteInsert: (key: string) => void;
  /** Tap in the 3D view: paint modes apply, locked parts are skipped. */
  tapInViewport: (id: string | null) => void;
  pasteInto: () => void;
  selectChildren: () => void;
  selectParents: () => void;
  rotate90: (axis: 0 | 1) => void;
  setExplorerOption: (p: { incrementNames?: boolean; expandOnSelect?: boolean }) => void;
  setSafeMode: (v: boolean) => void;
  dismissCrash: () => void;
  /** Expand every ancestor so these ids are visible (Explorer "Expand hierarchy when selecting"). */
  revealInExplorer: (ids: string[]) => void;
  setExpandedDeep: (id: string, open: boolean) => void;
  reparentSelection: (parent: string) => void;
  log: (text: string, level?: LogLevel) => void;
  clearOutput: () => void;

  insertPart: (shape: Shape, at?: [number, number, number]) => void;
  insertInstances: (insts: Instance[], label: string) => void;
  insertContainer: (c: 'Model' | 'Folder') => void;
  deleteSelection: () => void;
  copySelection: () => void;
  cutSelection: () => void;
  pasteClipboard: () => void;
  duplicateSelection: () => void;
  groupSelection: () => void;
  ungroupSelection: () => void;
  beginLive: (drafts: Draft[]) => void;
  endLive: (drafts: Draft[] | null, label: string) => void;
  undo: () => void;
  redo: () => void;
  loadJournal: (j: Journal) => void;
  newWorld: () => void;
}

/**
 * "Increment names for new instances": a created instance whose name is already used by a
 * sibling gets the next free number (Part, Part1, Part2...).
 */
function incrementNames(w: World, drafts: Draft[]): Draft[] {
  const taken = new Map<string, Set<string>>();
  const namesUnder = (pid: string) => {
    let set = taken.get(pid);
    if (!set) { set = new Set(children(w, pid).map((c) => c.name)); taken.set(pid, set); }
    return set;
  };
  return drafts.map((d) => {
    if (d.type !== 'create' || !d.after?.parent) return d;
    const names = namesUnder(d.after.parent);
    let name = d.after.name;
    if (names.has(name)) {
      const base = name.replace(/\d+$/, '');
      let n = 1;
      while (names.has(base + n)) n++;
      name = base + n;
    }
    names.add(name);
    return name === d.after.name ? d : { ...d, after: { ...d.after, name } };
  });
}

let logId = 0;
const MAX_LOG = 500;

const keepExisting = (w: World, ids: string[]) => ids.filter((id) => w.byId[id]);

export const useStudio = create<State>((set, get) => {
  const initial = newJournal(starterWorld());
  return {
    journal: initial,
    world: current(initial),
    live: null,
    selection: [],
    multi: false,
    clipboard: null,
    tool: 'select',
    snap: { enabled: true, rotateEnabled: true, move: 1, rotate: 15 },
    mode: 'edit',
    tab: 'Home',
    panels: { explorer: true, properties: true, toolbox: false, output: false },
    activePanel: 'explorer',
    expanded: { Workspace: true },
    output: [],
    showGrid: true,
    layout: { ...DEFAULT_LAYOUT },
    paint: null,
    currentColor: PALETTE[3],
    currentMaterial: 'Plastic',
    space: 'world',
    dragReadout: null,
    toolbar: { compact: true, showLabels: true, collapsed: false },
    playMode: 'test',
    paused: false,
    outputPrefs: { level: 'all', text: '', timestamps: true },
    explorerQuery: '',
    renamingId: null,
    collapsedSections: {},
    recentInserts: [],
    incrementNames: false,
    safeMode: loadSettings().safeMode,
    lastCrash: previousCrash(),
    expandOnSelect: true,
    dirty: 0,
    interacting: false,
    flyControls: true,
    setInteracting: (interacting) => { if (get().interacting !== interacting) set({ interacting }); },
    setFlyControls: (flyControls) => set({ flyControls }),

    apply: (r, label) => {
      const s = get();
      if (s.incrementNames && /^(Insert|Paste|Duplicate)/.test(label)) r = { ...r, drafts: incrementNames(s.world, r.drafts) };
      const res = commitTx(s.journal, s.world, r.drafts, label);
      if (!res) return false;
      set({
        journal: res.journal,
        world: res.world,
        selection: keepExisting(res.world, r.select ?? s.selection),
        dirty: s.dirty + 1,
      });
      return true;
    },

    tapInstance: (id) => {
      const { world, multi, selection } = get();
      if (!id) { if (!multi) set({ selection: [] }); return; }
      const root = selectionRoot(world, id);
      if (!multi) { set({ selection: [root] }); return; }
      set({ selection: selection.includes(root) ? selection.filter((x) => x !== root) : [...selection, root] });
    },
    setSelection: (ids) => set({ selection: keepExisting(get().world, ids) }),
    setMulti: (multi) => set({ multi }),
    setTool: (tool) => set({ tool }),
    setSnap: (p) => set({ snap: { ...get().snap, ...p } }),
    setMode: (mode) => {
      set({ mode, live: null });
      get().log(mode === 'play' ? 'Play started' : 'Play stopped');
    },
    setTab: (tab) => set({ tab }),
    togglePanel: (p) => {
      const panels = { ...get().panels, [p]: !get().panels[p] };
      set({ panels, activePanel: panels[p] ? p : get().activePanel });
    },
    showPanel: (p) => set({ panels: { ...get().panels, [p]: true }, activePanel: p }),
    toggleExpanded: (id) => set({ expanded: { ...get().expanded, [id]: !get().expanded[id] } }),
    toggleGrid: () => set({ showGrid: !get().showGrid }),
    setLayout: (p) => set({ layout: { ...get().layout, ...p } }),
    setPaint: (paint) => set({ paint }),
    setCurrentColor: (currentColor) => set({ currentColor }),
    setCurrentMaterial: (currentMaterial) => set({ currentMaterial }),
    setSpace: (space) => set({ space }),
    setDragReadout: (dragReadout) => set({ dragReadout }),
    setToolbar: (p) => set({ toolbar: { ...get().toolbar, ...p } }),
    setPlayMode: (playMode) => set({ playMode }),
    setPaused: (paused) => set({ paused }),
    setOutputPrefs: (p) => set({ outputPrefs: { ...get().outputPrefs, ...p } }),
    setExplorerQuery: (explorerQuery) => set({ explorerQuery }),
    setRenaming: (renamingId) => set({ renamingId }),
    toggleSection: (name) => set({ collapsedSections: { ...get().collapsedSections, [name]: !get().collapsedSections[name] } }),
    noteInsert: (key) => set({ recentInserts: [key, ...get().recentInserts.filter((k) => k !== key)].slice(0, 12) }),

    tapInViewport: (id) => {
      const s = get();
      const inst = id ? s.world.byId[id] : null;
      if (inst?.props?.locked && s.paint?.kind !== 'lock') { s.tapInstance(null); return; } // Locked parts can't be picked
      if (s.paint && inst?.props) {
        const p = inst.props;
        const patch =
          s.paint.kind === 'color' ? { color: s.currentColor } :
          s.paint.kind === 'material' ? { material: s.currentMaterial } :
          s.paint.kind === 'anchor' ? { anchored: !p.anchored } : { locked: !p.locked };
        s.apply(E.patchProps(s.world, [inst.id], patch), s.paint.kind === 'color' ? 'Paint Color' : s.paint.kind === 'material' ? 'Paint Material' : s.paint.kind === 'anchor' ? 'Anchor' : 'Lock');
        return;
      }
      if (s.paint) return;
      s.tapInstance(id);
    },
    pasteInto: () => {
      const { clipboard, selection, world } = get();
      if (!clipboard) return;
      const targets = selection.filter((id) => world.byId[id] && !world.byId[id].props);
      const parents = targets.length ? targets : ['Workspace'];
      const drafts = parents.flatMap((pid) => E.paste(clipboard, pid).drafts);
      get().apply({ drafts }, 'Paste Into');
    },
    selectChildren: () => {
      const { world, selection } = get();
      set({ selection: selection.flatMap((id) => children(world, id).map((c) => c.id)) });
    },
    selectParents: () => {
      const { world, selection } = get();
      const ps = new Set<string>();
      for (const id of selection) { const p = world.byId[id]?.parent; if (p && !isService(world.byId[p].className)) ps.add(p); }
      set({ selection: [...ps] });
    },
    setExplorerOption: (p) => set(p),
    setSafeMode: (safeMode) => { set({ safeMode }); saveSettings({ safeMode }); },
    dismissCrash: () => set({ lastCrash: null }),
    revealInExplorer: (ids) => {
      const { world, expanded } = get();
      const next = { ...expanded };
      let changed = false;
      for (const id of ids) {
        let cur = world.byId[id]?.parent;
        while (cur) { if (!next[cur]) { next[cur] = true; changed = true; } cur = world.byId[cur]?.parent ?? null; }
      }
      if (changed) set({ expanded: next });
    },
    setExpandedDeep: (id, open) => {
      const { world, expanded } = get();
      const next = { ...expanded, [id]: open };
      const walk = (pid: string) => { for (const c of children(world, pid)) { if (!c.props) next[c.id] = open; walk(c.id); } };
      walk(id);
      set({ expanded: next });
    },
    reparentSelection: (parent) => {
      const { world, selection } = get();
      if (get().apply(E.reparent(world, selection, parent), 'Reparent')) get().revealInExplorer(selection);
    },
    rotate90: (axis) => {
      const { world, selection } = get();
      const b = boundsOf(world, selection);
      if (!b) return;
      const pivot: [number, number, number] = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2];
      get().apply({ drafts: rotateDrafts(world, E.partsIn(world, selection), axis, 90, pivot) }, axis === 1 ? 'Rotate 90°' : 'Tilt 90°');
    },
    log: (text, level = 'info') => {
      const line: LogLine = { id: ++logId, time: Date.now(), level, text };
      set({ output: [...get().output, line].slice(-MAX_LOG) });
    },
    clearOutput: () => set({ output: [] }),

    insertPart: (shape, at) => {
      const p = makePart(shape, 'Workspace');
      if (at) p.props!.position = at;
      else p.props!.position = [0, p.props!.size[1] / 2 + 1, 0];
      get().apply(E.createInstances([p]), `Insert ${shape}`);
    },
    insertInstances: (insts, label) => { get().apply(E.createInstances(insts), label); },
    insertContainer: (c) => {
      const sel = get().selection[0];
      const parentInst = sel ? get().world.byId[sel] : null;
      const parent = parentInst && !parentInst.props ? parentInst.id : 'Workspace';
      get().apply(E.createInstances([makeContainer(c, parent)]), `Insert ${c}`);
    },
    deleteSelection: () => { get().apply(E.deleteInstances(get().world, get().selection), 'Delete'); },
    copySelection: () => {
      const { world, selection } = get();
      if (!selection.length) return;
      set({ clipboard: E.copy(world, selection) });
      get().log(`Copied ${selection.length} item(s)`);
    },
    cutSelection: () => { get().copySelection(); get().deleteSelection(); },
    pasteClipboard: () => {
      const { clipboard, world, selection } = get();
      if (!clipboard) return;
      const target = selection[0] ? world.byId[selection[0]] : null;
      const parent = target && !target.props ? target.id : target?.parent ?? 'Workspace';
      get().apply(E.paste(clipboard, parent, [0, 0, 0]), 'Paste');
    },
    duplicateSelection: () => { get().apply(E.duplicate(get().world, get().selection), 'Duplicate'); },
    groupSelection: () => { get().apply(E.group(get().world, get().selection), 'Group'); },
    ungroupSelection: () => { get().apply(E.ungroup(get().world, get().selection), 'Ungroup'); },

    beginLive: (drafts) => {
      try { set({ live: replay(get().world, drafts.map((d, i) => ({ ...d, id: 'live' + i, tx: 'live', time: 0 }))) }); }
      catch { set({ live: null }); }
    },
    endLive: (drafts, label) => {
      set({ live: null });
      if (drafts && drafts.length) get().apply({ drafts }, label);
    },

    undo: () => {
      const s = get();
      if (!canUndo(s.journal)) return;
      const r = jUndo(s.journal, s.world);
      set({ journal: r.journal, world: r.world, selection: keepExisting(r.world, s.selection), dirty: s.dirty + 1 });
      s.log(`Undo ${r.label ?? ''}`.trim());
    },
    redo: () => {
      const s = get();
      if (!canRedo(s.journal)) return;
      const r = jRedo(s.journal, s.world);
      set({ journal: r.journal, world: r.world, selection: keepExisting(r.world, s.selection), dirty: s.dirty + 1 });
      s.log(`Redo ${r.label ?? ''}`.trim());
    },
    loadJournal: (j) => set({ journal: j, world: current(j), selection: [], live: null }),
    newWorld: () => {
      const j = newJournal(starterWorld());
      set({ journal: j, world: current(j), selection: [], live: null, dirty: get().dirty + 1 });
      get().log('New world');
    },
  };
});

/** The world to draw: the live drag preview if there is one. */
export const useShownWorld = () => useStudio((s) => s.live ?? s.world);
