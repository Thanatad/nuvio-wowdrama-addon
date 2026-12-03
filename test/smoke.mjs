const BASE = process.env.BASE || "http://localhost:3000";
const b64e = (value) =>
  Buffer.from(String(value), "utf8").toString("base64url");
const b64d = (value) =>
  Buffer.from(String(value || ""), "base64url").toString("utf8");

async function json(path) {
  const res = await fetch(`${BASE}${path}`);
  if (!res.ok) throw new Error(`${path} -> HTTP ${res.status}`);
  return res.json();
}

async function text(url) {
  const res = await fetch(url);
  return {
    status: res.status,
    type: res.headers.get("content-type"),
    body: await res.text(),
  };
}

const manifest = await json("/manifest.json");
console.log(
  "manifest:",
  manifest.name,
  manifest.types,
  manifest.catalogs.length,
  "catalogs",
);

const cat = await json("/catalog/series/wd-latest.json");
console.log("catalog:", cat.metas.length, "items, first =", cat.metas[0]?.name);

const search = await json("/catalog/series/wd-latest/search=phantom.json");
console.log("search:", search.metas.length, "items");

const first = cat.metas[0];
const meta = await json(`/meta/series/${first.id}.json`);
console.log("meta:", meta.meta.name, "|", meta.meta.videos.length, "videos");
console.log("  id matches:", meta.meta.id === first.id);

const video = meta.meta.videos[0];
const streams = await json(`/stream/series/${video.id}.json`);
console.log("streams:", streams.streams.length);
for (const stream of streams.streams) {
  console.log(" -", stream.title);
}

for (const [index, stream] of streams.streams.entries()) {
  const playlist = await text(stream.url);
  const lines = playlist.body.split(/\r?\n/);
  const uris = lines.filter((line) => line && !line.startsWith("#"));
  console.log(
    `playlist ${index}: status=${playlist.status} type=${playlist.type} lines=${lines.length} uris=${uris.length}`,
  );
  console.log("  head:", lines.slice(0, 3).join(" | ").slice(0, 160));

  let media = { lines, uris, status: playlist.status };
  if (uris[0]?.includes(".m3u8")) {
    const variant = await text(uris[0]);
    const vlines = variant.body.split(/\r?\n/);
    const vuris = vlines.filter((line) => line && !line.startsWith("#"));
    console.log(
      `  variant: status=${variant.status} lines=${vlines.length} uris=${vuris.length}`,
    );
    console.log(
      "  variant head:",
      vlines.slice(0, 3).join(" | ").slice(0, 160),
    );
    media = { lines: vlines, uris: vuris, status: variant.status };
  }

  const seg = media.uris[0];
  if (seg) {
    const segRes = await fetch(seg);
    const buf = Buffer.from(await segRes.arrayBuffer());
    console.log(
      `  segment: status=${segRes.status} type=${segRes.headers.get("content-type")} size=${buf.length} magic=${buf.subarray(0, 4).toString("hex")}`,
    );

    const streamUrl = new URL(stream.url);
    let referer = streamUrl.searchParams.get("r")
      ? b64d(streamUrl.searchParams.get("r"))
      : "";

    // When PROXY_SEGMENTS=1 the playlist already points at /segment.
    // Decode it so the test still requests the real upstream segment.
    let upstreamSeg = seg;
    if (seg.startsWith(`${BASE}/segment?`)) {
      const segmentUrl = new URL(seg);
      upstreamSeg = b64d(segmentUrl.searchParams.get("u"));
      const segmentReferer = segmentUrl.searchParams.get("r");
      if (segmentReferer) referer = b64d(segmentReferer);
    }

    if (referer) {
      const proxied = await fetch(
        `${BASE}/segment?u=${b64e(upstreamSeg)}&r=${b64e(referer)}`,
      );
      const pbuf = Buffer.from(await proxied.arrayBuffer());
      console.log(
        `  proxied segment: status=${proxied.status} type=${proxied.headers.get("content-type")} size=${pbuf.length} sync=${pbuf[0]?.toString(16)}/${pbuf[188]?.toString(16)}/${pbuf[376]?.toString(16)}`,
      );
    }
  }
}
