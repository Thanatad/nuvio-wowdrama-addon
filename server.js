import "dotenv/config";
import express from "express";
import { manifest } from "./lib/manifest.js";
import { CATALOGS, catalog, seriesPage, getPlayerUrl } from "./lib/wow.js";
import { resolveEmbed } from "./lib/resolver.js";
import { request } from "./lib/http.js";
import { idToSlug, splitVideoId } from "./lib/ids.js";
import { rewritePlaylist } from "./lib/hls.js";
import { normalizeSegment } from "./lib/segment.js";
import { createCache } from "./lib/cache.js";

const app = express();
app.set("trust proxy", true);
app.disable("x-powered-by");

app.use((req, res, next) => {
  res.set("Access-Control-Allow-Origin", "*");
  res.set("Access-Control-Allow-Headers", "*");
  res.set("Access-Control-Allow-Methods", "GET,OPTIONS");
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

const PORT = Number(process.env.PORT || 3000) || 3000;
const PUBLIC_URL = (process.env.PUBLIC_URL || "").replace(/\/+$/, "");
const PROXY_SEGMENTS = process.env.PROXY_SEGMENTS === "1";

function envMs(name, fallback) {
  const parsed = Number(process.env[name]);
  return Number.isFinite(parsed) && parsed >= 0
    ? Math.floor(parsed)
    : fallback;
}

function envInt(name, fallback) {
  return envMs(name, fallback);
}

const parsedCacheMax = Number(process.env.CACHE_MAX || 500);
const CACHE_MAX =
  Number.isFinite(parsedCacheMax) && parsedCacheMax > 0
    ? Math.floor(parsedCacheMax)
    : 500;

// wow-drama.com is not cached by Cloudflare (`cf-cache-status: DYNAMIC`) and
// regularly takes 5-25 seconds per page. Catalog and series entries stay
// fresh for a while, and stale entries are served instantly while a
// background refresh runs, so Nuvio never waits on a slow origin.
const CACHE_TTL_MS = envMs("CACHE_TTL_MS", 10 * 60 * 1000);
const CACHE_STALE_MS = envMs("CACHE_STALE_MS", 7 * 24 * 60 * 60 * 1000);
const WARM_INTERVAL_MS = envMs("WARM_INTERVAL_MS", 5 * 60 * 1000);
const STREAM_TTL_MS = 60 * 1000;
const STREAM_STALE_MS = 5 * 60 * 1000;

const RATE_LIMIT_WINDOW_MS = envMs("RATE_LIMIT_WINDOW_MS", 60_000);
const RATE_LIMIT_MAX = envInt("RATE_LIMIT_MAX", 120);
const PROXY_RATE_LIMIT_MAX = envInt("PROXY_RATE_LIMIT_MAX", 600);
const MAX_SEARCH_LENGTH = 100;
const MAX_ID_LENGTH = 500;
const MAX_SLUG_LENGTH = 200;
const MAX_EP_IDS = 10;

const cache = createCache({ max: CACHE_MAX });

// Small in-memory fixed-window limiter. Keeps the addon from being used as a
// free proxy without pulling in another dependency.
function createRateLimiter({ windowMs, max }) {
  if (!(windowMs > 0) || !(max > 0)) return (req, res, next) => next();

  const buckets = new Map();
  let lastPrune = Date.now();

  return (req, res, next) => {
    const now = Date.now();

    if (now - lastPrune >= windowMs) {
      for (const [key, bucket] of buckets) {
        if (bucket.resetAt <= now) buckets.delete(key);
      }
      // Bound memory even if many addresses hit the addon.
      const overflow = buckets.size - 10_000;
      if (overflow > 0) {
        let removed = 0;
        for (const key of buckets.keys()) {
          if (removed >= overflow) break;
          buckets.delete(key);
          removed += 1;
        }
      }
      lastPrune = now;
    }

    const key = req.ip || req.socket?.remoteAddress || "unknown";
    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + windowMs };
      buckets.set(key, bucket);
    }
    bucket.count += 1;

    res.set("RateLimit-Limit", String(max));
    res.set("RateLimit-Remaining", String(Math.max(0, max - bucket.count)));
    res.set("RateLimit-Reset", String(Math.ceil(bucket.resetAt / 1000)));

    if (bucket.count > max) {
      const retryAfter = Math.max(
        1,
        Math.ceil((bucket.resetAt - now) / 1000),
      );
      res.set("Retry-After", String(retryAfter));
      return res.status(429).json({ error: "too many requests" });
    }

    next();
  };
}

