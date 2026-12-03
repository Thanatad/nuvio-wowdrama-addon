# WOW-Drama Addon for Nuvio / Stremio

**[English](README.md)** | [ไทย](README.th.md)

A Stremio-compatible addon that brings series catalogs from
[`wow-drama.com`](https://wow-drama.com) into **Nuvio** or **Stremio**.
It scrapes the public site, resolves the player embed to HLS, and proxies
playlists and segments with the headers required by the upstream CDN.

> ⚠️ **Disclaimer** — All series and video content belong to their respective
> copyright owners. This project is a technical example. It does not host or
> store any video, does not bypass DRM, and is not affiliated with
> `wow-drama.com`. You are responsible for how you use it and for complying
> with the applicable laws and terms of service.

## Features

- **Catalogs** — latest, Chinese, Korean, Japanese, and Thai dramas
- **Search** — search directly from the Nuvio/Stremio catalog
- **Metadata** — title, poster, description, year, genres, and episodes
- **Merged versions** — Thai-dubbed and Thai-subtitled episode groups are
  combined into one season, with dubbed streams shown first
- **Player fallback** — the main player is used first; the HD source is tried
  automatically only when the main player fails
- **HLS-aware proxy** — rewrites variant, segment, key, init-map, and media
  URIs (not just plain playlist lines)
- **Segment normalization** — removes the PNG header from MPEG-TS segments,
  while passing through fMP4, keys, and other binary files unchanged
- **Range support** — forwards `Range` requests and mirrors `206` responses
- **Fast catalogs** — stale-while-revalidate cache with a background warmer,
  so slow upstream pages never leave a catalog empty
- **Bounded cache** — in-memory LRU cache with TTL and a configurable limit
- **Docker ready**

## How it works

```text
Nuvio / Stremio
  │  GET /manifest.json
  │  GET /catalog/series/wd-latest.json
  │  GET /meta/series/wd:<base64-slug>.json
  │  GET /stream/series/wd:<base64-slug>:<epId[,epId...]>.json
  ▼
Addon (Node.js + Express)
  ├─ scrape category / search pages        → catalog items
  ├─ scrape series page                    → metadata, episodes, nonce
  ├─ POST /wp-admin/admin-ajax.php         → player embed URL
  ├─ GET  /api/v2/stream/<id>              → player config
  ├─ POST /api/tokenplay                   → playback token
  ├─ GET  /proxy.m3u8?u=...&r=...          → HLS playlist + Referer
  └─ GET  /segment?u=...&r=...             → media segment (optional)
```

The upstream site returns two embed providers:

- `getplay-cdn.com` — a media playlist (`index.m3u8`)
- `ok-hd.com` — a master playlist (`playerlist.m3u8`)

Playlists require a `Referer` header from the embed page. MPEG-TS segments
are served with a PNG header prepended, which most HLS players can skip over.
If a player cannot, enable `PROXY_SEGMENTS=1`.

## Requirements

- Node.js **18 or newer**
- npm
- Network access to `wow-drama.com` and its player/CDN hosts
- A Nuvio or Stremio client

## Quick start

```bash
git clone https://github.com/Thanatad/nuvio-wowdrama-addon.git
cd nuvio-wowdrama-addon
npm install
cp .env.example .env   # optional — .env is loaded automatically
npm start
```

The addon starts on `http://localhost:3000`.

Open these URLs to verify it is running:

- Manifest: <http://localhost:3000/manifest.json>
- Catalog: <http://localhost:3000/catalog/series/wd-latest.json>
- Health: <http://localhost:3000/health>

## Install in Nuvio / Stremio

1. Run the addon somewhere the client can reach:
   - Same LAN: `http://<LAN-IP>:3000/manifest.json`
   - Public server: `https://addon.example.com/manifest.json`
2. Open **Nuvio → Addons → Add addon** (or **Stremio → Addons**).
3. Paste the `manifest.json` URL.
4. Open Discover/Catalog. The addon adds five catalogs:
   มาใหม่, ซีรี่ย์จีน, ซีรี่ย์เกาหลี, ซีรี่ย์ญี่ปุ่น, and ละครไทย.

> If you update the addon, remove and re-add it in the client to clear cached
> metadata and stream URLs.

## Configuration

Copy `.env.example` to `.env`; the file is loaded automatically by `dotenv`.

| Variable | Default | Description |
|---|---|---|
| `PORT` | `3000` | HTTP port |
| `PUBLIC_URL` | Derived from the request | Public base URL, e.g. `https://addon.example.com`. Set this when behind a reverse proxy. |
| `PROXY_SEGMENTS` | Off | Set to `1` to proxy every media segment. Uses more bandwidth but helps players that cannot skip the PNG header. |
| `CACHE_MAX` | `500` | Maximum number of in-memory cache entries. Expired and least-recently-used entries are evicted. |
| `UPSTREAM_TIMEOUT_MS` | `45000` | Timeout per upstream request. The site can take 20-30s to generate a page. |
| `CACHE_TTL_MS` | `600000` | How long catalog/meta data stays fresh (10 minutes). |
| `CACHE_STALE_MS` | `604800000` | How long stale data may be served while refreshing (7 days). |
| `WARM_INTERVAL_MS` | `300000` | How often catalogs are prewarmed/refreshed in the background. `0` disables it. |
| `UA` | Chrome user agent | User-Agent sent to the upstream site |

## Docker

```bash
docker build -t wowdrama-addon .
docker run -d --name wowdrama \
  -p 3000:3000 \
  -e PUBLIC_URL=https://addon.example.com \
  wowdrama-addon
```

### Reverse proxy (Caddy)

```caddyfile
addon.example.com {
  reverse_proxy 127.0.0.1:3000
}
```

Set `PUBLIC_URL` to the real public URL. Playlist and segment proxy URLs are
built from this value.

## Run as a systemd service (Linux)

A sample unit is included at
[`deploy/wow-drama.service`](deploy/wow-drama.service). Edit `User` and
`WorkingDirectory` for your machine, then:

```bash
sudo cp deploy/wow-drama.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now wow-drama
sudo journalctl -u wow-drama -f
```

The unit allows 512 MB of memory, which is enough for the in-memory catalog
cache. If the process is killed for running out of memory, the cache is lost
and the first requests after the restart are slow again.

## API endpoints

| Endpoint | Purpose |
|---|---|
| `GET /manifest.json` | Stremio addon manifest |
| `GET /catalog/series/:id.json` | Catalog without pagination |
| `GET /catalog/series/:id/skip=:n.json` | Catalog page |
| `GET /catalog/series/:id/search=:q.json` | Search |
| `GET /meta/series/:id.json` | Series metadata and episode list |
| `GET /stream/series/:id.json` | Playable streams for an episode |
| `GET /proxy.m3u8?u=...&r=...` | HLS playlist proxy |
| `GET /segment?u=...&r=...` | Media segment proxy |
| `GET /health` | Health check |

IDs are encoded as base64url:

- Series: `wd:<base64url(slug)>`
- Episode: `wd:<base64url(slug)>:<epId>`
- Merged episode: `wd:<base64url(slug)>:<epId1>,<epId2>`

The merged form lets one episode expose both dubbed and subtitled versions
without creating a second season.

## Project structure

```text
nuvio-wowdrama-addon/
├─ server.js              # Express routes, cache, playlist/segment proxy
├─ lib/
│  ├─ manifest.js         # manifest.json + PAGE_SIZE
│  ├─ wow.js              # scraper: catalog / series / player URL
│  ├─ resolver.js         # getplay / ok-hd embed → m3u8
│  ├─ http.js             # fetch helpers + browser-like headers
│  ├─ hls.js              # playlist and URI-attribute rewriting
│  ├─ segment.js          # TS/PNG/fMP4/key normalization
│  └─ ids.js              # slug ↔ addon ID (base64url)
├─ test/
│  ├─ smoke.mjs           # end-to-end smoke test
│  └─ cache.test.mjs      # cache unit tests
├─ deploy/
│  └─ wow-drama.service   # sample systemd unit
├─ Dockerfile
├─ .env.example
└─ package.json
```

## Testing

Start the server first, then run:

```bash
node test/smoke.mjs
```

To test a different host:

```bash
BASE=http://192.168.1.10:3000 node test/smoke.mjs
```

The smoke test talks to the live upstream site, so it needs network access and
may fail if `wow-drama.com` changes its HTML or player API.

## Why is the first load slow?

`wow-drama.com` is served through Cloudflare with `cache-control: no-cache`
and `cf-cache-status: DYNAMIC`, so every HTML request goes to the origin and
can take anywhere from 0.5s to 25s. When Nuvio loads five catalogs at once,
some of those requests used to time out and the categories looked incomplete.

The addon now handles this on its side:

- catalogs are prewarmed on startup and refreshed every 5 minutes
- a stale-while-revalidate cache answers instantly with the last good data
  while a fresh copy is fetched in the background
- upstream requests use a 45s timeout and retry once on network errors

The very first request after a cold start can still be slow; after the
background warm-up finishes, catalog and metadata requests are instant.
This is a workaround for the upstream site, not something the addon can fix
on the origin.

## Notes and limitations

- **Playlists need a Referer**, so the addon must proxy them.
- **Playback tokens expire** (roughly one hour). If playback stops after
  leaving it paused for a long time, reopen the episode.
- **Segments are TS files with a PNG header.** HLS.js and ExoPlayer/Media3
  usually skip it. If your player cannot, use `PROXY_SEGMENTS=1`.
- **Upstream HTML can change.** Selectors live in `lib/wow.js`; player API
  handling lives in `lib/resolver.js`.
- This addon does not host video and does not bypass DRM. It only scrapes and
  reformats publicly available links.

## Adding a catalog

Add an entry to `CATALOGS` in `lib/wow.js` and a matching `catalog(...)` call
in `lib/manifest.js`. The catalog `id` must start with `wd-`, and `path` must
be the category path on the upstream site.

## License

No license has been declared for this project. The code is shared for
educational and personal use. Series and video content remain the property of
their respective owners.
