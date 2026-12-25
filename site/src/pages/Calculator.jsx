import { useDeferredValue, useMemo, useState } from "react";
import FeelTheWait from "../components/FeelTheWait.jsx";
import index from "../generated/index.json";
import pricing from "../generated/pricing.json";
import workloads from "../generated/workloads.json";
import { costPer1k, largestCall, levers, simulateLatency } from "../lib/costModel.js";
import { duration, percent, tokens, usd } from "../lib/format.js";

const MODELS = Object.entries(pricing.models);
const PROVIDERS = [...new Set(MODELS.map(([, m]) => m.provider))];
const SMALL = MODELS.filter(([, m]) => m.tier === "small").map(([name]) => name);
const TIERS = Object.keys(workloads.latency_by_tier);

const FIELDS = [
  { key: "prefix_tokens", label: "Stable prefix", unit: "tokens", hint: "System prompt and tool schemas, identical in every request", min: 0, max: 20000, hard: 500000, step: 100 },
  { key: "fresh_tokens", label: "New input", unit: "tokens", hint: "Question, history and retrieved text", min: 0, max: 50000, hard: 500000, step: 100 },
  { key: "output_tokens", label: "Output per call", unit: "tokens", hint: "Include reasoning tokens. They are billed as output", min: 1, max: 4000, hard: 100000, step: 10 },
  { key: "steps", label: "Model calls per request", unit: "calls", hint: "1 for chat and RAG. Agents make one call per step", min: 1, max: 60, hard: 200, step: 1 },
  { key: "growth_tokens", label: "Context added per call", unit: "tokens", hint: "Tool call plus tool result, sent again in every later call", min: 0, max: 5000, hard: 50000, step: 50, agent: true },
];

