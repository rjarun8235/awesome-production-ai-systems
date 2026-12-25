import { ArrowRight, X, Zap } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import ModelThumb, { kindOf } from "../components/ModelThumb.jsx";
import { Caption, Steps } from "../components/Player.jsx";
import Stage from "../components/Stage.jsx";
import Transport from "../components/Transport.jsx";
import index from "../generated/index.json";
import { useMedia, useReducedMotion } from "../lib/env.js";
import { PATHS } from "../lib/paths.js";
import { usePlayback } from "../lib/playback.js";
import { guideHref } from "../lib/route.js";
import { TOOLS } from "../lib/search.js";
import { SYSTEM_SCENE } from "../scenes.js";

const { patterns } = index;
const byNumber = Object.fromEntries(patterns.map((p) => [p.number, p]));
const { scenarios } = SYSTEM_SCENE;
const describe = (id) => (byNumber[id] ? `${SYSTEM_SCENE.nodes[id].label}: about guide ${id}, ${byNumber[id].title}` : `${SYSTEM_SCENE.nodes[id].label}, back to the start`);

export default function Home({ dark }) {
  return (
    <>
      <SystemMap dark={dark} />
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <StartPaths dark={dark} />
        <AllGuides dark={dark} />
        <Tools />
      </div>
    </>
  );
}

function SystemMap({ dark }) {
  const [active, setActive] = useState(0);
  const [picked, setPicked] = useState(null);
  const [{ stage, ready }, setEngine] = useState({ stage: null, ready: false });
  const onStage = useCallback((engine, ok) => setEngine({ stage: engine, ready: ok }), []);
  const reduced = useReducedMotion();
  const wide = useMedia("(min-width: 1024px)");
  const scenario = scenarios[active];
  const player = usePlayback({ stage, steps: scenario.steps, ready, startPlaying: !reduced });
  const { index: at, ended, go, restart, pause } = player;
  const hero = useRef(null);
  const panel = wide && Boolean(picked);

  // The text lies over the model on wide screens, so the camera frames the part that stays free.
  useEffect(() => { stage?.setInsets(wide ? { top: 16, left: panel ? 40 : 385, right: panel ? 400 : 16, bottom: 170 } : { top: 0, left: 0, right: 0, bottom: 0 }); }, [stage, wide, panel]);
  // Stop when the model is out of sight.
  useEffect(() => {
    const seen = new IntersectionObserver(([e]) => { if (!e.isIntersecting) pause(); });
    seen.observe(hero.current);
    return () => seen.disconnect();
  }, [pause]);

  const choose = (i) => { setActive(i); setPicked(null); restart(); };
  const onNode = (id) => {
    if (id === "user") { setPicked(null); restart(); return; }
    pause();
    setPicked(id);
  };
  const next = scenarios[active + 1];
  const failure = byNumber[scenario.guide]?.failures.find((f) => f.mode === scenario.failure);

  return (
    <section ref={hero} aria-label="Interactive map" className="hero">
      <div className={`hero-intro ${panel ? "lg:hidden" : ""}`}>
        <h1 className="text-[1.75rem] font-bold leading-[1.1] sm:text-4xl lg:text-[2.75rem] lg:leading-[1.05]">Break a production AI system before it breaks you</h1>
        <p className="mt-3 max-w-[38ch] text-mute max-sm:hidden">Run a request through the model, then take something down. Every part opens one of 12 guides.</p>
        <div className="scenarios" role="group" aria-label="Scenario">
          {scenarios.map((s, i) => (
            <button key={s.id} type="button" aria-pressed={i === active} data-tone={i ? "bad" : "ok"} onClick={() => choose(i)} className="tab shrink-0">
              {i > 0 && <Zap size={14} aria-hidden="true" className="shrink-0" />} {s.title}
            </button>
          ))}
        </div>
      </div>
      <Stage scene={SYSTEM_SCENE} steps={scenario.steps} index={at} dark={dark} focus={picked} onStage={onStage} onNode={onNode} describe={describe} className="hero-stage" />
      <div className={`hero-controls ${panel ? "lg:!right-[25.5rem]" : ""}`}>
        <div className="flex flex-col gap-x-6 gap-y-2 sm:flex-row sm:items-start">
          <div className="min-h-[5rem] flex-1 sm:min-h-[3.75rem]"><Caption steps={scenario.steps} index={at} ended={ended} outcome={scenario.outcome} /></div>
          {ended && (failure || next) && (
            <div className="flex shrink-0 flex-wrap gap-2">
              {failure && <a href={guideHref(byNumber[scenario.guide].slug, failure.id)} className="btn">Read the fix</a>}
              {next && <button type="button" onClick={() => choose(active + 1)} className="btn btn-warn"><Zap size={14} aria-hidden="true" /> {active ? "Break it again" : "Now break it"}</button>}
            </div>
          )}
        </div>
        <Transport steps={scenario.steps} player={player} />
        <div className="lg:hidden"><Steps steps={scenario.steps} index={at} outcome={scenario.outcome} go={go} /></div>
      </div>
      {picked && <GuideSheet key={picked} pattern={byNumber[picked]} dark={dark} onClose={() => { setPicked(null); document.querySelector(`.node-label[aria-label^="${SYSTEM_SCENE.nodes[picked].label}:"]`)?.focus({ preventScroll: true }); }} />}
    </section>
  );
}

