export const UA =
  process.env.UA ||
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const BASE_HEADERS = {
  "User-Agent": UA,
  "Accept-Language": "th-TH,th;q=0.9,en;q=0.8",
};

function positiveInt(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

// wow-drama.com is not cached by Cloudflare, so some pages take 20s+ to
// generate. A short timeout made Nuvio drop catalogs; keep this generous.
export const UPSTREAM_TIMEOUT = positiveInt(
  process.env.UPSTREAM_TIMEOUT_MS,
  45_000,
);

function isRetryable(error) {
  if (!error) return false;
  if (error.name === "AbortError") return true;
  return /fetch failed|socket|ECONN|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|network/i.test(
    error.message || "",
  );
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function request(url, opts = {}) {
  const {
    method = "GET",
    headers = {},
    body,
    timeout = UPSTREAM_TIMEOUT,
    redirect = "follow",
    retries = 0,
    retryDelay = 750,
  } = opts;

  // Only retry requests that can safely be replayed.
  const attempts = body ? 0 : Math.max(0, retries);
  let lastError;

  for (let attempt = 0; attempt <= attempts; attempt += 1) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout);
    try {
      return await fetch(url, {
        method,
        headers: { ...BASE_HEADERS, ...headers },
        body,
        redirect,
        signal: ctrl.signal,
      });
    } catch (error) {
      lastError = error;
      if (attempt >= attempts || !isRetryable(error)) throw error;
      await sleep(retryDelay * (attempt + 1));
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastError;
}

export async function getText(url, opts = {}) {
  const res = await request(url, opts);
  if (!res.ok) throw new Error(`GET ${url} -> HTTP ${res.status}`);
  return res.text();
}

export async function postForm(url, form, opts = {}) {
  const res = await request(url, {
    ...opts,
    method: "POST",
    body: form.toString(),
    headers: {
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      ...(opts.headers || {}),
    },
  });
  if (!res.ok) throw new Error(`POST ${url} -> HTTP ${res.status}`);
  return res;
}

export async function postJson(url, data, opts = {}) {
  const res = await request(url, {
    ...opts,
    method: "POST",
    body: JSON.stringify(data),
    headers: {
      "Content-Type": "application/json",
      ...(opts.headers || {}),
    },
  });
  if (!res.ok) throw new Error(`POST ${url} -> HTTP ${res.status}`);
  return res;
}
