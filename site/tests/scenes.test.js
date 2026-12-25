import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { buildContent } from "../scripts/build-content.mjs";
import { clockFor, edgePoints, findPath, stateAt, toMs } from "../src/lib/flow.js";
import { GUIDE_SCENES, SYSTEM_SCENE } from "../src/scenes.js";

const content = buildContent();
const doc = (path) => readFileSync(new URL(`../../docs/${path}`, import.meta.url), "utf8");
const postmortems = doc("12-postmortems-and-antipatterns/postmortems.md");
const kinds = [...readFileSync(new URL("../src/three/kinds.js", import.meta.url), "utf8").matchAll(/^ {2}"?([a-z-]+)"?: \(m/gm)].map((m) => m[1]);

const scenes = [
  ...content.guides.map((g) => {
    const s = GUIDE_SCENES[g.number];
    return { name: g.number, guide: g, scene: s, runs: s && [["normal", s.normal.steps, s.normal.outcome], ["broken", s.failure.broken, s.failure.brokenOutcome], ["fixed", s.failure.fixed, s.failure.fixedOutcome]], source: `${doc(`${g.slug}/README.md`)} ${postmortems}` };
  }),
  { name: "system", scene: SYSTEM_SCENE, runs: SYSTEM_SCENE.scenarios.map((s) => [s.id, s.steps, s.outcome]), source: `${content.guides.map((g) => doc(`${g.slug}/README.md`)).join(" ")} ${postmortems}` },
];

test("every guide has a model, and the system map shows every guide", () => {
  assert.deepEqual(Object.keys(GUIDE_SCENES).sort(), content.guides.map((g) => g.number));
  assert.deepEqual(Object.keys(SYSTEM_SCENE.nodes).filter((id) => id !== "user").sort(), content.guides.map((g) => g.number));
});

test("models use known pieces, and nothing stands on a road or on another piece", () => {
  assert.ok(kinds.length > 15);
  for (const { name, scene } of scenes) {
    const nodes = Object.entries(scene.nodes);
    for (const [id, n] of nodes) {
      assert.ok(kinds.includes(n.kind), `${name}: ${id} is an unknown piece ${n.kind}`);
      for (const [other, o] of nodes) if (id < other) assert.ok(Math.max(Math.abs(n.at[0] - o.at[0]), Math.abs(n.at[1] - o.at[1])) >= 2.8, `${name}: ${id} and ${other} overlap`);
    }
    for (const e of scene.edges) {
      assert.ok(scene.nodes[e.a] && scene.nodes[e.b], `${name}: road ${e.a} to ${e.b}`);
      for (const [x, z] of edgePoints(scene.nodes, e)) {
        for (const [id, n] of nodes) if (id !== e.a && id !== e.b) assert.ok(Math.max(Math.abs(n.at[0] - x), Math.abs(n.at[1] - z)) > 1.05, `${name}: road ${e.a} to ${e.b} runs through ${id}`);
      }
    }
  }
});

test("every step can be walked on the board", () => {
  for (const { name, scene, runs } of scenes) {
    for (const [run, steps, outcome] of runs) {
      assert.ok(outcome, `${name}/${run} outcome`);
      const { history } = stateAt(steps, steps.length - 1);
      steps.forEach((s, i) => {
        assert.ok(s.say && s.say.length <= 130, `${name}/${run} step ${i + 1} caption is ${s.say?.length} characters`);
        for (const id of [...history[i].from, ...history[i].to, ...Object.keys(s.set ?? {})]) assert.ok(scene.nodes[id], `${name}/${run} step ${i + 1}: unknown ${id}`);
        for (const b of history[i].to) for (const a of history[i].from) if (a !== b) assert.ok(findPath(scene, a, b), `${name}/${run} step ${i + 1}: no road from ${a} to ${b}`);
      });
    }
  }
});

test("times come from the guide, and every figure in a caption is in the documents", () => {
  for (const { name, guide, runs, source } of scenes) {
    const text = source.replace(/\s+/g, " ");
    for (const [run, steps, outcome] of runs) {
      if (guide) for (const c of clockFor(steps, guide.numbers)) assert.ok(c.elapsed === null || c.elapsed > 0, `${name}/${run} clock`);
      const clock = guide ? clockFor(steps, guide.numbers).map((c) => c.elapsed).filter((v) => v !== null) : [];
      assert.deepEqual(clock, [...clock].sort((a, b) => a - b), `${name}/${run}: the clock runs backwards`);
      for (const say of [...steps.map((s) => s.say), outcome]) {
        for (const [figure] of say.matchAll(/\$?\d[\d.,–]*\d%?|\$?\d%?/g)) {
          const at = new RegExp(`(^|[^\\d.,])${figure.replace(/[\\.$]/g, "\\$&")}(?![\\d]|[.,]\\d)`);
          assert.match(text, at, `${name}/${run}: "${figure}" in "${say}"`);
        }
      }
    }
  }
});

test("each broken scenario is one of the guide's failure modes", () => {
  for (const { name, guide, scene } of scenes) {
    if (guide) assert.ok(guide.failures.some((f) => f.mode === scene.failure.failure), `${name}: ${scene.failure.failure}`);
    else for (const s of scene.scenarios.filter((x) => x.failure)) assert.ok(content.guides.find((g) => g.number === s.guide).failures.some((f) => f.mode === s.failure), s.failure);
  }
});

test("table values become milliseconds", () => {
  assert.equal(toMs("250 ms"), 250);
  assert.equal(toMs("4.3 s"), 4300);
  assert.equal(toMs("2 weeks"), 1209600000);
  assert.equal(toMs("1 timeout + 1 retry"), null);
  for (const g of content.guides) assert.ok(g.numbers.length >= 3, `${g.slug} numbers`);
});

test("postmortems are linked from the guide they belong to", () => {
  assert.equal(content.guides.reduce((n, g) => n + g.postmortems.length, 0), 10);
});