const globalLimiter = createRateLimiter({
  windowMs: RATE_LIMIT_WINDOW_MS,
  max: RATE_LIMIT_MAX,
});
const proxyLimiter = createRateLimiter({
  windowMs: RATE_LIMIT_WINDOW_MS,
  max: PROXY_RATE_LIMIT_MAX,
});

app.use((req, res, next) => {
  const isProxyRoute = req.path === "/segment" || req.path === "/proxy.m3u8";
  const limiter = isProxyRoute ? proxyLimiter : globalLimiter;
  return limiter(req, res, next);
});

const catalogKey = (catalogId, skip, search) =>
  `catalog:${catalogId}:${skip}:${search}`;

function getCatalog(catalogId, skip, search) {
  return cache.get(catalogKey(catalogId, skip, search), {
    ttl: CACHE_TTL_MS,
    staleTtl: CACHE_STALE_MS,
    loader: () => catalog({ catalogId, skip, search }),
  });
}

const b64e = (value) => Buffer.from(String(value), "utf8").toString("base64url");
const b64d = (value) =>
  Buffer.from(String(value || ""), "base64url").toString("utf8");
const baseUrl = (req) => PUBLIC_URL || `${req.protocol}://${req.get("host")}`;

const ALLOWED_HOSTS = [
  "getplay-cdn.com",
  "ok-hd.com",
  "ok-720.com",
  "tiktokcdn.com",
];

function isAllowed(raw) {
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" && url.protocol !== "http:") return false;
    return ALLOWED_HOSTS.some(
      (domain) =>
        url.hostname === domain || url.hostname.endsWith(`.${domain}`),
    );
  } catch {
    return false;
  }
}

function parseExtra(extra) {
  // Null prototype avoids prototype pollution from user-supplied keys.
  const out = Object.create(null);
  if (!extra) return out;
  // URLSearchParams decodes `+` as a space and malformed escapes safely.
  for (const [key, value] of new URLSearchParams(String(extra))) {
    out[key] = value;
  }
  return out;
}

const ALLOWED_SKIPS = new Set(
  (manifest.catalogs[0]?.extra?.find((entry) => entry.name === "skip")
    ?.options || [])
    .map((value) => Number(value))
    .filter((value) => Number.isFinite(value)),
);

function isValidCatalogId(catalogId) {
  return Object.hasOwn(CATALOGS, catalogId);
}

