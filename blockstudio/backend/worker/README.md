# BlockStudio publish Worker

This small Cloudflare Worker holds the Roblox Open Cloud API key. The app never sees the key: it
sends worlds here with a separate `PUBLISH_TOKEN`.

## Setup
1. Creator Dashboard → Credentials → API Keys: create a key owned by **your user** (group keys
   can't be given publish permission). Restrict it to your experience.
   - Data stores (Open Cloud v2): read, create, update entries for the universe.
   - Only for `/place`: `universe:publish` (and `universe-places:write`).
2. Set `UNIVERSE_ID` and `PLACE_ID` in `wrangler.toml`.
3. `npx wrangler secret put ROBLOX_API_KEY` and `npx wrangler secret put PUBLISH_TOKEN`
   (any long random string, e.g. `openssl rand -hex 32`).
4. `npx wrangler deploy`. In the app, open Test → Publish and enter the Worker URL and token.

## Notes
- Keys expire after 60 days without use (Roblox docs).
- Worlds are written as chunks (`<worldId>/<version>/<n>`), then the manifest (`<worldId>`) last,
  so a running server never reads a half-published world.
- Writes are sequential, with `WRITE_GAP_MS` between them. Open Cloud asks clients to rate-limit
  themselves. Experience limits are shared with game servers.
- `/place` publishes the template place file: `curl -X POST --data-binary @place.rbxl -H "Authorization: Bearer $TOKEN" https://<worker>/place`.
- Untested against live Roblox (no key or universe in CI). Unit tests mock `fetch`.
- Scope names in the dashboard aren't quoted verbatim from Roblox docs. Pick the data store
  entry create/read/update operations offered for your universe.
