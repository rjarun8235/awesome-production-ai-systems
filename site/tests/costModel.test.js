import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { costPer1k, levers, simulateLatency } from "../src/lib/costModel.js";

const data = (name) => JSON.parse(readFileSync(new URL(`../../blueprints/05_cost_latency_simulator/data/${name}`, import.meta.url), "utf8"));
const pricing = data("pricing.json");
const workloads = data("workloads.json");
const fixtures = data("parity_fixtures.json");

const close = (actual, expected, label) =>
  assert.ok(Math.abs(actual - expected) <= 1e-9 * Math.max(1, Math.abs(expected)), `${label}: ${actual} != ${expected}`);

for (const [name, { workload, cost, latency }] of Object.entries(fixtures)) {
  test(`matches the Python simulator: ${name}`, () => {
    const actualCost = costPer1k(workload, pricing);
    for (const key of Object.keys(cost)) close(actualCost[key], cost[key], key);
    const actualLatency = simulateLatency(workload, pricing, workloads, { samples: 500, seed: 7 });
    for (const key of Object.keys(latency)) close(actualLatency[key], latency[key], key);
  });
}

test("levers skip what is already applied and sort by cost", () => {
  const rows = levers(workloads.presets.rag, pricing);
  assert.ok(!rows.some((r) => r.name.startsWith("Prompt caching on")));
  assert.deepEqual(rows.map((r) => r.usd), rows.map((r) => r.usd).sort((a, b) => a - b));
  const own = levers(workloads.presets.classification, pricing);
  assert.ok(!own.some((r) => r.name.includes("escalate")), "a model cannot escalate to itself");
});
