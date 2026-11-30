/**
 * Which screen is showing (start page or editor), the project list, and the open project.
 * Connects the editor store to on-device storage.
 */
import { create } from 'zustand';
import { current, newJournal } from './journal';
import { parts } from './model';
import { deleteProjectFile, loadIndex, loadProject, saveIndex, saveProject } from './persist';
import {
  ProjectIndex, ProjectMeta, addProject, emptyIndex, newProjectId, removeProject, uniqueName, updateProject,
} from './projects';
import { useStudio } from './store';
import { templateByKey } from './templates';
import { makeThumb } from './thumbs';
import { crumb } from './breadcrumbs';

interface Session {
  screen: 'home' | 'editor';
  index: ProjectIndex;
  loaded: boolean;
  projectId: string | null;
  error: string | null;
  init: () => Promise<void>;
  createFromTemplate: (key: string) => Promise<void>;
  open: (id: string) => Promise<void>;
  /** Save the open project now (journal + index entry with a fresh thumbnail). */
  save: () => Promise<void>;
  closeToHome: () => Promise<void>;
  rename: (id: string, name: string) => Promise<void>;
  duplicate: (id: string) => Promise<void>;
  setArchived: (id: string, archived: boolean) => Promise<void>;
  remove: (id: string) => Promise<void>;
}

const meta = (ix: ProjectIndex, id: string | null) => ix.projects.find((p) => p.id === id);

export const useSession = create<Session>((set, get) => {
  const commitIndex = async (index: ProjectIndex) => {
    set({ index });
    await saveIndex(index);
  };
  const report = (e: unknown) => {
    const msg = String((e as Error)?.message ?? e);
    set({ error: msg });
    useStudio.getState().log(msg, 'error');
  };

  return {
    screen: 'home',
    index: emptyIndex(),
    loaded: false,
    projectId: null,
    error: null,

    init: async () => {
      try { set({ index: await loadIndex(), loaded: true }); }
      catch (e) { set({ loaded: true }); report(e); }
    },

    createFromTemplate: async (key) => {
      crumb(`create:${key}`);
      try {
        const t = templateByKey(key);
        const id = newProjectId();
        const j = newJournal(t.build());
        const w = current(j);
        const now = Date.now();
        const m: ProjectMeta = {
          id, name: uniqueName(get().index, t.name), created: now, modified: now, archived: false,
          template: t.key, partCount: parts(w).length, thumb: makeThumb(w),
        };
        await saveProject(id, j);
        await commitIndex(addProject(get().index, m));
        useStudio.getState().loadJournal(j);
        crumb('enter-editor');
        set({ projectId: id, screen: 'editor' });
        useStudio.getState().log(`New ${t.name} experience: ${m.name}`);
      } catch (e) { report(e); }
    },

    open: async (id) => {
      crumb(`open:${id}`);
      try {
        const j = await loadProject(id);
        if (!j) throw new Error('Could not open this experience (file missing or damaged).');
        useStudio.getState().loadJournal(j);
        crumb('enter-editor');
        set({ projectId: id, screen: 'editor' });
        useStudio.getState().log(`Opened ${meta(get().index, id)?.name ?? id}`);
      } catch (e) { report(e); }
    },

    save: async () => {
      const id = get().projectId;
      if (!id) return;
      const { journal, world } = useStudio.getState();
      await saveProject(id, journal);
      await commitIndex(updateProject(get().index, id, { modified: Date.now(), partCount: parts(world).length, thumb: makeThumb(world) }));
    },

    closeToHome: async () => {
      try { await get().save(); } catch (e) { report(e); }
      useStudio.getState().setMode('edit');
      crumb('home');
      set({ screen: 'home', projectId: null });
    },

    rename: async (id, name) => {
      const clean = name.trim().slice(0, 60);
      if (!clean) return;
      await commitIndex(updateProject(get().index, id, { name: clean, modified: Date.now() }));
    },

    duplicate: async (id) => {
      try {
        const src = meta(get().index, id);
        const j = await loadProject(id);
        if (!src || !j) throw new Error('Could not duplicate this experience.');
        const nid = newProjectId();
        await saveProject(nid, j);
        const now = Date.now();
        await commitIndex(addProject(get().index, { ...src, id: nid, name: uniqueName(get().index, src.name + ' Copy'), created: now, modified: now, archived: false }));
      } catch (e) { report(e); }
    },

    setArchived: async (id, archived) => { await commitIndex(updateProject(get().index, id, { archived })); },

    remove: async (id) => {
      try { await deleteProjectFile(id); } catch (e) { report(e); }
      await commitIndex(removeProject(get().index, id));
    },
  };
});
