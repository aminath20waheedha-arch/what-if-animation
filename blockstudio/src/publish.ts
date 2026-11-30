/**
 * App side of publishing. The app talks only to the owner's Worker. The Roblox API key never
 * touches the device. The Worker URL and publish token are stored in the OS keychain/keystore
 * via expo-secure-store.
 */
import * as SecureStore from 'expo-secure-store';
import { WorldFile, validateWorldId } from './exporter';

const K_URL = 'blockstudio.workerUrl';
const K_TOKEN = 'blockstudio.publishToken';
const K_WORLD = 'blockstudio.worldId';

export interface PublishSettings { workerUrl: string; token: string; worldId: string }

export async function loadSettings(): Promise<PublishSettings> {
  const [workerUrl, token, worldId] = await Promise.all([K_URL, K_TOKEN, K_WORLD].map((k) => SecureStore.getItemAsync(k).catch(() => null)));
  return { workerUrl: workerUrl ?? '', token: token ?? '', worldId: worldId ?? 'world1' };
}

export async function saveSettings(s: PublishSettings): Promise<void> {
  await SecureStore.setItemAsync(K_URL, s.workerUrl.trim());
  await SecureStore.setItemAsync(K_TOKEN, s.token.trim());
  await SecureStore.setItemAsync(K_WORLD, s.worldId.trim());
}

export async function publishWorld(s: PublishSettings, world: WorldFile, f: typeof fetch = fetch): Promise<string> {
  const err = validateWorldId(s.worldId);
  if (err) throw new Error(err);
  if (!/^https:\/\//.test(s.workerUrl)) throw new Error('Worker URL must start with https://');
  const res = await f(s.workerUrl.replace(/\/+$/, '') + '/publish', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${s.token}` },
    body: JSON.stringify({ worldId: s.worldId, world }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Publish failed (${res.status}): ${body.error ?? 'unknown error'}`);
  return `Published "${s.worldId}" version ${body.manifest?.publishVersion} (${body.manifest?.chunkCount} chunk(s), ${body.manifest?.instanceCount} instances)`;
}