/** What a part of the map is about, with a way into its guide. */
function GuideSheet({ pattern, dark, onClose }) {
  const heading = useRef(null);
  useEffect(() => {
    heading.current.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <aside className="sheet" aria-labelledby="sheet-title">
      <div className="flex items-start gap-3">
        <ModelThumb kind={kindOf(pattern.number)} dark={dark} className="size-16" />
        <div className="min-w-0 flex-1 self-center">
          <p className="font-mono text-sm text-accent">{pattern.number}</p>
          <h2 id="sheet-title" ref={heading} tabIndex={-1} className="text-lg font-bold leading-snug outline-none">{pattern.title}</h2>
        </div>
        <button type="button" onClick={onClose} className="icon-btn -mr-2 -mt-1" aria-label="Close" title="Close"><X size={18} aria-hidden="true" /></button>
      </div>
      <p className="mt-3 first-letter:uppercase">{pattern.remember}</p>
      <h3 className="mt-5 text-sm font-semibold">What goes wrong</h3>
      <ul className="mt-1 divide-y divide-line">
        {pattern.failures.map((f) => (
          <li key={f.id}>
            <a href={guideHref(pattern.slug, f.id)} className="group flex min-h-11 items-center justify-between gap-3 py-2 text-sm">
              <span className="group-hover:text-accent">{f.mode}</span>
              <ArrowRight size={14} aria-hidden="true" className="shrink-0 text-mute group-hover:text-accent" />
            </a>
          </li>
        ))}
      </ul>
      <a href={guideHref(pattern.slug)} className="btn btn-primary mt-4 w-full">Open the guide <span className="font-normal opacity-80">{pattern.minutes} min</span></a>
    </aside>
  );
}

function StartPaths({ dark }) {
  const [id, setId] = useState(PATHS[0].id);
  const path = PATHS.find((p) => p.id === id);
  return (
    <section className="pt-14 sm:pt-20" aria-labelledby="paths">
      <h2 id="paths" className="h-section">Where do you want to start?</h2>
      <div className="mt-6 grid gap-x-12 gap-y-6 lg:grid-cols-[20rem_minmax(0,1fr)]">
        <div className="flex flex-col" role="group" aria-label="Your goal">
          {PATHS.map((p) => (
            <button key={p.id} type="button" aria-pressed={p.id === id} onClick={() => setId(p.id)} className={`min-h-12 border-l-2 px-4 py-2.5 text-left font-medium transition-colors ${p.id === id ? "border-accent bg-soft/60 text-ink" : "border-line text-mute hover:text-ink"}`}>
              {p.title}
            </button>
          ))}
        </div>
        <ol aria-live="polite" aria-label={path.title} className="self-start divide-y divide-line border-y border-line">
          {path.steps.map(([number, why]) => {
            const p = byNumber[number];
            return (
              <li key={number}>
                <a href={guideHref(p.slug)} className="group flex items-center gap-4 py-2 sm:gap-5">
                  <ModelThumb kind={kindOf(number)} dark={dark} className="size-16 sm:size-20" />
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold group-hover:text-accent">{p.title}</span>
                    <span className="mt-0.5 block text-mute">{why}</span>
                  </span>
                  <span className="num shrink-0 text-sm text-mute max-sm:hidden">{p.minutes} min</span>
                </a>
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}

function AllGuides({ dark }) {
  return (
    <section className="pt-16 sm:pt-24" aria-labelledby="all">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6">
        <h2 id="all" className="h-section">All 12 guides</h2>
        <a href="#/patterns" className="link flex min-h-11 items-center text-sm">Search and filter</a>
      </div>
      <ul className="mt-4 grid grid-cols-2 gap-x-3 gap-y-6 sm:grid-cols-3 lg:grid-cols-4 lg:gap-x-6">
        {patterns.map((p) => (
          <li key={p.slug}>
            <a href={guideHref(p.slug)} className="group block h-full">
              <span className="flex aspect-[4/3] items-center justify-center rounded-lg bg-soft/50 transition-colors group-hover:bg-soft"><ModelThumb kind={kindOf(p.number)} dark={dark} className="h-full w-auto" /></span>
              <span className="mt-2.5 block font-semibold leading-snug group-hover:text-accent"><span className="font-mono text-sm font-normal text-mute">{p.number}</span> {p.title}</span>
              <span className="mt-1 block text-sm text-mute">{p.problem}</span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Tools() {
  return (
    <section className="py-16 sm:py-24" aria-labelledby="tools">
      <h2 id="tools" className="h-section">Tools for the design review</h2>
      <ul className="mt-4 grid border-t border-line sm:grid-cols-2 sm:gap-x-10">
        {TOOLS.map((t) => (
          <li key={t.href} className="border-b border-line">
            <a href={t.href} className="group flex min-h-16 items-center justify-between gap-4 py-3">
              <span><span className="block font-semibold group-hover:text-accent">{t.title}</span><span className="block text-sm text-mute">{t.detail}</span></span>
              <ArrowRight size={18} aria-hidden="true" className="shrink-0 text-mute group-hover:text-accent" />
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
