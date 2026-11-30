/**
 * On-device storage. Each project's journal is its own file in documents/projects/, plus an
 * index file listing the projects for the start page. Native writes are atomic (temp file,
 * then move). Files are used instead of AsyncStorage because AsyncStorage entries on Android
 * are size-limited and a journal can grow to megabytes. The web preview uses localStorage.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Directory, File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';
import { Journal, current, deserializeJournal, serializeJournal } from './journal';
import { parts } from './model';
import { ProjectIndex, addProject, emptyIndex, newProjectId, sanitizeIndex } from './projects';

const INDEX = 'index.json';
const OLD_SINGLE = 'blockstudio-journal.json'; // v2 single-world save
const LEGACY_KEY = 'blockstudio.world.v1'; // v1 save in AsyncStorage

interface Store {
  read(name: string): Promise<string | null>;
  write(name: string, text: string): Promise<void>;
  remove(name: string): Promise<void>;
}

const nativeStore: Store = {
  async read(name) {
    const f = new File(dir(), name);
    return f.exists ? f.text() : null;
  },
  async write(name, text) {
    const d = dir();
    const tmp = new File(d, name + '.tmp');
    await tmp.write(text);
    tmp.moveSync(new File(d, name), { overwrite: true });
  },
  async remove(name) {
    const f = new File(dir(), name);
    if (f.exists) f.delete();
  },
};

const webStore: Store = {
  async read(name) { try { return globalThis.localStorage?.getItem('blockstudio:' + name) ?? null; } catch { return null; } },
  async write(name, text) { globalThis.localStorage?.setItem('blockstudio:' + name, text); },
  async remove(name) { try { globalThis.localStorage?.removeItem('blockstudio:' + name); } catch { /* ignore */ } },
};

const store: Store = Platform.OS === 'web' ? webStore : nativeStore;

function dir(): Directory {
  const d = new Directory(Paths.document, 'projects');
  if (!d.exists) d.create({ intermediates: true, idempotent: true });
  return d;
}

export async function loadIndex(): Promise<ProjectIndex> {
  let ix = emptyIndex();
  const text = await store.read(INDEX);
  if (text) { try { ix = sanitizeIndex(JSON.parse(text)); } catch { ix = emptyIndex(); } }
  return Platform.OS === 'web' ? ix : migrateOldSaves(ix);
}

export const saveIndex = (ix: ProjectIndex) => store.write(INDEX, JSON.stringify(ix));
export const saveProject = (id: string, j: Journal) => store.write(`${id}.json`, serializeJournal(j));
export const deleteProjectFile = (id: string) => store.remove(`${id}.json`);

export async function loadProject(id: string): Promise<Journal | null> {
  const text = await store.read(`${id}.json`);
  return text ? deserializeJournal(text) : null;
}

/** Earlier versions kept one world. Turn it into a project named "My World", once. */
async function migrateOldSaves(ix: ProjectIndex): Promise<ProjectIndex> {
  let journal: Journal | null = null;
  const single = new File(Paths.document, OLD_SINGLE);
  if (single.exists) journal = deserializeJournal(await single.text());
  const legacy = journal ? null : await AsyncStorage.getItem(LEGACY_KEY).catch(() => null);
  if (legacy) journal = deserializeJournal(legacy);
  if (!journal) return ix;
  const id = newProjectId();
  await saveProject(id, journal);
  const now = Date.now();
  const next = addProject(ix, { id, name: 'My World', created: now, modified: now, archived: false, template: 'baseplate', partCount: parts(current(journal)).length });
  await saveIndex(next);
  if (single.exists) single.delete();
  if (legacy) await AsyncStorage.removeItem(LEGACY_KEY).catch(() => {});
  return next;
}

/** Write a text file (e.g. an exported world) and return its URI. */
export async function writeExport(name: string, text: string): Promise<string> {
  if (Platform.OS === 'web') { await webStore.write(name, text); return `localStorage:${name}`; }
  const f = new File(Paths.document, name);
  await f.write(text);
  return f.uri;
}
