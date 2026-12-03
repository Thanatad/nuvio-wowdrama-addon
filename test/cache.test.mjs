import test from "node:test";
import assert from "node:assert/strict";
import { createCache } from "../lib/cache.js";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("fresh values are reused without calling the loader again", async () => {
  const cache = createCache();
  let calls = 0;
  const loader = async () => {
    calls += 1;
    return calls;
  };

  assert.equal(await cache.get("k", { ttl: 1_000, loader }), 1);
  assert.equal(await cache.get("k", { ttl: 1_000, loader }), 1);
  assert.equal(calls, 1);
});

test("concurrent callers share a single load", async () => {
  const cache = createCache();
  let calls = 0;
  const loader = async () => {
    calls += 1;
    await sleep(30);
    return "value";
  };

  const results = await Promise.all([
    cache.get("k", { ttl: 1_000, loader }),
    cache.get("k", { ttl: 1_000, loader }),
    cache.get("k", { ttl: 1_000, loader }),
  ]);

  assert.deepEqual(results, ["value", "value", "value"]);
  assert.equal(calls, 1);
});

test("stale values are returned immediately and refreshed in background", async () => {
  const cache = createCache();
  let calls = 0;
  let releaseRefresh;
  const loader = async () => {
    calls += 1;
    if (calls === 1) return "old";
    await new Promise((resolve) => {
      releaseRefresh = resolve;
    });
    return "new";
  };

  assert.equal(await cache.get("k", { ttl: 20, staleTtl: 5_000, loader }), "old");
  await sleep(30);

  const stale = await cache.get("k", {
    ttl: 1_000,
    staleTtl: 5_000,
    loader,
  });
  assert.equal(stale, "old");
  assert.equal(calls, 2);

  releaseRefresh();
  await sleep(1);

  assert.equal(
    await cache.get("k", { ttl: 1_000, staleTtl: 5_000, loader }),
    "new",
  );
  assert.equal(calls, 2);
});

test("failed loads are removed so the next call retries", async () => {
  const cache = createCache();

  await assert.rejects(
    cache.get("k", {
      ttl: 1_000,
      loader: async () => {
        throw new Error("boom");
      },
    }),
    /boom/,
  );

  assert.equal(cache.has("k"), false);

  assert.equal(
    await cache.get("k", { ttl: 1_000, loader: async () => "ok" }),
    "ok",
  );
});

test("expired values can be served when a refresh fails", async () => {
  const cache = createCache();
  await cache.get("k", { ttl: 20, staleTtl: 0, loader: async () => "old" });
  await sleep(30);

  const value = await cache.get("k", {
    ttl: 20,
    staleTtl: 0,
    loader: async () => {
      throw new Error("boom");
    },
  });
  assert.equal(value, "old");
});

test("serveStaleOnError=false rejects instead of returning expired data", async () => {
  const cache = createCache();
  await cache.get("k", { ttl: 20, staleTtl: 0, loader: async () => "old" });
  await sleep(30);

  await assert.rejects(
    cache.get("k", {
      ttl: 20,
      staleTtl: 0,
      serveStaleOnError: false,
      loader: async () => {
        throw new Error("boom");
      },
    }),
    /boom/,
  );
});
