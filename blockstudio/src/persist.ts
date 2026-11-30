/**
 * Journal persistence. The journal is a file in the app's document directory, written atomically
 * (temp file, then move). A file is used instead of AsyncStorage because AsyncStorage entries on
 * Android are size-limited and a journal can grow to megabytes.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { File, Paths } from 'expo-file-system';
import { Journal, deserializeJournal, serializeJournal } from './journal';

const NAME = 'blockstudio-journal.json';
const LEGACY_KEY = 'blockstudio.world.v1'; // v1 saves lived in AsyncStorage

export async function saveJournal(j: Journal): Promise<void> {
  const tmp = new File(Paths.document, NAME + '.tmp');
  const dst = new File(Paths.document, NAME);
  await tmp.write(serializeJournal(j));
  tmp.moveSync(dst, { overwrite: true });
}

export async function loadJournal(): Promise<{ journal: Journal | null; source: 'file' | 'legacy' | 'none' }> {
  const f = new File(Paths.document, NAME);
  if (f.exists) {
    const j = deserializeJournal(await f.text());
    if (j) return { journal: j, source: 'file' };
  }
  const legacy = await AsyncStorage.getItem(LEGACY_KEY).catch(() => null);
  if (legacy) {
    const j = deserializeJournal(legacy);
    if (j) return { journal: j, source: 'legacy' };
  }
  return { journal: null, source: 'none' };
}

/** Write a text file (e.g. an exported world) and return its URI. */
export async function writeExport(name: string, text: string): Promise<string> {
  const f = new File(Paths.document, name);
  await f.write(text);
  return f.uri;
}
