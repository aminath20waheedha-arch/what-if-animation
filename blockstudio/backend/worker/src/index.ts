/**
 * BlockStudio publish Worker (Cloudflare Workers). The ONLY place the Roblox Open Cloud API key
 * lives (as the secret ROBLOX_API_KEY). The app authenticates with a separate PUBLISH_TOKEN.
 *
 * Routes
 *   POST /publish   body { worldId, world: WorldFile }  -> writes chunks, then the manifest
 *   POST /place     body = .rbxl/.rbxlx bytes          -> publishes the template place (Assets API)
 *   GET  /health
 *
 * Endpoints used (create.roblox.com/docs/cloud, read 2026-11-30):
 *   PATCH https://apis.roblox.com/cloud/v2/universes/{u}/data-stores/{ds}/entries/{key}   body {"value": ...}
 *   POST  https://apis.roblox.com/cloud/v2/universes/{u}/data-stores/{ds}/entries?id={key} (when PATCH says 404)
 *   PATCH https://apis.roblox.com/assets/v1/assets/{placeId}  multipart: request + fileContent
 *   GET   https://apis.roblox.com/assets/v1/operations/{id}    (poll until done)
 * Auth header: x-api-key. Open Cloud asks callers to rate-limit themselves, so writes are
 * sequential with a fixed gap.
 */
import { PublishPlan, WorldFile, planPublish } from '../../../src/exporter';

export interface Env {
  ROBLOX_API_KEY: string; // secret
  PUBLISH_TOKEN: string; // secret shared with the app
  UNIVERSE_ID: string;
  PLACE_ID?: string;
  DATASTORE_NAME?: string; // default "BlockStudioWorlds"
  WRITE_GAP_MS?: string; // default 250 ms between Open Cloud writes (~240/min)
}

const API = 'https://apis.roblox.com';
const MAX_BODY = 32 * 1024 * 1024;

type Fetch = typeof fetch;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** Constant-time string compare, so the token can't be guessed byte by byte from timings. */
export function safeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function entriesUrl(env: Env) {
  const ds = encodeURIComponent(env.DATASTORE_NAME || 'BlockStudioWorlds');
  return `${API}/cloud/v2/universes/${encodeURIComponent(env.UNIVERSE_ID)}/data-stores/${ds}/entries`;
}

/** Create-or-update one entry: PATCH, and on 404 fall back to POST ?id=. Retries 429/5xx. */
export async function putEntry(env: Env, key: string, value: unknown, f: Fetch = fetch): Promise<void> {
  const headers = { 'x-api-key': env.ROBLOX_API_KEY, 'content-type': 'application/json' };
  const body = JSON.stringify({ value });
  for (let attempt = 0; attempt < 4; attempt++) {
    let res = await f(`${entriesUrl(env)}/${encodeURIComponent(key)}`, { method: 'PATCH', headers, body });
    if (res.status === 404) res = await f(`${entriesUrl(env)}?id=${encodeURIComponent(key)}`, { method: 'POST', headers, body });
    if (res.ok) return;
    if (res.status === 429 || res.status >= 500) { await sleep(500 * 2 ** attempt); continue; }
    throw new Error(`Open Cloud ${res.status} for ${key}: ${(await res.text()).slice(0, 300)}`);
  }
  throw new Error(`Open Cloud kept throttling ${key}`);
}

export async function writePlan(env: Env, plan: PublishPlan, f: Fetch = fetch): Promise<void> {
  const gap = Number(env.WRITE_GAP_MS ?? 250);
  for (const e of plan.entries) {
    await putEntry(env, e.key, e.value, f);
    if (gap) await sleep(gap);
  }
  await putEntry(env, plan.manifest.worldId, plan.manifest, f); // last: flips readers to the new version
}

export async function publishPlace(env: Env, file: ArrayBuffer, xml: boolean, f: Fetch = fetch): Promise<unknown> {
  if (!env.PLACE_ID) throw new Error('PLACE_ID not configured');
  const form = new FormData();
  form.append('request', JSON.stringify({ assetId: Number(env.PLACE_ID), assetType: 'Place', published: true }));
  form.append('fileContent', new Blob([file], { type: xml ? 'application/xml' : 'application/octet-stream' }), xml ? 'place.rbxlx' : 'place.rbxl');
  const res = await f(`${API}/assets/v1/assets/${encodeURIComponent(env.PLACE_ID)}`, { method: 'PATCH', headers: { 'x-api-key': env.ROBLOX_API_KEY }, body: form });
  if (!res.ok) throw new Error(`Assets API ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const op = (await res.json()) as { path?: string };
  if (!op.path) return op;
  for (let i = 0; i < 20; i++) {
    await sleep(1000);
    const r = await f(`${API}/assets/v1/${op.path}`, { headers: { 'x-api-key': env.ROBLOX_API_KEY } });
    const body = (await r.json()) as { done?: boolean };
    if (body.done) return body;
  }
  return { pending: op.path };
}

const newVersion = () => Date.now().toString(36);

export async function handle(req: Request, env: Env, f: Fetch = fetch): Promise<Response> {
  const url = new URL(req.url);
  if (req.method === 'GET' && url.pathname === '/health') return json(200, { ok: true });
  const auth = req.headers.get('authorization') ?? '';
  if (!safeEqual(auth.replace(/^Bearer\s+/i, ''), env.PUBLISH_TOKEN ?? '')) return json(401, { error: 'unauthorized' });
  if (!env.ROBLOX_API_KEY || !env.UNIVERSE_ID) return json(500, { error: 'worker not configured' });
  const len = Number(req.headers.get('content-length') ?? 0);
  if (len > MAX_BODY) return json(413, { error: 'too large' });

  try {
    if (req.method === 'POST' && url.pathname === '/publish') {
      const body = (await req.json()) as { worldId?: string; world?: WorldFile };
      if (!body.world || body.world.format !== 'blockstudio.world' || !Array.isArray(body.world.instances)) return json(400, { error: 'bad world' });
      const plan = planPublish(body.world, String(body.worldId ?? ''), newVersion());
      await writePlan(env, plan, f);
      return json(200, { ok: true, manifest: plan.manifest });
    }
    if (req.method === 'POST' && url.pathname === '/place') {
      const xml = (req.headers.get('content-type') ?? '').includes('xml');
      return json(200, { ok: true, result: await publishPlace(env, await req.arrayBuffer(), xml, f) });
    }
  } catch (e) {
    return json(502, { error: String((e as Error).message ?? e) });
  }
  return json(404, { error: 'not found' });
}

export default { fetch: (req: Request, env: Env) => handle(req, env) };