function isSafeSlug(slug) {
  return (
    typeof slug === "string" &&
    slug.length > 0 &&
    slug.length <= MAX_SLUG_LENGTH &&
    !/[\s/\\?#]/.test(slug) &&
    !slug.includes("..")
  );
}

function isValidSearch(search) {
  return (
    search.length <= MAX_SEARCH_LENGTH &&
    !/[\u0000-\u001f\u007f]/.test(search)
  );
}

function getSeries(slug) {
  return cache.get(`page:${slug}`, {
    ttl: CACHE_TTL_MS,
    staleTtl: CACHE_STALE_MS,
    loader: () => seriesPage(slug),
  });
}

async function getPlayerUrlWithRetry(slug, epId, serverIdx) {
  let page = await getSeries(slug);
  try {
    return await getPlayerUrl({
      slug,
      epId,
      serverIdx,
      nonce: page.nonce,
    });
  } catch (firstError) {
    // Nonces are printed per page load. If the cached page is stale,
    // fetch a fresh one and try once more.
    cache.delete(`page:${slug}`);
    page = await getSeries(slug);
    return getPlayerUrl({ slug, epId, serverIdx, nonce: page.nonce });
  }
}

app.get("/manifest.json", (req, res) => {
  res.set("Cache-Control", "public, max-age=300");
  res.json(manifest);
});

async function catalogHandler(req, res) {
  try {
    if (req.params.type !== "series") return res.json({ metas: [] });

    const catalogId = req.params.id;
    if (!isValidCatalogId(catalogId)) return res.json({ metas: [] });

    const extra = parseExtra(req.params.extra);
    const parsedSkip = parseInt(extra.skip ?? req.query.skip ?? "0", 10);
    const skip = Number.isFinite(parsedSkip) ? parsedSkip : 0;
    if (!ALLOWED_SKIPS.has(skip)) return res.json({ metas: [] });

    const search = String(extra.search ?? req.query.search ?? "").trim();
    if (!isValidSearch(search)) return res.json({ metas: [] });

    const metas = await getCatalog(catalogId, skip, search);

    res.set("Cache-Control", "public, max-age=60");
    res.json({ metas });
  } catch (error) {
    console.error("catalog error:", error.message);
    res.json({ metas: [] });
  }
}

app.get("/catalog/:type/:id.json", catalogHandler);
app.get("/catalog/:type/:id/:extra.json", catalogHandler);

async function metaHandler(req, res) {
  try {
    const id = req.params.id;
    if (!id || id.length > MAX_ID_LENGTH) {
      return res.status(404).json({ meta: null });
    }

    const slug = idToSlug(id);
    if (!slug || !isSafeSlug(slug)) {
      return res.status(404).json({ meta: null });
    }

    const page = await getSeries(slug);
    res.set("Cache-Control", "public, max-age=300");
    res.json({ meta: page.meta });
  } catch (error) {
    console.error("meta error:", error.message);
    res.status(404).json({ meta: null });
  }
}

app.get("/meta/:type/:id.json", metaHandler);

// Prefer Thai-dubbed audio at the top of the stream list, then subtitled,
// then anything else.
function versionRank(label) {
  const text = String(label || "");
  if (/พากย์|dub/i.test(text)) return 0;
  if (/ซับ|sub/i.test(text)) return 1;
  return 2;
}

async function streamHandler(req, res) {
  try {
    const id = req.params.id;
    if (!id || id.length > MAX_ID_LENGTH) return res.json({ streams: [] });

    const parsed = splitVideoId(id);
    if (!parsed || !isSafeSlug(parsed.slug)) {
      return res.json({ streams: [] });
    }

    const { slug, epId } = parsed;
    const epIds = [...new Set(String(epId).split(",").filter(Boolean))];
    if (
      !epIds.length ||
      epIds.length > MAX_EP_IDS ||
      !epIds.every((oneEpId) => /^[A-Za-z0-9_-]{1,100}$/.test(oneEpId))
    ) {
      return res.json({ streams: [] });
    }

    // A merged video id contains one ep id per audio/subtitle version.
    // Show the version name in the stream title only when there is more
    // than one version to choose from.
    const showVersion = epIds.length > 1;
    const self = baseUrl(req);

    const streams = await cache.get(
      `stream:${id}:${self}`,
      {
        ttl: STREAM_TTL_MS,
        staleTtl: STREAM_STALE_MS,
        // Playback tokens expire, so never serve an expired stream URL.
        serveStaleOnError: false,
        loader: async () => {
          const page = await getSeries(slug);
          if (!page.nonce) throw new Error("player nonce not found");

          // Keep the dubbed version first when a series has both versions.
          const orderedEpIds = [...epIds].sort(
            (a, b) =>
              versionRank(page.epLabels?.[a]) -
              versionRank(page.epLabels?.[b]),
          );

          // Only the main player is shown. The HD endpoint is still tried as
          // a fallback when the main one fails, so episodes that exist only
          // there can still play.
          const settled = await Promise.allSettled(
            orderedEpIds.map(async (oneEpId) => {
              let lastError;
              for (const serverIdx of [0, 1]) {
                try {
                  const embed = await getPlayerUrlWithRetry(
                    slug,
                    oneEpId,
                    serverIdx,
                  );
                  const resolved = await resolveEmbed(embed);
                  return { oneEpId, serverIdx, resolved };
                } catch (error) {
                  lastError = error;
                  console.error(
                    `stream ${slug} ep ${oneEpId} server ${serverIdx}:`,
                    error.message,
                  );
                }
              }
              throw lastError || new Error("player not available");
            }),
          );

          const result = [];
          settled.forEach((outcome) => {
            if (outcome.status === "rejected") return;

            const { oneEpId, serverIdx, resolved } = outcome.value;
            const proxyUrl = `${self}/proxy.m3u8?u=${b64e(
              resolved.playlistUrl,
            )}&r=${b64e(resolved.referer)}`;

            const quality = String(resolved.quality || "")
              .split(",")[0]
              .trim();

            const titleParts = [];
            if (showVersion) {
              titleParts.push(page.epLabels?.[oneEpId] || "เวอร์ชันอื่น");
            }
            titleParts.push(serverIdx === 0 ? "ตัวเล่นหลัก" : "HD");
            if (quality) titleParts.push(`${quality}p`);

            result.push({
              name: "WOW-Drama",
              title: titleParts.join(" • "),
              url: proxyUrl,
              behaviorHints: { notWebReady: false },
            });
          });

          return result;
        },
      },
    );

    res.set("Cache-Control", "public, max-age=30");
    res.json({ streams });
  } catch (error) {
    console.error("stream error:", error.message);
    res.json({ streams: [] });
  }
}

app.get("/stream/:type/:id.json", streamHandler);

app.get("/proxy.m3u8", async (req, res) => {
  try {
    const upstreamUrl = b64d(req.query.u);
    const referer = b64d(req.query.r);

    if (!isAllowed(upstreamUrl) || !isAllowed(referer)) {
      return res.status(400).send("bad url");
    }

    const upstream = await request(upstreamUrl, {
      headers: {
        Accept: "*/*",
        Referer: referer,
        Origin: new URL(referer).origin,
        "Sec-Fetch-Dest": "empty",
        "Sec-Fetch-Mode": "cors",
        "Sec-Fetch-Site": "same-origin",
      },
      // Never follow a redirect to a host outside the allowlist.
      redirect: "manual",
      validateRedirect: isAllowed,
    });

    if (!upstream.ok) {
      return res.status(upstream.status).send(`upstream ${upstream.status}`);
    }

    const text = await upstream.text();
    const self = baseUrl(req);

    const rewritten = rewritePlaylist(text, {
      upstreamUrl,
      self,
      referer,
      encode: b64e,
      proxySegments: PROXY_SEGMENTS,
    });

    res.set({
      "Content-Type": "application/vnd.apple.mpegurl; charset=utf-8",
      "Cache-Control": "no-store",
    });
    res.send(rewritten);
  } catch (error) {
    console.error("playlist proxy error:", error.message);
    res.status(502).send("playlist proxy error");
  }
});

app.get("/segment", async (req, res) => {
  try {
    const upstreamUrl = b64d(req.query.u);
    const referer = b64d(req.query.r);

    if (!isAllowed(upstreamUrl) || !isAllowed(referer)) {
      return res.status(400).send("bad url");
    }

    const headers = {
      Accept: "*/*",
      Referer: referer,
      Origin: new URL(referer).origin,
    };
    if (req.headers.range) headers.Range = req.headers.range;

    const upstream = await request(upstreamUrl, {
      headers,
      // Never follow a redirect to a host outside the allowlist.
      redirect: "manual",
      validateRedirect: isAllowed,
    });

    if (!upstream.ok && upstream.status !== 206) {
      return res.status(upstream.status).send(`upstream ${upstream.status}`);
    }

    const buffer = Buffer.from(await upstream.arrayBuffer());
    const upstreamType = upstream.headers.get("content-type") || "";
    const partial = upstream.status === 206;

    const normalized = partial
      ? { body: buffer, type: upstreamType || "application/octet-stream" }
      : normalizeSegment(buffer, upstreamType);

    res.status(partial ? 206 : 200);
    res.set({
      "Content-Type": normalized.type,
      "Cache-Control": "public, max-age=3600",
    });

    if (partial) {
      for (const name of ["content-range", "accept-ranges"]) {
        const value = upstream.headers.get(name);
        if (value) res.set(name, value);
      }
    }

    res.send(normalized.body);
  } catch (error) {
    console.error("segment proxy error:", error.message);
    res.status(502).send("segment proxy error");
  }
});

app.get("/health", (req, res) =>
  res.json({
    ok: true,
    uptime: Math.round(process.uptime()),
    cache: cache.size(),
  }),
);

app.get("/", (req, res) => {
  const self = baseUrl(req);
  res.type("html").send(`<!doctype html>
<html lang="th"><head><meta charset="utf-8"><title>WOW-Drama Addon</title>
<style>body{font-family:system-ui,sans-serif;max-width:720px;margin:40px auto;padding:0 16px;line-height:1.6}code{background:#eee;padding:2px 6px;border-radius:4px}</style>
</head><body>
<h1>WOW-Drama Addon</h1>
<p>ติดตั้งใน Nuvio / Stremio ด้วย URL:</p>
<p><code>${self}/manifest.json</code></p>
<p>Health: <a href="/health">/health</a></p>
</body></html>`);
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let warming = false;

// Fetch the first page of every catalog so the first Nuvio request is
// instant. After that the same loop refreshes entries shortly before they
// expire instead of on every timer tick, with a little jitter so the
// requests do not all hit the origin at the same moment.
async function warmCatalogs() {
  if (warming) return;
  warming = true;
  try {
    const queue = Object.keys(CATALOGS);
    const refreshBeforeMs = Math.floor(WARM_INTERVAL_MS / 2);
    const jitterMs = Math.min(1_000, Math.floor(WARM_INTERVAL_MS / 10));
    const worker = async () => {
      while (queue.length) {
        const catalogId = queue.shift();
        const key = catalogKey(catalogId, 0, "");
        try {
          if (cache.has(key)) {
            if (jitterMs > 0) await sleep(Math.random() * jitterMs);
            const result = await cache.revalidate(key, { refreshBeforeMs });
            if (result && !result.ok) {
              console.error(`warm ${catalogId}:`, result.error?.message);
            }
          } else {
            await getCatalog(catalogId, 0, "");
          }
        } catch (error) {
          console.error(`warm ${catalogId}:`, error.message);
        }
      }
    };
    await Promise.all([worker(), worker()]);
    console.log(`catalog cache ready (${cache.size()} entries)`);
  } finally {
    warming = false;
  }
}

// Log stray promise rejections instead of letting Node kill the process
// silently. Unexpected synchronous exceptions are still fatal, but at least
// they are recorded with a stack before exit.
process.on("unhandledRejection", (reason) => {
  console.error("unhandled rejection:", reason);
});

process.on("uncaughtException", (error) => {
  console.error("uncaught exception:", error);
  process.exit(1);
});

app.listen(PORT, () => {
  console.log(
    `WOW-Drama addon listening on http://localhost:${PORT}/manifest.json`,
  );

  warmCatalogs().catch((error) =>
    console.error("catalog warmup error:", error.message),
  );

  if (WARM_INTERVAL_MS > 0) {
    setInterval(warmCatalogs, WARM_INTERVAL_MS).unref();
  }
});
