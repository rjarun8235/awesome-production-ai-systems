import assert from "node:assert/strict";
import { test } from "node:test";
import { buildContent, rewriteLink } from "../scripts/build-content.mjs";
import { searchPatterns, searchPostmortems } from "../src/lib/search.js";
import { EXAMPLES, OPTION_DETAILS, PLAIN_CODE, score } from "../src/lib/wizard.js";

const content = buildContent();
const { patterns, postmortems, layers } = content.index;

test("every guide is complete", () => {
  assert.equal(content.guides.length, 12);
  for (const g of content.guides) {
    assert.equal(g.traps.length, 3, `${g.slug} traps`);
    assert.ok(g.checklist.length >= 8 && g.checklist.length <= 10, `${g.slug} checklist`);
    assert.ok(g.useWhen.length >= 2 && g.avoidWhen.length >= 2, `${g.slug} summary`);
    assert.equal(g.sections.length, 8, `${g.slug} sections`);
    assert.ok(g.sections.some((s) => s.blocks.some((b) => b.type === "mermaid")), `${g.slug} diagram`);
  }
  for (const p of patterns) assert.equal(p.failures.length, 5, `${p.slug} failure modes`);
  assert.equal(postmortems.length, 10);
});

test("every pattern sits in exactly one layer", () => {
  assert.deepEqual(layers.flatMap((l) => l.patterns).sort(), patterns.map((p) => p.number).sort());
});

test("in-site links point at routes and anchors that exist", () => {
  const ids = {};
  const docs = [
    ...content.guides.map((g) => [`/patterns/${g.slug}`, JSON.stringify(g), g.sections.map((s) => s.id)]),
    ...Object.entries(content.pages).map(([name, p]) => [`/${name}`, JSON.stringify(p), []]),
  ];
  for (const [route, json, sections] of docs) {
    ids[route] = new Set([...sections, ...[...json.matchAll(/ id=\\"([^\\]+)\\"/g)].map((m) => m[1])]);
  }
  for (const [from, json] of docs) {
    for (const [, href] of json.matchAll(/href=\\"#([^\\]+)\\"/g)) {
      if (["/", "/wizard", "/calculator"].includes(href)) continue;
      const route = Object.keys(ids).find((r) => href === r || href.startsWith(`${r}/`));
      assert.ok(route, `${from} links to unknown route ${href}`);
      const anchor = href.slice(route.length + 1);
      if (anchor) assert.ok(ids[route].has(anchor), `${from} links to missing anchor ${href}`);
    }
  }
});

test("repo links leave the site through GitHub", () => {
  assert.match(rewriteLink("../../blueprints/05_cost_latency_simulator/README.md", "docs/09-latency-and-cost-engineering", "/x"), /^https:\/\/github\.com\/.+\/blob\/main\/blueprints\/05_/);
  assert.equal(rewriteLink("../06-guardrails-and-security/README.md", "docs/01-production-rag", "/x"), "#/patterns/06-guardrails-and-security");
  assert.equal(rewriteLink("https://example.com/a", "docs", "/x"), "https://example.com/a");
});

test("search finds patterns by symptom", () => {
  const top = (q) => searchPatterns(patterns, q)[0]?.pattern.number;
  assert.equal(top("retry storm"), "04");
  assert.equal(top("prompt injection"), "06");
  assert.equal(top("dead air"), "10");
  assert.equal(top("kv cache"), "11");
  assert.equal(searchPatterns(patterns, "retry storm")[0].match !== null, true);
  assert.equal(searchPatterns(patterns, "zzzz").length, 0);
  assert.equal(searchPatterns(patterns, "").length, 12);
  assert.equal(searchPostmortems(postmortems, "retry")[0].id, "PM-01");
});

test("wizard agrees with the worked examples in the decision matrix", () => {
  const { decision } = content;
  assert.equal(decision.questions.length, 10);
  assert.deepEqual([PLAIN_CODE, ...decision.options], Object.keys(OPTION_DETAILS));
  assert.deepEqual(new Set(EXAMPLES.map((e) => e.expect)).size, EXAMPLES.length, "each example shows a different answer");
  for (const e of EXAMPLES) {
    const answers = decision.questions.map((_, i) => e.yes.includes(i));
    const result = score(decision, answers);
    assert.equal(result.best.name, e.expect, `${e.name}: ${JSON.stringify(result.totals)}`);
  }
});

test("wizard prefers the simpler option on a tie, and every option has its data", () => {
  const { decision } = content;
  assert.equal(score(decision, decision.questions.map(() => false)).best.name, "Prompting");
  assert.equal(score(decision, decision.questions.map(() => true)).best.name, PLAIN_CODE, "rules win whatever else is true");
  for (const [name, d] of Object.entries(OPTION_DETAILS)) {
    for (const c of d.cost) assert.ok(decision.costs.some((row) => row.approach === c), `${name} cost row`);
    assert.ok(decision.exits.some((row) => row.at === d.exit), `${name} exit row`);
    assert.ok(name === PLAIN_CODE ? d.guide === null : patterns.some((p) => p.slug === d.guide), `${name} guide`);
  }
});
