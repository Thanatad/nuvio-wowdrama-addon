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

const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);
const MAX_RETRY_AFTER_MS = 30_000;

function isRetryable(error) {
  if (!error) return false;
  if (error.name === "AbortError") return true;
  return /fetch failed|socket|ECONN|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|network/i.test(
    error.message || "",
  );
}

function isRetryableStatus(status) {
  return RETRYABLE_STATUS.has(status);
}

function isRedirectStatus(status) {
  return (
    status === 301 ||
    status === 302 ||
    status === 303 ||
    status === 307 ||
    status === 308
  );
}

function retryAfterMs(res) {
  const header = res.headers.get("retry-after");
  if (!header) return null;

  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(seconds * 1000, MAX_RETRY_AFTER_MS);
  }

  const date = Date.parse(header);
  if (Number.isFinite(date)) {
    return Math.min(Math.max(0, date - Date.now()), MAX_RETRY_AFTER_MS);
  }
  return null;
}

function backoffMs(attempt, retryDelay, retryAfter) {
  const base = retryAfter ?? retryDelay * 2 ** attempt;
  return base + Math.floor(Math.random() * 250);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function cancelBody(res) {
  try {
    if (res.body) await res.body.cancel();
  } catch {
    // ignore body cancellation errors
  }
}

export async function request(url, opts = {}) {
  const {
    method = "GET",
    headers = {},
    body,
    timeout = UPSTREAM_TIMEOUT,
    redirect = "follow",
    retries = 0,
    retryDelay = 750,
    // Retrying a request with a body is only safe when the caller says the
    // operation is idempotent (e.g. an overwrite-style POST).
    retryUnsafe = false,
    // When redirect === "manual", follow Location hops only if the callback
    // accepts each destination.
    validateRedirect,
    maxRedirects = 5,
  } = opts;

  const attempts = body && !retryUnsafe ? 0 : Math.max(0, retries);
  let lastError;

  for (let attempt = 0; attempt <= attempts; attempt += 1) {
    let currentUrl = url;
    let currentMethod = method;
    let currentBody = body;
    let redirects = 0;

    while (true) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeout);
      let res;
      try {
        res = await fetch(currentUrl, {
          method: currentMethod,
          headers: { ...BASE_HEADERS, ...headers },
          body: currentBody,
          redirect,
          signal: ctrl.signal,
        });
      } catch (error) {
        lastError = error;
        if (attempt >= attempts || !isRetryable(error)) throw error;
        await sleep(backoffMs(attempt, retryDelay, null));
        break;
      } finally {
        clearTimeout(timer);
      }

      if (
        redirect === "manual" &&
        validateRedirect &&
        isRedirectStatus(res.status)
      ) {
        const location = res.headers.get("location");
        if (!location) return res;

        const nextUrl = new URL(location, currentUrl).toString();
        if (!validateRedirect(nextUrl) || redirects >= maxRedirects) {
          await cancelBody(res);
          throw new Error(
            redirects >= maxRedirects
              ? "too many redirects"
              : `redirect not allowed: ${nextUrl}`,
          );
        }

        await cancelBody(res);
        if (
          res.status === 303 ||
          ((res.status === 301 || res.status === 302) &&
            currentMethod === "POST")
        ) {
          currentMethod = "GET";
          currentBody = undefined;
        }
        currentUrl = nextUrl;
        redirects += 1;
        continue;
      }

      if (attempt >= attempts || !isRetryableStatus(res.status)) {
        return res;
      }

      const retryAfter = retryAfterMs(res);
      // Drain the failed response so the connection can be reused.
      await cancelBody(res);
      await sleep(backoffMs(attempt, retryDelay, retryAfter));
      break;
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
