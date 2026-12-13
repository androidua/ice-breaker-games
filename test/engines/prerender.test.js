// The start screen is put into index.html at build time, for crawlers that don't
// run JavaScript (scripts/prerender.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { prerenderStartScreen, renderStartScreen } from "../../scripts/prerender.js";

test("the prerendered start screen has one h1, the search phrase and the link", async () => {
  const html = await renderStartScreen();
  assert.equal(html.match(/<h1/g).length, 1);
  assert.match(html, /<h1[^>]*>Huddle Play Room<\/h1>/);
  assert.match(html, /<h2>Free multiplayer games for team calls<\/h2>/);
  assert.match(html, /href="\/games-for-team-calls"/);
  assert.match(html, /<button type="button" disabled="">Host Room/); // nothing works before React does
});

test("the build fails loudly if index.html has no root to fill", async () => {
  const plugin = prerenderStartScreen();
  await assert.rejects(() => plugin.transformIndexHtml("<body></body>"), /must contain/);
  const index = readFileSync(new URL("../../index.html", import.meta.url), "utf8");
  assert.match(await plugin.transformIndexHtml(index), /<div id="root"><div class="app">/);
});
