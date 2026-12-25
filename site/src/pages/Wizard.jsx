import { ArrowLeft, ArrowRight, RotateCcw } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import decision from "../generated/decision.json";
import index from "../generated/index.json";
import { hasWebGL, useReducedMotion } from "../lib/env.js";
import { guideHref } from "../lib/route.js";
import { EXAMPLES, OPTION_DETAILS, RULES_QUESTION, score } from "../lib/wizard.js";

const blank = () => decision.questions.map(() => null);
const signed = (n) => (n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : "0");
const KINDS = ["model", "queue", "shelf", "wheel", "agent", "team"]; // in the order of decision.options

export default function Wizard({ dark }) {
  const [answers, setAnswers] = useState(blank);
  const [at, setAt] = useState(0); // equal to the number of questions when the result is shown
  const result = useMemo(() => score(decision, answers), [answers]);
  const total = answers.length;
  const finished = at >= total;

  const answer = (value) => {
    const next = answers.map((a, j) => (at === j ? value : a));
    setAnswers(next);
    if (at === RULES_QUESTION && value) { setAt(total); return; }
    const open = [...next.keys()].filter((i) => next[i] === null);
    setAt(open.find((i) => i > at) ?? open[0] ?? total);
  };
  const example = (e) => { setAnswers(decision.questions.map((_, i) => e.yes.includes(i))); setAt(total); };
  const restart = () => { setAnswers(blank()); setAt(0); };

  return (
    <>
      <h1 className="h-page">Which architecture should you start with?</h1>
      <p className="mt-3 max-w-2xl text-mute">
        Up to ten questions, scored in your browser. The first one can end it: some problems need no AI. The weights come from the <a href="#/decision-matrix" className="link">decision matrix</a>, so you can argue with them.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-x-4 text-sm">
        <span className="text-mute">Fill in an example</span>
        {EXAMPLES.map((e) => <button key={e.name} type="button" onClick={() => example(e)} className="link min-h-11 text-left">{e.name}</button>)}
      </div>

      <div className="mt-6 grid items-start gap-x-10 gap-y-8 lg:grid-cols-2">
        <div className="lg:sticky lg:top-20"><Scores result={result} dark={dark} /></div>
        <div className="max-lg:order-first">
          <Progress answers={answers} at={at} setAt={setAt} />
          {finished ? <Result result={result} total={total} /> : <Question key={at} number={at} answers={answers} answer={answer} back={() => setAt(at - 1)} />}
          <div className="mt-3 flex items-center justify-between text-sm text-mute">
            <p role="status">{result.answered} of {total} answered</p>
            <button type="button" onClick={restart} disabled={result.answered === 0} className="inline-flex min-h-11 items-center gap-2 hover:text-ink disabled:opacity-50">
              <RotateCcw size={14} aria-hidden="true" /> Start again
            </button>
          </div>
        </div>
      </div>
    </>
  );
}

function Progress({ answers, at, setAt }) {
  return (
    <ol className="flex" aria-label="Questions">
      {answers.map((a, i) => (
        <li key={i} className="flex-1">
          <button type="button" onClick={() => setAt(i)} aria-current={i === at ? "step" : undefined} aria-label={`Question ${i + 1}: ${a === null ? "not answered" : a ? "yes" : "no"}`} className="segment" data-state={a === null ? "todo" : "done"}>
            <span className={`track ${i === at ? "outline outline-2 outline-offset-2 outline-accent" : ""}`}><span className="fill" /></span>
          </button>
        </li>
      ))}
    </ol>
  );
}

function Question({ number, answers, answer, back }) {
  const heading = useRef(null);
  const mounted = useRef(answers.some((a) => a !== null));
  // Each answer brings a new question, so the keyboard and the screen reader go with it.
  useEffect(() => { if (mounted.current) heading.current.focus({ preventScroll: true }); }, []);
  const { text, points } = decision.questions[number];
  const gate = number === RULES_QUESTION;
  const moves = decision.options.map((name, i) => [name, points[i]]).filter(([, p]) => p !== 0);
  return (
    <div className="mt-2 rounded-lg border border-line bg-panel p-5 sm:p-7">
      <p className="label">Question {number + 1} of {answers.length}</p>
      <h2 ref={heading} tabIndex={-1} className="mt-2 min-h-[5.5rem] text-xl font-bold leading-snug outline-none sm:min-h-[6.5rem] sm:text-2xl sm:leading-snug">{text}</h2>
      <div className="mt-4 grid grid-cols-2 gap-3">
        {[["Yes", true], ["No", false]].map(([label, value]) => (
          <button key={label} type="button" aria-pressed={answers[number] === value} onClick={() => answer(value)} className={`btn min-h-14 text-base ${answers[number] === value ? "!border-accent !bg-soft" : ""}`}>{label}</button>
        ))}
      </div>
      <p className="mt-4 text-sm text-mute">{gate ? "Yes ends the wizard here. Not sure? Answer no and keep going." : "Not sure? Answer no. The simpler design wins until something proves otherwise."}</p>
      {!gate && <details className="mt-2 text-sm">
        <summary className="inline-flex min-h-11 cursor-pointer items-center text-mute underline decoration-line underline-offset-4 hover:text-ink">What a yes changes</summary>
        <ul className="flex flex-wrap gap-x-5 gap-y-1 pb-1">
          {moves.map(([name, p]) => <li key={name}>{name} <span className={`num font-mono ${p > 0 ? "text-accent" : "text-warn"}`}>{signed(p)}</span></li>)}
        </ul>
      </details>}
      {number > 0 && <button type="button" onClick={back} className="mt-1 inline-flex min-h-11 items-center gap-1.5 text-sm text-mute hover:text-ink"><ArrowLeft size={14} aria-hidden="true" /> Previous question</button>}
    </div>
  );
}

