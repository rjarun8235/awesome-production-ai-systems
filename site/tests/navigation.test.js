import assert from "node:assert/strict";
import { test } from "node:test";
import { buildContent } from "../scripts/build-content.mjs";
import { PATHS } from "../src/lib/paths.js";
import { guideHref, parseRoute } from "../src/lib/route.js";
import { searchAll } from "../src/lib/search.js";

const { index } = buildContent();

test("links in the README and in old bookmarks still open the right page", () => {
  assert.deepEqual(parseRoute(""), { page: "home" });
  assert.deepEqual(parseRoute("#/"), { page: "home" });
  assert.deepEqual(parseRoute("#/patterns"), { page: "patterns" });
  assert.deepEqual(parseRoute("#/wizard"), { page: "wizard" });
  assert.deepEqual(parseRoute("#/calculator"), { page: "calculator" });
  assert.deepEqual(parseRoute(guideHref("01-production-rag", "permission-leak")), { page: "guide", slug: "01-production-rag", anchor: "permission-leak" });
  assert.equal(parseRoute("#/decision-matrix").slug, "decision-matrix");
  assert.equal(parseRoute("#/nope").page, "missing");
});

test("every start path uses real guides, and none twice", () => {
  const numbers = new Set(index.patterns.map((p) => p.number));
  for (const path of PATHS) {
    const steps = path.steps.map(([n]) => n);
    assert.ok(steps.every((n) => numbers.has(n)), path.id);
    assert.equal(new Set(steps).size, steps.length, path.id);
  }
});

test("quick search finds the guide, the failure and the tool", () => {
  assert.ok(searchAll(index, "").length > 0);
  assert.equal(searchAll(index, "zzzz").length, 0);
  const storm = searchAll(index, "retry storm");
  assert.match(storm[0].href, /04-/);
  assert.ok(storm.some((r) => r.href.endsWith("/retry-storm")));
  assert.ok(searchAll(index, "calculator").some((r) => r.href === "#/calculator"));
});