export default function Calculator() {
  const [preset, setPreset] = useState("rag");
  const [w, setW] = useState(workloads.presets.rag);
  const [monthly, setMonthly] = useState(100000);
  const input = useDeferredValue(w);

  const choosePreset = (name) => {
    setPreset(name);
    setW(workloads.presets[name]);
  };
  const change = (patch) => {
    const next = { ...w, ...patch };
    if ("steps" in patch) {
      // Slow agent runs take more steps. Keep the preset's ratio, or assume twice as many.
      const base = workloads.presets[preset];
      const ratio = base.steps > 1 ? base.steps_p95 / base.steps : 2;
      next.steps_p95 = next.steps > 1 ? Math.round(next.steps * ratio) : 1;
      if (next.steps > 1 && w.steps === 1) {
        next.growth_tokens ||= workloads.presets.agent.growth_tokens;
        next.tool_p50_ms ||= workloads.presets.agent.tool_p50_ms;
        next.tool_p95_ms ||= workloads.presets.agent.tool_p95_ms;
      }
    }
    if (next.cascade_model === next.model) next.cascade_model = null;
    setW(next);
  };

  const result = useMemo(() => {
    const cost = costPer1k(input, pricing);
    const single = { ...input, cascade_model: null };
    // Latency depends on the model tier only, so four simulations cover every model.
    const p95 = Object.fromEntries(TIERS.map((tier) => {
      const model = MODELS.find(([, m]) => m.tier === tier)?.[0];
      return [tier, model && simulateLatency({ ...single, model }, pricing, workloads, { samples: 1500 }).p95_ms];
    }));
    return {
      cost,
      latency: simulateLatency(input, pricing, workloads),
      levers: levers(input, pricing),
      models: MODELS.map(([name, m]) => ({ name, ...m, usd: costPer1k({ ...single, model: name }, pricing).total_usd, p95: p95[m.tier] })).sort((a, b) => a.usd - b.usd),
    };
  }, [input]);

  const { cost, latency } = result;
  const perMonth = (cost.total_usd * monthly) / 1000;
  const canCascade = !SMALL.includes(w.model);
  const biggest = largestCall(input);
  const isLong = (m) => biggest > (m.long_context?.above_input_tokens ?? Infinity);
  const longModels = [...new Set([input.model, input.cascade_model])].filter((name) => name && isLong(pricing.models[name]));

  return (
    <>
      <h1 className="h-page">What will it cost, and how slow will it be?</h1>
      <p className="mt-3 max-w-2xl text-mute">
        Start from a workload, then replace the token counts with the medians from your own traces. Token counts matter more than anything else on this page.
      </p>

      <div className="mt-6 grid items-start gap-8 lg:grid-cols-[21rem_minmax(0,1fr)]">
        <form onSubmit={(e) => e.preventDefault()} className="space-y-5 rounded-lg border border-line bg-panel p-5" aria-label="Workload">
          <Select label="Workload" value={preset} onChange={choosePreset}>
            {Object.entries(workloads.presets).map(([name, p]) => <option key={name} value={name}>{p.label}</option>)}
          </Select>
          <Select label="Model" value={w.model} onChange={(model) => change({ model })}>
            {PROVIDERS.map((provider) => (
              <optgroup key={provider} label={provider}>
                {MODELS.filter(([, m]) => m.provider === provider).map(([name]) => <option key={name} value={name}>{name}</option>)}
              </optgroup>
            ))}
          </Select>
          <NumberField label="Requests per month" unit="requests" value={monthly} onChange={setMonthly} min={0} hard={1e10} />
          {FIELDS.filter((f) => !f.agent || w.steps > 1).map((f) => (
            <NumberField key={f.key} {...f} value={w[f.key]} onChange={(v) => change({ [f.key]: v })} />
          ))}
          <PercentField label="Prompt cache hits" hint="Share of stable tokens read from the provider's cache" value={w.prompt_cache_hit_rate} onChange={(v) => change({ prompt_cache_hit_rate: v })} />
          <PercentField label="Semantic cache hits" hint="Requests answered without calling a model" value={w.semantic_cache_hit_rate} onChange={(v) => change({ semantic_cache_hit_rate: v })} />
          <Check label="Rerank results" hint={`${usd(pricing.extras.rerank_per_1k_searches.usd)} per 1K searches at resellers`} checked={w.rerank} onChange={(rerank) => change({ rerank })} />
          <Check
            label="Try a small model first"
            hint={canCascade ? "Everything goes to the small model, a share is redone" : "Pick a larger main model to use this"}
            disabled={!canCascade}
            checked={Boolean(w.cascade_model)}
            onChange={(on) => change({ cascade_model: on ? SMALL[0] : null, escalation_rate: on ? 0.25 : 0 })}
          />
          {w.cascade_model && <PercentField label="Escalated to the main model" hint={`First model: ${w.cascade_model}`} value={w.escalation_rate} onChange={(v) => change({ escalation_rate: v })} />}
        </form>

        <div className={`min-w-0 space-y-10 transition-opacity ${input === w ? "" : "opacity-70"}`}>
          <section aria-label="Result">
            <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-line xl:grid-cols-4">
              <Figure label="Per 1K requests" value={usd(cost.total_usd)} />
              <Figure label="Per month" value={usd(perMonth)} />
              <Figure label="Full answer, p50" value={duration(latency.p50_ms)} />
              <Figure label="Full answer, p95" value={duration(latency.p95_ms)} />
            </dl>
            <Breakdown cost={cost} />
            <p className="mt-3 text-sm text-mute">
              {tokens(cost.input_tokens_per_request)} tokens in and {tokens(cost.output_tokens_per_request)} out per request. First visible token: {duration(latency.first_token_p50_ms)} p50, {duration(latency.first_token_p95_ms)} p95.
              {w.steps > 1 && ` Slow runs are assumed to take ${w.steps_p95} calls.`}
            </p>
            {longModels.map((name) => {
              const { long_context: long, input: normalIn, output: normalOut } = pricing.models[name];
              return (
                <p key={name} className="mt-3 max-w-2xl border-l-2 border-warn pl-3 text-sm">
                  <strong className="font-semibold">Long-context price.</strong> {name} charges more once a call sends over {tokens(long.above_input_tokens)} tokens, and your largest call sends {tokens(biggest)}. That call costs {usd(long.input)} in and {usd(long.output)} out per 1M tokens instead of {usd(normalIn)} and {usd(normalOut)}.
                </p>
              );
            })}
          </section>

          <FeelTheWait latency={latency} agent={w.steps > 1} />

          <section>
            <h2 className="text-xl font-bold">Which lever to pull first</h2>
            <p className="mt-1 text-sm text-mute">Each row changes one thing. Run your eval before you keep it.</p>
            <DataTable label="Levers" head={["Change", "Per 1K", "Difference"]}>
              {result.levers.map((l) => (
                <tr key={l.name}>
                  <td>{l.name}</td>
                  <td className="num text-right">{usd(l.usd)}</td>
                  <td className={`num text-right ${l.change < -0.005 ? "text-accent" : l.change > 0.005 ? "text-warn" : "text-mute"}`}>{percent(l.change)}</td>
                </tr>
              ))}
            </DataTable>
          </section>

          <section>
            <h2 className="text-xl font-bold">The same workload on other models</h2>
            <p className="mt-1 text-sm text-mute">Assumes equal token counts and one model for every call. Tokenizers and reasoning lengths differ, so measure before you switch.</p>
            <DataTable label="Models" head={["Model", "Per 1K", "Per month", "p95"]}>
              {result.models.map((m) => (
                <tr key={m.name} className={m.name === w.model ? "bg-soft" : ""}>
                  <td className="whitespace-nowrap">
                    <a href={m.source} target="_blank" rel="noopener noreferrer" className="underline decoration-line underline-offset-4 hover:decoration-accent">{m.name}</a>
                    {m.cache_write_note && <span className="text-mute"> *</span>}
                    {isLong(m) && <span className="text-warn"> long-context</span>}
                  </td>
                  <td className="num text-right">{usd(m.usd)}</td>
                  <td className="num text-right">{usd((m.usd * monthly) / 1000)}</td>
                  <td className="num text-right">{duration(m.p95)}</td>
                </tr>
              ))}
            </DataTable>
            <p className="mt-3 text-sm text-mute">* Google starts charging 1.25 times the input price for cache writes on 12 January 2027.</p>
          </section>

          <section className="text-sm text-mute">
            <h2 className="text-xl font-bold text-ink">What is real and what is assumed</h2>
            <p className="mt-2">
              Prices are provider list prices from {pricing.snapshot_date}, linked in the table. Speed per model size and tool latency are planning estimates, not benchmarks of the named models. First-token time does not grow with prompt length here, so very long prompts will be slower than shown. p50 and p95 come from a seeded simulation of those estimates. The{" "}
              <a className="link" href={`${index.repo}/tree/main/blueprints/05_cost_latency_simulator`} target="_blank" rel="noopener noreferrer">Python version</a> gives the same results and is tested against this page.
            </p>
          </section>
        </div>
      </div>
    </>
  );
}

