// JavaScript twin of blueprints/05_cost_latency_simulator. Change both or neither:
// tests/costModel.test.js compares this file with fixtures written by the Python version.

const Z95 = 1.6448536269514722;
const SEMANTIC_HIT_P50_MS = 25;
const SEMANTIC_HIT_P95_MS = 60;

/** The price row for one call. A long prompt moves the whole call to the higher prices. */
export function callPrice(price, inputTokens) {
  const long = price.long_context;
  return long && inputTokens > long.above_input_tokens ? { ...price, ...long } : price;
}

/** Input tokens of the largest call in a request. Context only grows, so it is the last one. */
export const largestCall = (w) => w.prefix_tokens + w.fresh_tokens + w.growth_tokens * (w.steps - 1);

function modelCost(w, price) {
  const hit = w.prompt_cache_hit_rate;
  let input = 0; // tokens x (USD per 1M tokens) = millionths of a dollar
  let output = 0;
  for (let step = 0; step < w.steps; step += 1) {
    const reusable = step === 0 ? w.prefix_tokens : w.prefix_tokens + w.fresh_tokens + w.growth_tokens * (step - 1);
    const fresh = step === 0 ? w.fresh_tokens : w.growth_tokens;
    // Priced per call: an agent can start at the normal price and cross the limit at step 30.
    const row = callPrice(price, reusable + fresh);
    const base = row.input;
    const write = base * row.cache_write_multiplier;
    output += w.output_tokens * row.output;
    if (hit === 0) {
      input += (reusable + fresh) * base;
      continue;
    }
    // A miss pays the write premium. New tokens are written only if a later step reads them.
    input += reusable * (hit * row.cached_input + (1 - hit) * write);
    input += fresh * (w.steps > 1 ? write : base);
  }
  return [input / 1e6, output / 1e6];
}

/** USD per 1,000 user-visible requests. */
export function costPer1k(w, pricing) {
  const { models, extras } = pricing;
  let [inputUsd, outputUsd] = modelCost(w, models[w.model]);
  let calls = 1;
  if (w.cascade_model) {
    // Everything goes to the cheap model first, a share is redone on the big one.
    const [cheapIn, cheapOut] = modelCost(w, models[w.cascade_model]);
    inputUsd = cheapIn + w.escalation_rate * inputUsd;
    outputUsd = cheapOut + w.escalation_rate * outputUsd;
    calls = 1 + w.escalation_rate;
  }
  const misses = 1 - w.semantic_cache_hit_rate;
  const scale = 1000 * misses * (1 + w.retry_rate);
  const rerankUsd = w.rerank ? extras.rerank_per_1k_searches.usd * misses : 0;
  inputUsd *= scale;
  outputUsd *= scale;
  const n = w.steps;
  const inputTokens = n * (w.prefix_tokens + w.fresh_tokens) + (w.growth_tokens * n * (n - 1)) / 2;
  return {
    input_usd: inputUsd,
    output_usd: outputUsd,
    rerank_usd: rerankUsd,
    total_usd: inputUsd + outputUsd + rerankUsd,
    input_tokens_per_request: inputTokens * calls * misses,
    output_tokens_per_request: n * w.output_tokens * calls * misses,
  };
}

export function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function lognormal(rand, p50, p95) {
  if (p50 <= 0) return 0;
  const u1 = 1 - rand();
  const u2 = rand();
  const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  const sigma = p95 > p50 ? Math.log(p95 / p50) / Z95 : 0;
  return p50 * Math.exp(sigma * z);
}

const percentile = (sorted, q) => sorted[Math.max(1, Math.ceil(q * sorted.length)) - 1];

function sampleRequest(w, pricing, tiers, rand) {
  if (rand() < w.semantic_cache_hit_rate) {
    const hit = lognormal(rand, SEMANTIC_HIT_P50_MS, SEMANTIC_HIT_P95_MS);
    return [hit, hit];
  }
  let elapsed = lognormal(rand, w.pre_p50_ms, w.pre_p95_ms);
  let models = [w.model];
  if (w.cascade_model) {
    models = [w.cascade_model];
    if (rand() < w.escalation_rate) models.push(w.model);
  }
  let steps = w.steps;
  if (w.steps_p95 > w.steps) steps = Math.max(1, Math.floor(lognormal(rand, w.steps, w.steps_p95) + 0.5));

  let firstToken = 0;
  for (const model of models) {
    const tier = tiers[pricing.models[model].tier];
    for (let step = 0; step < steps; step += 1) {
      if (step > 0) elapsed += lognormal(rand, w.tool_p50_ms, w.tool_p95_ms);
      const attempts = rand() < w.retry_rate ? 2 : 1;
      for (let i = 0; i < attempts; i += 1) {
        firstToken = elapsed + lognormal(rand, tier.ttft_p50_ms, tier.ttft_p95_ms);
        elapsed = firstToken + (w.output_tokens / tier.tokens_per_second) * 1000;
      }
    }
  }
  return [firstToken, elapsed];
}

export function simulateLatency(w, pricing, workloads, { samples = 4000, seed = 7 } = {}) {
  const rand = mulberry32(seed);
  const first = [];
  const total = [];
  for (let i = 0; i < samples; i += 1) {
    const [f, t] = sampleRequest(w, pricing, workloads.latency_by_tier, rand);
    first.push(f);
    total.push(t);
  }
  first.sort((a, b) => a - b);
  total.sort((a, b) => a - b);
  return {
    p50_ms: percentile(total, 0.5),
    p95_ms: percentile(total, 0.95),
    p99_ms: percentile(total, 0.99),
    first_token_p50_ms: percentile(first, 0.5),
    first_token_p95_ms: percentile(first, 0.95),
  };
}

/** Cost after switching each lever on its own. */
export function levers(w, pricing) {
  const cheapest = "gpt-6-luna";
  const rows = [
    ["Prompt caching off", w.prompt_cache_hit_rate > 0 && { ...w, prompt_cache_hit_rate: 0 }],
    ["Prompt caching on, 90% hits", w.prompt_cache_hit_rate === 0 && { ...w, prompt_cache_hit_rate: 0.9 }],
    ["Semantic cache, 30% hits", w.semantic_cache_hit_rate === 0 && { ...w, semantic_cache_hit_rate: 0.3 }],
    [`${cheapest} first, 25% escalate`, !w.cascade_model && w.model !== cheapest && { ...w, cascade_model: cheapest, escalation_rate: 0.25 }],
    ["Output capped at half", w.output_tokens > 1 && { ...w, output_tokens: Math.floor(w.output_tokens / 2) }],
  ];
  const now = costPer1k(w, pricing).total_usd;
  return rows
    .filter(([, changed]) => changed)
    .map(([name, changed]) => {
      const usd = costPer1k(changed, pricing).total_usd;
      return { name, usd, change: now > 0 ? usd / now - 1 : 0 };
    })
    .sort((a, b) => a.usd - b.usd);
}
