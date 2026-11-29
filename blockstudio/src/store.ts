import { create } from 'zustand';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  Doc, History, Part, Shape, addPart, commit, deserialize, duplicatePart, makePart, newHistory,
  redo, removePart, serialize, starterDoc, undo, updatePart,
} from './model';

const KEY = 'blockstudio.world.v1';

interface State {
  h: History;
  selected: string | null;
  mode: 'edit' | 'play';
  step: number; // move/resize increment
  select: (id: string | null) => void;
  setMode: (m: 'edit' | 'play') => void;
  setStep: (s: number) => void;
  add: (shape: Shape) => void;
  patch: (id: string, p: Partial<Part>) => void;
  remove: (id: string) => void;
  duplicate: (id: string) => void;
  undo: () => void;
  redo: () => void;
  save: () => Promise<void>;
  load: () => Promise<void>;
  reset: () => void;
}

export const useStudio = create<State>((set, get) => ({
  h: newHistory(starterDoc()),
  selected: null,
  mode: 'edit',
  step: 1,
  select: (id) => set({ selected: id }),
  setMode: (mode) => set({ mode, selected: mode === 'play' ? null : get().selected }),
  setStep: (step) => set({ step }),
  add: (shape) => {
    const part = makePart(shape);
    set((s) => ({ h: commit(s.h, addPart(s.h.present, part)), selected: part.id }));
  },
  patch: (id, p) => set((s) => ({ h: commit(s.h, updatePart(s.h.present, id, p)) })),
  remove: (id) => set((s) => ({ h: commit(s.h, removePart(s.h.present, id)), selected: null })),
  duplicate: (id) =>
    set((s) => {
      const r = duplicatePart(s.h.present, id);
      return { h: commit(s.h, r.doc), selected: r.newId };
    }),
  undo: () => set((s) => ({ h: undo(s.h), selected: null })),
  redo: () => set((s) => ({ h: redo(s.h), selected: null })),
  save: async () => {
    try {
      await AsyncStorage.setItem(KEY, serialize(get().h.present));
    } catch {}
  },
  load: async () => {
    try {
      const text = await AsyncStorage.getItem(KEY);
      const doc: Doc | null = text ? deserialize(text) : null;
      if (doc) set({ h: newHistory(doc), selected: null });
    } catch {}
  },
  reset: () => set({ h: newHistory(starterDoc()), selected: null }),
}));
