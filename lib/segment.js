const TS_CONTENT_TYPES = /(mp2t|mpeg-?ts|mpeg-?2-?ts)/i;

export function hasTsSync(buffer, offset = 0) {
  return (
    buffer[offset] === 0x47 &&
    buffer[offset + 188] === 0x47 &&
    buffer[offset + 376] === 0x47 &&
    buffer[offset + 564] === 0x47
  );
}

export function findTsStart(buffer) {
  const limit = Math.min(buffer.length - 188 * 4, 2048);
  for (let i = 0; i <= limit; i += 1) {
    if (hasTsSync(buffer, i)) return i;
  }
  return 0;
}

/**
 * Normalize a proxied segment.
 *
 * wow-drama serves MPEG-TS segments with a PNG header prepended, but some
 * players/cdns return plain TS, fMP4 (.m4s) or small binary files such as
 * AES keys and init segments. Only strip the header when the payload really
 * is TS; otherwise pass the bytes and content type through unchanged.
 */
export function normalizeSegment(buffer, contentType = "") {
  const pngHeader =
    buffer.length >= 4 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47;

  if (pngHeader) {
    return {
      body: buffer.subarray(findTsStart(buffer)),
      type: "video/mp2t",
    };
  }

  if (hasTsSync(buffer, 0)) {
    return { body: buffer, type: "video/mp2t" };
  }

  if (TS_CONTENT_TYPES.test(contentType)) {
    const start = findTsStart(buffer);
    return {
      body: start ? buffer.subarray(start) : buffer,
      type: "video/mp2t",
    };
  }

  return { body: buffer, type: contentType || "application/octet-stream" };
}