function Figure({ label, value }) {
  return (
    <div className="bg-panel p-4">
      <dt className="label">{label}</dt>
      <dd className="mt-1 font-display text-2xl font-bold">{value}</dd>
    </div>
  );
}

function Breakdown({ cost }) {
  const parts = [
    { name: "Input", value: cost.input_usd, color: "bg-accent" },
    { name: "Output", value: cost.output_usd, color: "bg-gold" },
    { name: "Reranking", value: cost.rerank_usd, color: "bg-mute" },
  ].filter((p) => p.value > 0);
  return (
    <div className="mt-4">
      <div className="flex h-3 gap-px overflow-hidden rounded-sm" aria-hidden="true">
        {parts.map((p) => <span key={p.name} className={p.color} style={{ width: `${(p.value / cost.total_usd) * 100}%` }} />)}
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-sm">
        {parts.map((p) => (
          <li key={p.name} className="flex items-center gap-2">
            <span className={`size-2.5 rounded-sm ${p.color}`} aria-hidden="true" />
            {p.name} <span className="num text-mute">{usd(p.value)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function DataTable({ label, head, children }) {
  return (
    <div className="table-scroll mt-4" tabIndex={0} role="region" aria-label={label}>
      <table>
        <thead>
          <tr>{head.map((h, i) => <th key={h} scope="col" className={i ? "!text-right" : ""}>{h}</th>)}</tr>
        </thead>
        <tbody className="[&_td]:!min-w-0">{children}</tbody>
      </table>
    </div>
  );
}

function Select({ label, value, onChange, children }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} className="field w-full">{children}</select>
    </label>
  );
}

function NumberField({ label, unit, hint, value, onChange, min, max, hard, step = 1 }) {
  const [draft, setDraft] = useState(null); // lets the box be empty while someone types
  const id = `f-${label.replace(/\W+/g, "-").toLowerCase()}`;
  const clamp = (n) => Math.min(hard, Math.max(min, Math.round(n)));
  return (
    <div>
      <div className="flex items-center justify-between gap-3">
        <label htmlFor={id} className="text-sm font-medium">{label}</label>
        <input
          id={id}
          type="number"
          inputMode="numeric"
          min={min}
          max={hard}
          value={draft ?? value}
          aria-describedby={hint ? `${id}-hint` : undefined}
          onChange={(e) => {
            setDraft(e.target.value);
            if (e.target.value !== "" && Number.isFinite(Number(e.target.value))) onChange(clamp(Number(e.target.value)));
          }}
          onBlur={() => setDraft(null)}
          className="field num w-28 shrink-0 text-right text-sm"
        />
      </div>
      {max && (
        <input type="range" min={min} max={max} step={step} value={Math.min(value, max)} onChange={(e) => onChange(clamp(Number(e.target.value)))} aria-label={`${label} slider`} aria-valuetext={`${value} ${unit}`} className="mt-1 h-8 w-full" />
      )}
      {hint && <p id={`${id}-hint`} className="text-xs text-mute">{hint}</p>}
    </div>
  );
}

function PercentField({ label, hint, value, onChange }) {
  return (
    <label className="block">
      <span className="flex justify-between text-sm font-medium">{label} <span className="num">{Math.round(value * 100)}%</span></span>
      <input type="range" min={0} max={100} step={1} value={Math.round(value * 100)} onChange={(e) => onChange(Number(e.target.value) / 100)} className="mt-1 h-8 w-full" />
      <span className="block text-xs text-mute">{hint}</span>
    </label>
  );
}

function Check({ label, hint, checked, onChange, disabled }) {
  return (
    <label className={`flex min-h-11 gap-3 ${disabled ? "" : "cursor-pointer"}`}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="mt-1 size-4 shrink-0" />
      <span>
        <span className={`block text-sm font-medium ${disabled ? "text-mute" : ""}`}>{label}</span>
        <span className="block text-xs text-mute">{hint}</span>
      </span>
    </label>
  );
}
