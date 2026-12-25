import { Search, X } from "lucide-react";
import { useMemo } from "react";
import ModelThumb, { kindOf } from "../components/ModelThumb.jsx";
import index from "../generated/index.json";
import { guideHref } from "../lib/route.js";
import { searchPatterns, searchPostmortems } from "../lib/search.js";

const { patterns, postmortems, layers } = index;
const EXAMPLES = ["retry storm", "stale index", "prompt injection", "runaway agent", "dead air"];
const failureCount = patterns.reduce((n, p) => n + p.failures.length, 0);

export default function Guides({ dark, query, setQuery, layer, setLayer }) {
  const results = useMemo(() => searchPatterns(patterns, query, layer), [query, layer]);
  const incidents = useMemo(() => (layer ? [] : searchPostmortems(postmortems, query)), [query, layer]);
  const searching = query.trim() !== "";

  return (
    <>
      <h1 className="h-page">What is going wrong, or what could?</h1>
      <p className="mt-3 max-w-2xl text-mute">
        {patterns.length} guides, {failureCount} failure modes and {postmortems.length} postmortems for AI systems in production. Search by symptom, or pick a layer of the stack.
      </p>

      <div className="relative mt-6">
        <Search size={18} aria-hidden="true" className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-mute" />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Search guides and failure modes"
          placeholder="Search by symptom"
          className="h-14 w-full rounded-md border border-line bg-panel pl-12 pr-12 text-base placeholder:text-mute [&::-webkit-search-cancel-button]:hidden"
        />
        {searching && (
          <button type="button" onClick={() => setQuery("")} aria-label="Clear search" title="Clear search" className="absolute right-1.5 top-1.5 flex size-11 items-center justify-center text-mute hover:text-ink">
            <X size={18} aria-hidden="true" />
          </button>
        )}
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-x-4 text-sm">
        <span className="text-mute">Try</span>
        {EXAMPLES.map((e) => (
          <button key={e} type="button" onClick={() => setQuery(e)} className="link min-h-11">
            {e}
          </button>
        ))}
      </div>

      <div className="mt-6 grid gap-8 lg:grid-cols-[15rem_minmax(0,1fr)]">
        <StackFilter layer={layer} setLayer={setLayer} />
        <div>
          <p role="status" className="label mb-3">
            {results.length} of {patterns.length} guides
          </p>
          {results.length === 0 && (
            <div className="rounded-md border border-line bg-panel p-6">
              <p className="font-medium">No guide matches “{query}”{layer ? " in this layer" : ""}.</p>
              <p className="mt-1 text-mute">Try one word for the symptom, such as “timeout” or “cost”.</p>
              <button type="button" onClick={() => { setQuery(""); setLayer(""); }} className="btn mt-4">Show all guides</button>
            </div>
          )}
          <ul className="grid gap-4 md:grid-cols-2">
            {results.map(({ pattern, match }) => (
              <li key={pattern.slug}>
                <GuideCard pattern={pattern} match={match} dark={dark} />
              </li>
            ))}
          </ul>
          {incidents.length > 0 && (
            <section className="mt-10">
              <h2 className="text-base font-semibold">Postmortems that mention this</h2>
              <ul className="mt-3 divide-y divide-line rounded-md border border-line bg-panel">
                {incidents.map((pm) => (
                  <li key={pm.id}>
                    <a href={`#/postmortems/${pm.anchor}`} className="group block px-4 py-3">
                      <span className="font-medium group-hover:text-accent"><span className="font-mono text-sm text-mute">{pm.id}</span> {pm.title}</span>
                      <span className="mt-1 block text-sm text-mute">{pm.impact}</span>
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {!searching && !layer && (
            <p className="mt-8 text-mute">
              Reading for a design review? Start with the <a className="link" href="#/postmortems">ten postmortems</a>. Choosing an architecture? See the <a className="link" href="#/decision-matrix">decision matrix</a>.
            </p>
          )}
        </div>
      </div>
    </>
  );
}

/** The stack map from the README, as a filter. */
function StackFilter({ layer, setLayer }) {
  return (
    <div>
      <label className="block lg:hidden">
        <span className="label mb-1 block">Layer of the stack</span>
        <select value={layer} onChange={(e) => setLayer(e.target.value)} className="field w-full">
          <option value="">All layers</option>
          {layers.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
      </label>
      <div className="hidden lg:block" role="group" aria-label="Filter by layer of the stack">
        <p className="label mb-3">Layer of the stack</p>
        <div className="overflow-hidden rounded-md border border-line bg-panel">
          {[{ id: "", name: "All layers", patterns: [] }, ...layers].map((l) => {
            const active = layer === l.id;
            return (
              <button
                key={l.id}
                type="button"
                aria-pressed={active}
                onClick={() => setLayer(active ? "" : l.id)}
                className={`flex min-h-11 w-full items-center justify-between gap-2 border-b border-line px-3 text-left text-sm last:border-b-0 ${active ? "bg-soft font-medium text-ink" : "text-mute hover:bg-soft/50 hover:text-ink"}`}
              >
                <span>{l.name}</span>
                <span className="whitespace-nowrap font-mono text-xs">{l.patterns.join(" ")}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function GuideCard({ pattern, match, dark }) {
  return (
    <a href={guideHref(pattern.slug)} className="group flex h-full flex-col rounded-lg border border-line bg-panel p-4 transition-colors hover:border-accent sm:p-5">
      <div className="flex items-center gap-4">
        <ModelThumb kind={kindOf(pattern.number)} dark={dark} className="-ml-1 size-20" />
        <div className="min-w-0 flex-1">
          <p className="flex justify-between text-sm text-mute"><span className="font-mono text-accent">{pattern.number}</span> <span className="num">{pattern.minutes} min</span></p>
          <h2 className="mt-0.5 text-lg font-bold leading-snug group-hover:text-accent">{pattern.title}</h2>
        </div>
      </div>
      <p className="mt-3">{pattern.problem}</p>
      {match ? (
        <p className="mt-3 rounded bg-warn-soft px-3 py-2 text-sm">
          <span className="font-medium text-warn">{match.mode}.</span> {match.symptom}
        </p>
      ) : (
        <p className="mt-3 text-sm text-mute first-letter:uppercase">{pattern.remember}</p>
      )}
      <dl className="mt-auto pt-4 text-sm">
        <dt className="label">Latency and cost lever</dt>
        <dd className="mt-0.5">{pattern.lever}</dd>
      </dl>
    </a>
  );
}
