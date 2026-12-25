import { ArrowRight, RotateCcw } from "lucide-react";
import { useMemo, useState } from "react";
import decision from "../generated/decision.json";
import index from "../generated/index.json";
import { guideHref } from "../lib/route.js";
import { EXAMPLES, OPTION_DETAILS, score } from "../lib/wizard.js";

const blank = () => decision.questions.map(() => null);
const signed = (n) => (n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : "0");

export default function Wizard() {
  const [answers, setAnswers] = useState(blank);
  const result = useMemo(() => score(decision, answers), [answers]);
  const answer = (i, value) => setAnswers(answers.map((a, j) => (i === j ? value : a)));

  return (
    <>
      <h1 className="text-xl font-semibold">Which architecture should you start with?</h1>
      <p className="mt-2 max-w-2xl text-mute">
        Eight questions, scored in your browser. The weights come from the <a href="#/decision-matrix" className="text-accent underline underline-offset-2">decision matrix</a>, so you can argue with them.
      </p>
      <div className="mt-4 flex flex-wrap items-center gap-x-4 text-sm">
        <span className="text-mute">Fill in an example</span>
        {EXAMPLES.map((e) => (
          <button key={e.name} type="button" onClick={() => setAnswers(decision.questions.map((_, i) => e.yes.includes(i)))} className="min-h-11 text-left text-accent underline decoration-accent/40 underline-offset-4 hover:decoration-accent">
            {e.name}
          </button>
        ))}
      </div>

      <div className="mt-6 grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <div>
          <ol className="divide-y divide-line rounded-md border border-line bg-panel">
            {decision.questions.map((q, i) => (
              <li key={q.text}>
                <fieldset className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-3">
                  <legend className="sr-only">{q.text}</legend>
                  <p aria-hidden="true" className="min-w-0 flex-1 basis-60">{q.text}</p>
                  <div className="flex shrink-0">
                    {[["Yes", true], ["No", false]].map(([label, value]) => {
                      const checked = answers[i] === value;
                      return (
                        <label key={label} className={`flex h-11 w-16 cursor-pointer items-center justify-center border text-sm first:rounded-l last:-ml-px last:rounded-r has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent ${checked ? "z-10 border-accent bg-soft font-medium text-ink" : "border-line text-mute hover:text-ink"}`}>
                          <input type="radio" name={`q${i}`} checked={checked} onChange={() => answer(i, value)} className="sr-only" />
                          {label}
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
              </li>
            ))}
          </ol>
          <div className="mt-2 flex items-center justify-between text-sm text-mute">
            <p role="status">{result.answered} of {answers.length} answered</p>
            <button type="button" onClick={() => setAnswers(blank())} disabled={result.answered === 0} className="inline-flex min-h-11 items-center gap-2 hover:text-ink disabled:opacity-50">
              <RotateCcw size={14} aria-hidden="true" /> Start again
            </button>
          </div>
        </div>
        <Result result={result} total={answers.length} />
      </div>
    </>
  );
}

function Result({ result, total }) {
  if (result.answered === 0) {
    return (
      <aside className="rounded-md border border-line bg-panel p-5 lg:sticky lg:top-20">
        <h2 className="font-semibold">Your starting point appears here</h2>
        <p className="mt-2 text-mute">Answer the first question. If you are not sure, answer no: the simpler design wins until something proves otherwise.</p>
      </aside>
    );
  }
  const { best } = result;
  const details = OPTION_DETAILS[best.name];
  const costs = decision.costs.filter((c) => details.cost.includes(c.approach));
  const exits = decision.exits.filter((e) => e.at === details.exit);
  const guide = index.patterns.find((p) => p.slug === details.guide);
  const agentic = best.name.endsWith("agent");
  const done = result.answered === total;

  return (
    <aside className="rounded-md border border-line bg-panel p-5 lg:sticky lg:top-20" aria-live="polite">
      <p className="label">{done ? "Your starting point" : `Leading after ${result.answered} of ${total}`}</p>
      <h2 className="mt-1 text-lg font-semibold">{details.verb}</h2>
      {result.tiedWith.length > 0 && <p className="mt-1 text-sm text-mute">Tied with {result.tiedWith.join(" and ")}. The simpler design goes first.</p>}

      <Bars totals={result.totals} best={best} />

      {result.reasons.length > 0 && (
        <div className="mt-5">
          <h3 className="text-sm font-semibold">Why</h3>
          <ul className="mt-2 space-y-1.5 text-sm">
            {result.reasons.map((r) => (
              <li key={r.text} className="flex gap-3">
                <span className={`num w-6 shrink-0 text-right font-mono ${r.points > 0 ? "text-accent" : "text-warn"}`}>{signed(r.points)}</span>
                <span className="text-mute">{r.text}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-5">
        <h3 className="text-sm font-semibold">What it costs</h3>
        <dl className="mt-2 space-y-2 text-sm">
          {costs.map((c) => (
            <div key={c.approach}>
              <dt className="text-mute">{c.approach}</dt>
              <dd className="num">{c.cost} per 1K requests. p50 / p95: {c.latency}</dd>
            </div>
          ))}
        </dl>
      </div>

      {(result.noEval || agentic) && (
        <div className="mt-5 rounded bg-warn-soft p-3 text-sm">
          <p className="font-medium text-warn">Before you build</p>
          {result.noEval && best.name !== "Prompting" && <p className="mt-1">Build a golden set first. Without it you cannot tell whether this design helped. <a className="underline underline-offset-2" href={guideHref("05-evals-and-regression-ci")}>Guide 05</a></p>}
          {result.noEval && best.name === "Prompting" && <p className="mt-1">Collect a golden set while you prompt. You need it to justify anything bigger. <a className="underline underline-offset-2" href={guideHref("05-evals-and-regression-ci")}>Guide 05</a></p>}
          {agentic && <p className="mt-1">Put limits and approvals in code before any tool can write. <a className="underline underline-offset-2" href={guideHref("06-guardrails-and-security")}>Guide 06</a></p>}
        </div>
      )}

      <div className="mt-5">
        <h3 className="text-sm font-semibold">Move on only when</h3>
        <ul className="mt-2 space-y-2 text-sm text-mute">
          {exits.map((e) => <li key={e.until}>{e.until}. <span className="text-ink">Then: {e.next}.</span></li>)}
        </ul>
      </div>

      <div className="mt-6 flex flex-wrap gap-3">
        <a href={guideHref(guide.slug)} className="btn btn-primary">{guide.title} <ArrowRight size={14} aria-hidden="true" /></a>
        <a href="#/calculator" className="btn">Price it</a>
      </div>
    </aside>
  );
}

/** Scores can be negative, so bars grow left and right from a shared zero line. */
function Bars({ totals, best }) {
  const low = Math.min(0, ...totals.map((t) => t.points));
  const high = Math.max(4, ...totals.map((t) => t.points));
  const at = (v) => ((v - low) / (high - low)) * 100;
  return (
    <ul className="mt-4 space-y-2 text-sm">
      {totals.map((t) => (
        <li key={t.name} className="grid grid-cols-[6.5rem_minmax(0,1fr)_2rem] items-center gap-3">
          <span className={t.name === best.name ? "font-medium" : "text-mute"}>{t.name}</span>
          <span className="relative h-3" aria-hidden="true">
            <span className="absolute inset-y-0 w-px bg-line" style={{ left: `${at(0)}%` }} />
            <span
              className={`absolute inset-y-0 rounded-sm transition-all motion-reduce:transition-none ${t.name === best.name ? "bg-accent" : "bg-mute/40"}`}
              style={{ left: `${at(Math.min(0, t.points))}%`, width: `${at(Math.max(0, t.points)) - at(Math.min(0, t.points))}%` }}
            />
          </span>
          <span className="num text-right font-mono">{signed(t.points)}</span>
        </li>
      ))}
    </ul>
  );
}
