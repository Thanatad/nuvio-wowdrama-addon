import { request } from "./http.js";

const PARENT = "wow-drama.com";

function apiHeaders(embedUrl) {
  const origin = new URL(embedUrl).origin;
  return {
    Accept: "application/json, text/plain, */*",
    Referer: embedUrl,
    Origin: origin,
    "Sec-Fetch-Dest": "empty",
    "Sec-Fetch-Mode": "cors",
    "Sec-Fetch-Site": "same-origin",
  };
}

async function readJson(res, label) {
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`${label}: invalid JSON (HTTP ${res.status})`);
  }
  if (!res.ok || data?.error) {
    throw new Error(`${label}: ${data?.error || `HTTP ${res.status}`}`);
  }
  return data;
}

/**
 * Turn a wow-drama player embed URL into a playable HLS playlist.
 *
 * The site returns either:
 *   - https://getplay-cdn.com/embed/<md5>
 *   - https://ok-hd.com/play/<md5>
 *
 * Both expose the same small API:
 *   GET  /api/v2/stream/<md5>?parent=wow-drama.com
 *   POST /api/tokenplay { md5, parent }
 *
 * getplay serves a media playlist directly (index.m3u8).
 * ok-hd serves a master playlist (playerlist.m3u8) whose variant lives on
 * test1.ok-720.com.
 */
export async function resolveEmbed(embedUrl) {
  const url = new URL(embedUrl);
  const md5 = url.pathname.split("/").filter(Boolean).pop();
  if (!md5) throw new Error("embed URL has no video id");

  const headers = apiHeaders(embedUrl);

  const configRes = await request(
    `${url.origin}/api/v2/stream/${md5}?parent=${encodeURIComponent(PARENT)}`,
    { headers },
  );
  const config = await readJson(configRes, "config");

  const tokenRes = await request(`${url.origin}/api/tokenplay`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ md5, parent: PARENT }),
  });
  const token = await readJson(tokenRes, "token");

  const isOkHd =
    url.hostname === "ok-hd.com" || url.hostname.endsWith(".ok-hd.com");
  const streamBase = isOkHd ? "https://test1.ok-720.com" : url.origin;
  const file = isOkHd ? "playerlist.m3u8" : "index.m3u8";

  const query = new URLSearchParams({
    token: token.token,
    expires: String(token.expires),
    parent: PARENT,
    sid: token.session_id,
  });

  return {
    playlistUrl: `${streamBase}/api/stream/${token.stream_id}/${file}?${query}`,
    referer: embedUrl,
    quality: config.message || "",
    title: config.title || "",
  };
}
