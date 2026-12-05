import * as cheerio from "cheerio";
import { getText, postForm } from "./http.js";
import { slugToId } from "./ids.js";
import { PAGE_SIZE } from "./manifest.js";

export const BASE = "https://wow-drama.com";

export const CATALOGS = {
  "wd-latest": { name: "มาใหม่", path: "/category/the-series-all/" },
  "wd-cn": { name: "ซีรี่ย์จีน", path: "/category/doo-free-24/" },
  "wd-kr": { name: "ซีรี่ย์เกาหลี", path: "/category/series-korea/" },
  "wd-jp": { name: "ซีรี่ย์ญี่ปุ่น", path: "/category/japan-series/" },
  "wd-th": { name: "ละครไทย", path: "/category/the-series-th/" },
};

function slugFromUrl(href) {
  const url = new URL(href, BASE);
  const parts = url.pathname.split("/").filter(Boolean);
  return parts[parts.length - 1] || "";
}

function cleanTitle(title) {
  return String(title || "")
    .replace(/^ดูซีรี่[^\s]*\s*/u, "")
    .replace(/^(>>|»|›)\s*/u, "")
    .replace(/^(ไทย|จีน|เกาหลี|ญี่ปุ่น)\s+/u, "")
    .replace(/\s*(ซับไทย|พากย์ไทย|เต็มเรื่อง|ตอนที่|จบเรื่อง).*$/u, "")
    .trim();
}

function episodeNumber(title) {
  const text = String(title || "");
  const match =
    text.match(/(?:ep(?:isode)?|ตอน(?:ที่)?)\s*[.\-:]?\s*(\d+(?:\.\d+)?)/i) ||
    text.match(/^\s*(\d+(?:\.\d+)?)(?=\s|$|[.\-:])/);
  if (!match) return null;
  const value = Number(match[1]);
  return Number.isFinite(value) ? value : null;
}

