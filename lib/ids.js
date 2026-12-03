export function slugToId(slug) {
  return `wd:${Buffer.from(String(slug), "utf8").toString("base64url")}`;
}

export function idToSlug(id) {
  if (!id.startsWith("wd:")) return null;
  const rest = id.slice(3);
  const separator = rest.lastIndexOf(":");
  const encoded = separator === -1 ? rest : rest.slice(0, separator);
  try {
    return Buffer.from(encoded, "base64url").toString("utf8") || null;
  } catch {
    return null;
  }
}

export function splitVideoId(id) {
  if (!id.startsWith("wd:")) return null;
  const rest = id.slice(3);
  const separator = rest.lastIndexOf(":");
  if (separator === -1) return null;

  try {
    const slug = Buffer.from(rest.slice(0, separator), "base64url").toString(
      "utf8",
    );
    const epId = rest.slice(separator + 1);
    if (!slug || !epId) return null;
    return { slug, epId };
  } catch {
    return null;
  }
}
