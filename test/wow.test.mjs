import test from "node:test";
import assert from "node:assert/strict";
import { seriesPage } from "../lib/wow.js";
import { splitVideoId } from "../lib/ids.js";

const FIXTURE = `<!doctype html>
<html>
<head>
  <meta property="og:title" content="Test Drama (2024)">
  <meta property="og:image" content="https://example.com/poster.jpg">
  <meta property="og:description" content="A test series">
</head>
<body>
  <h1 class="title-name">Test Drama (2024)</h1>

  <button class="miru-tab-btn" data-target="sub-group">ซับไทย</button>
  <div id="sub-group">
    <button class="miru-ep-btn" data-ep-id="sub-1"><span class="miru-ep-title">EP 1</span></button>
    <button class="miru-ep-btn" data-ep-id="sub-2"><span class="miru-ep-title">EP 2</span></button>
    <button class="miru-ep-btn" data-ep-id="sub-3"><span class="miru-ep-title">EP 3</span></button>
  </div>

  <button class="miru-tab-btn" data-target="dub-group">พากย์ไทย</button>
  <div id="dub-group">
    <button class="miru-ep-btn" data-ep-id="dub-2"><span class="miru-ep-title">EP 2</span></button>
    <button class="miru-ep-btn" data-ep-id="dub-3"><span class="miru-ep-title">EP 3</span></button>
    <button class="miru-ep-btn" data-ep-id="dub-4"><span class="miru-ep-title">EP 4</span></button>
  </div>
</body>
</html>`;

test("episode versions are paired by episode number, not index", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(FIXTURE, {
      status: 200,
      headers: { "content-type": "text/html" },
    });

  try {
    const page = await seriesPage("test-drama");

    assert.deepEqual(
      page.meta.videos.map((video) => splitVideoId(video.id).epId),
      ["sub-1", "sub-2,dub-2", "sub-3,dub-3", "dub-4"],
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("episode videos carry a thumbnail for Nuvio TV cards", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(FIXTURE, {
      status: 200,
      headers: { "content-type": "text/html" },
    });

  try {
    const page = await seriesPage("test-drama");

    assert.equal(page.meta.poster, "https://example.com/poster.jpg");
    assert.ok(page.meta.videos.length > 0);
    for (const video of page.meta.videos) {
      assert.equal(video.thumbnail, page.meta.poster);
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});
