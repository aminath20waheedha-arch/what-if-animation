/**
 * Breadcrumbs for crashes the JavaScript crash screen can't catch (native crashes close the app
 * instantly). Each step is appended synchronously to documents/breadcrumbs.txt. On the next
 * launch, if the last step isn't a "safe" one, the start page shows where the previous session
 * stopped. Also holds the persisted "safe mode" (no 3D view) setting.
 */
import { File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';

const CRUMBS = 'breadcrumbs.txt';
const SETTINGS = 'settings.json';
const SAFE_STEPS = new Set(['home', 'frames-ok', 'clean']);
const isWeb = Platform.OS === 'web';

function file(name: string): File | null {
  if (isWeb) return null;
  try { return new File(Paths.document, name); } catch { return null; }
}

function readText(name: string): string {
  const f = file(name);
  try { return f && f.exists ? f.textSync() : ''; } catch { return ''; }
}

function writeText(name: string, text: string) {
  const f = file(name);
  if (!f) return;
  try {
    if (!f.exists) f.create();
    f.writeSync(text);
  } catch { /* never let diagnostics break the app */ }
}

let session: string[] = [];

/** Record a step. Keeps the last 40 lines; written synchronously so it survives a native crash. */
export function crumb(step: string) {
  const line = `${new Date().toISOString().slice(11, 23)} ${step}`;
  session = [...session, line].slice(-40);
  writeText(CRUMBS, session.join('\n') + '\n');
}

/**
 * Call once at startup, before the first crumb of this session. Returns the previous session's
 * steps if it ended somewhere unsafe (likely a crash), else null.
 */
export function previousCrash(): string[] | null {
  const lines = readText(CRUMBS).trim().split('\n').filter(Boolean);
  if (!lines.length) return null;
  const last = lines[lines.length - 1].split(' ').slice(1).join(' ');
  return SAFE_STEPS.has(last) ? null : lines;
}

export interface Settings { safeMode: boolean }

export function loadSettings(): Settings {
  try { return { safeMode: false, ...JSON.parse(readText(SETTINGS) || '{}') }; } catch { return { safeMode: false }; }
}

export function saveSettings(s: Settings) { writeText(SETTINGS, JSON.stringify(s)); }
