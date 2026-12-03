export const UA =
  process.env.UA ||
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const BASE_HEADERS = {
  "User-Agent": UA,
  "Accept-Language": "th-TH,th;q=0.9,en;q=0.8",
};

export async function request(url, opts = {}) {
  const { method = "GET", headers = {}, body, timeout = 20000, redirect = "follow" } = opts;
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
  } finally {
    clearTimeout(timer);
  }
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