/** The six designs that use a model on plinths. Without WebGL the same scores are bars. */
function Scores({ result, dark }) {
  const host = useRef(null);
  const podium = useRef(null);
  const theme = useRef(dark);
  theme.current = dark;
  const reduced = useReducedMotion();
  const [flat, setFlat] = useState(() => !hasWebGL());
  const points = result.totals.map((t) => t.points);
  const low = Math.min(0, ...points);
  const high = Math.max(4, ...points);
  const heights = points.map((p) => (result.answered ? (p - low) / (high - low) : 0));
  const best = result.answered ? result.best.col : -1; // -1 lights none, also for plain code
  const latest = useRef(null);
  latest.current = [heights, best];

  useEffect(() => {
    if (flat) return undefined;
    let live = true;
    import("../three/podium.js").then(({ Podium }) => {
      if (!live) return;
      podium.current = new Podium(host.current, KINDS, { dark: theme.current, reduced });
      podium.current.set(...latest.current);
    }).catch(() => live && setFlat(true));
    return () => { live = false; podium.current?.dispose(); podium.current = null; };
  }, [flat, reduced]);
  useEffect(() => { podium.current?.setTheme(dark); }, [dark]);
  useEffect(() => { podium.current?.set(...latest.current); }, [result]);

  if (flat) return <div className="rounded-lg border border-line bg-panel p-5"><h2 className="text-base font-semibold">Scores</h2><Bars totals={result.totals} best={result.best} /></div>;
  return (
    <div>
      <div ref={host} className="relative h-56 sm:h-72 lg:h-[24rem]" />
      <ul className="grid grid-cols-6 text-center" aria-label="Scores">
        {result.totals.map((t) => (
          <li key={t.name} className={`text-xs leading-tight sm:text-sm ${t.col === best ? "font-semibold text-accent" : "text-mute"}`}>
            {t.name}<span className="num mt-1 block font-mono text-base sm:text-lg">{result.answered ? signed(t.points) : "0"}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Result({ result, total }) {
  const heading = useRef(null);
  useEffect(() => { heading.current.focus({ preventScroll: true }); }, []);
  const { best } = result;
  const details = OPTION_DETAILS[best.name];
  const costs = decision.costs.filter((c) => details.cost.includes(c.approach));
  const exits = decision.exits.filter((e) => e.at === details.exit);
  const guide = index.patterns.find((p) => p.slug === details.guide);
  const agentic = best.name.endsWith("agent");
  const done = result.rules || result.answered === total;

  return (
    <div className="mt-2 rounded-lg border border-line bg-panel p-5 sm:p-7">
      <p className="label">{done ? "Your starting point" : `Leading after ${result.answered} of ${total}`}</p>
      <h2 ref={heading} tabIndex={-1} className="mt-1 text-2xl font-bold outline-none sm:text-3xl">{details.verb}</h2>
      {result.tiedWith.length > 0 && <p className="mt-1 text-sm text-mute">Tied with {result.tiedWith.join(" and ")}. The simpler design goes first.</p>}

      {result.rules && <p className="mt-4 text-sm text-mute">You said rules, a query or a form would handle almost every case. That design needs no tokens and no eval set, and you can test every branch.</p>}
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
              <dd className="num">{result.rules ? `${c.cost}. Answers in ${c.latency.toLowerCase()}` : `${c.cost} per 1K requests. p50 / p95: ${c.latency}`}</dd>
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
        {guide ? (
          <>
            <a href={guideHref(guide.slug)} className="btn btn-primary">{guide.title} <ArrowRight size={14} aria-hidden="true" /></a>
            <a href="#/calculator" className="btn">Price it</a>
          </>
        ) : <a href="#/decision-matrix" className="btn btn-primary">See when that changes <ArrowRight size={14} aria-hidden="true" /></a>}
      </div>
    </div>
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
