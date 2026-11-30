import { describe, expect, it, vi } from 'vitest';
import { handle, putEntry, safeEqual, type Env } from '../backend/worker/src/index';
import { exportWorld } from '../src/exporter';
import { starterWorld } from '../src/model';

const env: Env = { ROBLOX_API_KEY: 'test-key', PUBLISH_TOKEN: 'tok', UNIVERSE_ID: '123', DATASTORE_NAME: 'BlockStudioWorlds', WRITE_GAP_MS: '0' };

function fakeFetch(statusFor: (url: string, method: string) => number) {
  const calls: { url: string; method: string; headers: Record<string, string>; body: string }[] = [];
  const f = vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, method: init.method ?? 'GET', headers: init.headers as Record<string, string>, body: String(init.body) });
    const s = statusFor(url, init.method ?? 'GET');
    return new Response(s === 200 ? '{}' : 'err', { status: s });
  });
  return { f: f as unknown as typeof fetch, calls };
}

describe('worker', () => {
  it('rejects requests without the publish token', async () => {
    const res = await handle(new Request('https://w/publish', { method: 'POST', body: '{}' }), env);
    expect(res.status).toBe(401);
  });

  it('writes chunks then the manifest with the documented endpoint and headers', async () => {
    const { f, calls } = fakeFetch(() => 200);
    const world = exportWorld(starterWorld(), 'T');
    const res = await handle(new Request('https://w/publish', {
      method: 'POST', headers: { authorization: 'Bearer tok' }, body: JSON.stringify({ worldId: 'test', world }),
    }), env, f);
    expect(res.status).toBe(200);
    expect(calls).toHaveLength(2);
    expect(calls[0].url).toMatch(/^https:\/\/apis\.roblox\.com\/cloud\/v2\/universes\/123\/data-stores\/BlockStudioWorlds\/entries\/test%2F[a-z0-9]+%2F0$/);
    expect(calls[0].method).toBe('PATCH');
    expect(calls[0].headers['x-api-key']).toBe('test-key');
    expect(JSON.parse(calls[0].body).value.i.length).toBe(world.instances.length);
    expect(calls[1].url).toMatch(/entries\/test$/);
    expect(JSON.parse(calls[1].body).value.format).toBe('blockstudio.manifest');
  });

  it('falls back to POST ?id= when the entry does not exist yet', async () => {
    const { f, calls } = fakeFetch((_u, m) => (m === 'PATCH' ? 404 : 200));
    await putEntry(env, 'k', { a: 1 }, f);
    expect(calls.map((c) => c.method)).toEqual(['PATCH', 'POST']);
    expect(calls[1].url).toMatch(/entries\?id=k$/);
  });

  it('surfaces Open Cloud errors', async () => {
    const { f } = fakeFetch(() => 403);
    await expect(putEntry(env, 'k', {}, f)).rejects.toThrow(/403/);
  });

  it('compares tokens safely', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('', '')).toBe(false);
  });
});