function normalizeEpisodeTitle(title) {
  return String(title || "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function fixImage(url) {
  if (!url || url.startsWith("data:")) return "";
  try {
    return encodeURI(url);
  } catch {
    return url;
  }
}

function parseCards(html) {
  const $ = cheerio.load(html);
  const metas = [];
  const seen = new Set();

  $(".-movie").each((_, el) => {
    const link = $(el).find(".info h2.entry-title a").first();
    const href = link.attr("href") || $(el).find("a").first().attr("href");
    if (!href) return;

    const slug = slugFromUrl(href);
    if (!slug || seen.has(slug)) return;
    seen.add(slug);

    const img = $(el).find("img").first();
    const poster = fixImage(
      img.attr("data-wpfc-original-src") || img.attr("src") || "",
    );
    const name = link.text().trim() || img.attr("alt") || slug;
    const year = $(el).find(".year").first().text().trim();

    metas.push({
      id: slugToId(slug),
      type: "series",
      name,
      poster,
      releaseInfo: year,
    });
  });

  return metas;
}

export async function catalog({ catalogId, skip = 0, search = "" }) {
  const page = Math.floor(skip / PAGE_SIZE) + 1;
  let url;

  if (search) {
    url = `${BASE}/page/${page}/?s=${encodeURIComponent(search)}`;
  } else {
    const cat = CATALOGS[catalogId] || CATALOGS["wd-latest"];
    url = `${BASE}${cat.path}${page > 1 ? `page/${page}/` : ""}`;
  }

  const html = await getText(url, {
    headers: { Referer: `${BASE}/`, Accept: "text/html,application/xhtml+xml" },
    // The origin is slow and occasionally drops a connection; retry once
    // before giving up so a catalog page does not come back empty.
    retries: 1,
  });

  // skip may not land on a page boundary; drop the already-seen items so
  // the client does not get duplicates.
  const offset = Math.max(0, skip) % PAGE_SIZE;
  const metas = parseCards(html);
  return offset ? metas.slice(offset) : metas;
}

export async function seriesPage(slug) {
  const url = `${BASE}/${slug}/`;
  const html = await getText(url, {
    headers: { Referer: `${BASE}/`, Accept: "text/html,application/xhtml+xml" },
    retries: 1,
  });

  const $ = cheerio.load(html);
  const og = (property) =>
    $(`meta[property="${property}"]`).attr("content") || "";

  const rawTitle = $("h1.title-name").first().text().trim() || og("og:title");
  const title = cleanTitle(rawTitle);
  const poster = fixImage(og("og:image"));
  const description =
    og("og:description") || $('meta[name="description"]').attr("content") || "";

  const yearMatch = rawTitle.match(/\((\d{4})\)/);
  const year = yearMatch
    ? yearMatch[1]
    : $(".year").first().text().trim();

  const nonce =
    (html.match(/var\s+miruNonce\s*=\s*"([^"]+)"/) || [])[1] || "";
  const parentPostId =
    (html.match(/var\s+parentPostId\s*=\s*"([^"]+)"/) || [])[1] || "";

  let epData = {};
  const epMatch = html.match(/var\s+epData\s*=\s*(\{[\s\S]*?\});/);
  if (epMatch) {
    try {
      epData = JSON.parse(epMatch[1]);
    } catch {
      epData = {};
    }
  }

  let genres = [];
  const ld = $("script.yoast-schema-graph").first().text();
  if (ld) {
    try {
      const graph = JSON.parse(ld);
      const article = (graph["@graph"] || []).find(
        (node) => node["@type"] === "Article",
      );
      if (Array.isArray(article?.articleSection)) {
        genres = article.articleSection;
      }
    } catch {
      // ignore malformed schema
    }
  }
  if (!genres.length) {
    genres = ($("article").attr("class") || "")
      .split(/\s+/)
      .filter((name) => name.startsWith("category-"))
      .map((name) => name.slice("category-".length));
  }
  genres = [...new Set(genres)].filter(
    (genre) => genre && genre !== "ดูซีรี่ย์ออนไลน์",
  );

  // The player page groups episodes by audio/subtitle version.
  // Example: "Phantom Lawyer ซับไทย" -> miru-group-2825
  const groups = [];
  $(".miru-tab-btn").each((_, el) => {
    const target = $(el).attr("data-target");
    if (!target) return;
    const grid = $(`#${target}`);
    if (!grid.length) return;

    const eps = [];
    grid.find(".miru-ep-btn").each((index, button) => {
      const epId = $(button).attr("data-ep-id");
      if (!epId) return;
      const epTitle =
        $(button).find(".miru-ep-title").text().trim() ||
        $(button).attr("title") ||
        `EP ${index + 1}`;
      eps.push({ epId, title: epTitle });
    });

    if (eps.length) {
      groups.push({ label: $(el).text().trim(), eps });
    }
  });

  const metaId = slugToId(slug);
  const epLabels = {};
  for (const group of groups) {
    for (const ep of group.eps) {
      epLabels[ep.epId] = group.label;
    }
  }

  let videos = [];
  if (groups.length) {
    // Each tab is the same episode list in another audio/subtitle version
    // (e.g. "ซับไทย" and "พากย์ไทย"). Pair episodes by episode number, not
    // array position: versions can be reordered, have extra episodes, or
    // differ in length. Merge them into a single season so Nuvio does not
    // show the dubbed version as "Season 2"; the stream list exposes each
    // version instead.
    const keyedGroups = groups.map((group, groupIndex) => ({
      eps: group.eps.map((ep, epIndex) => {
        const number = episodeNumber(ep.title);
        const title = normalizeEpisodeTitle(ep.title);
        // Only pair episodes that share the same episode number or the
        // same normalized title. Unidentifiable episodes get a unique key
        // so they stay as a single version instead of being guessed.
        let key = `u:${groupIndex}:${epIndex}`;
        if (number !== null) key = `n:${number}`;
        else if (title) key = `t:${title}`;
        return { ...ep, key };
      }),
    }));

    const byKey = new Map();
    for (const group of keyedGroups) {
      for (const ep of group.eps) {
        if (!byKey.has(ep.key)) byKey.set(ep.key, []);
        byKey.get(ep.key).push(ep);
      }
    }

    const buckets = [...byKey.entries()]
      .sort(([a], [b]) => {
        if (a.startsWith("n:") && b.startsWith("n:")) {
          return Number(a.slice(2)) - Number(b.slice(2));
        }
        return 0;
      })
      .map(([, eps]) => eps);

    videos = buckets.map((versions, index) => {
      const epIds = [...new Set(versions.map((ep) => ep.epId))];
      return {
        id: `${metaId}:${epIds.join(",")}`,
        title: versions[0].title,
        season: 1,
        episode: index + 1,
        overview: "",
        // wow-drama has no per-episode artwork. Nuvio's TV UI renders the
        // episode card image only from video.thumbnail (it does not fall
        // back to the series poster), so without this the cards stay blank
        // on Android TV even though the hero background loads fine.
        thumbnail: poster,
      };
    });
  } else {
    videos = Object.entries(epData).map(([epId, value], index) => ({
      id: `${metaId}:${epId}`,
      title: value.title || `EP ${index + 1}`,
      season: 1,
      episode: index + 1,
      overview: "",
      thumbnail: poster,
    }));
  }

  const meta = {
    id: metaId,
    type: "series",
    name: title || slug,
    poster,
    background: poster,
    description,
    releaseInfo: year,
    genres,
    videos,
  };

  return { meta, nonce, parentPostId, epData, epLabels, url };
}

export async function getPlayerUrl({ slug, epId, serverIdx, nonce }) {
  const referer = `${BASE}/${slug}/`;
  const form = new URLSearchParams({
    action: "miru_get_api_player_url",
    ep_id: String(epId),
    server_idx: String(serverIdx),
    nonce,
  });

  const res = await postForm(`${BASE}/wp-admin/admin-ajax.php`, form, {
    headers: {
      Referer: referer,
      Origin: BASE,
      "X-Requested-With": "XMLHttpRequest",
    },
  });

  const json = await res.json();
  if (!json.success || !json.data?.url) {
    throw new Error(json.data?.message || "player URL not available");
  }
  return json.data.url;
}
