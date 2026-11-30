import { create } from 'zustand';
import * as E from './edits';
import {
  Draft, Journal, canRedo, canUndo, commitTx, current, newJournal, redo as jRedo, replay, undo as jUndo,
} from './journal';
import { Instance, Shape, World, makeContainer, makePart, selectionRoot, starterWorld } from './model';

export type Tool = 'select' | 'move' | 'scale' | 'rotate';
export type PanelName = 'explorer' | 'properties' | 'toolbox' | 'output';
export type RibbonTab = 'Home' | 'Model' | 'View' | 'Test';
export type LogLevel = 'info' | 'warn' | 'error';
export interface LogLine { id: number; time: number; level: LogLevel; text: string }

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
    dirty: 0,

    apply: (r, label) => {
      const s = get();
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
