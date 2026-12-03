export function isPlaylistUrl(url) {
  return /\.m3u8(?:[?#]|$)/i.test(String(url));
}

/**
 * Rewrite an HLS playlist so every URI points back at this addon.
 *
 * This handles both normal URI lines (variants / segments) and URI
 * attributes inside tags such as #EXT-X-KEY, #EXT-X-MAP and #EXT-X-MEDIA.
 * Leaving tag URIs untouched would make the player resolve relative paths
 * against this addon instead of the upstream playlist.
 */
export function rewritePlaylist(
  text,
  { upstreamUrl, self, referer, encode, proxySegments = false },
) {
  const base = new URL(upstreamUrl);

  const playlistUrl = (absolute) =>
    `${self}/proxy.m3u8?u=${encode(absolute)}&r=${encode(referer)}`;

  const mediaUrl = (absolute) => {
    if (proxySegments) {
      return `${self}/segment?u=${encode(absolute)}&r=${encode(referer)}`;
    }
    return absolute;
  };

  const rewriteTag = (line) => {
    if (!/URI="/i.test(line)) return line;

    return line.replace(/URI="([^"]*)"/gi, (match, raw) => {
      const value = raw.trim();
      if (!value || /^data:/i.test(value)) return match;

      let absolute;
      try {
        absolute = new URL(value, base).toString();
      } catch {
        return match;
      }

      return `URI="${
        isPlaylistUrl(absolute) ? playlistUrl(absolute) : mediaUrl(absolute)
      }"`;
    });
  };

  return String(text)
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith("#")) return rewriteTag(line);

      let absolute;
      try {
        absolute = new URL(trimmed, base).toString();
      } catch {
        return line;
      }

      return isPlaylistUrl(absolute) ? playlistUrl(absolute) : mediaUrl(absolute);
    })
    .join("\n");
}
