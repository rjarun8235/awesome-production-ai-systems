import { AlertTriangle, ShieldCheck, Zap } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { clockFor, outcomeOf, stateAt, stepsOf } from "../lib/flow.js";
import { duration } from "../lib/format.js";
import { usePlayback } from "../lib/playback.js";
import Stage from "./Stage.jsx";
import Transport from "./Transport.jsx";

/** Which step shows a part: the next one that uses it, or else the first. */
export function stepFor(steps, id, index) {
  const uses = (s) => [s.to ?? []].flat().includes(id);
  const next = steps.findIndex((s, i) => i > index && uses(s));
  return next >= 0 ? next : steps.findIndex(uses);
}

/** The line under the model: what is happening now, or how it ended. */
export function Caption({ steps, index, ended, outcome }) {
  const step = steps[index];
  return (
    <div aria-live="polite" aria-atomic="true" className="caption" data-tone={step.bad ? "bad" : "ok"}>
      <p key={index} className="caption-line">{step.say}</p>
      {ended && <p className="caption-line mt-1.5 font-semibold text-ink">{outcome}</p>}
    </div>
  );
}

export function Clock({ steps, numbers, index }) {
  const clock = useMemo(() => clockFor(steps, numbers), [steps, numbers]);
  if (!clock.some((c) => c.elapsed !== null)) return null;
  const { elapsed, added } = clock[index];
  return (
    <p className="num min-w-[3.5rem] shrink-0 text-right font-mono text-sm leading-tight" title="Typical time so far, from the p50 column below">
      {elapsed !== null && (
        <>
          <span className="block font-medium">{duration(elapsed)}</span>
          <span className="block text-xs text-mute">{added > 0 ? `+${duration(added)}` : "p50"}</span>
        </>
      )}
    </p>
  );
}

export function Steps({ steps, index, outcome, go }) {
  return (
    <details className="group/text text-sm">
      <summary className="inline-flex min-h-11 cursor-pointer items-center text-mute underline decoration-line underline-offset-4 hover:text-ink">Read as text</summary>
      <ol className="mb-3 mt-1 space-y-1">
        {steps.map((s, i) => (
          <li key={i}>
            <button type="button" onClick={() => go(i)} aria-current={i === index ? "step" : undefined} className={`flex w-full gap-3 rounded px-2 py-2 text-left hover:bg-soft/60 ${i === index ? "bg-soft" : ""}`}>
              <span className={`num w-4 shrink-0 text-right font-mono ${s.bad ? "text-warn" : "text-mute"}`}>{i + 1}</span>
              <span>{s.say}</span>
            </button>
          </li>
        ))}
        <li className="px-2 py-2 pl-9 font-semibold">{outcome}</li>
      </ol>
    </details>
  );
}

/** The model of one guide: run a request, break it, then run it with the fix. */
export default function Player({ scene, numbers, dark, mode, setMode }) {
  const [{ stage, ready }, setEngine] = useState({ stage: null, ready: false });
  const onStage = useCallback((engine, ok) => setEngine({ stage: engine, ready: ok }), []);
  const broken = mode !== "normal";
  const scenario = broken ? scene.failure : scene.normal;
  const steps = stepsOf(scenario, mode === "fixed");
  const outcome = outcomeOf(scenario, mode === "fixed");
  const player = usePlayback({ stage, steps, ready });
  const { index, ended, go, restart } = player;

  const choose = (next) => { setMode(next); restart(); };
  // Another part of the page can ask for the failure ("Watch it happen").
  const [asked, setAsked] = useState(mode);
  useEffect(() => { if (asked !== mode) { setAsked(mode); restart(); } }, [asked, mode, restart]);

  const { states } = useMemo(() => stateAt(steps, index), [steps, index]);
  const describe = (id) => {
    const at = stepFor(steps, id, index);
    const state = states[id] === "down" ? ", down" : "";
    return at < 0 ? `${scene.nodes[id].label}${state}, not used in this run` : `${scene.nodes[id].label}${state}, go to step ${at + 1}`;
  };
  const onNode = (id) => { const at = stepFor(steps, id, index); if (at >= 0) go(at); };

  return (
    <section id="watch" aria-label="Interactive model" className="player">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 p-2 sm:p-3">
        <div className="flex max-w-full gap-1" role="group" aria-label="Scenario">
          <button type="button" className="tab" aria-pressed={!broken} onClick={() => choose("normal")}>Normal run</button>
          <button type="button" className="tab" data-tone="bad" aria-pressed={broken} onClick={() => choose("broken")}>
            <Zap size={14} aria-hidden="true" className="shrink-0" /> <span>{scene.failure.title}</span>
          </button>
        </div>
        {broken && (
          <div className="switch" role="group" aria-label="Version">
            <button type="button" aria-pressed={mode === "broken"} data-tone="bad" onClick={() => choose("broken")}><AlertTriangle size={14} aria-hidden="true" /> Without the fix</button>
            <button type="button" aria-pressed={mode === "fixed"} onClick={() => choose("fixed")}><ShieldCheck size={14} aria-hidden="true" /> With the fix</button>
          </div>
        )}
      </div>
      <Stage scene={scene} steps={steps} index={index} dark={dark} onStage={onStage} onNode={onNode} describe={describe} className="h-[min(56svh,26rem)] lg:h-[29rem]" />
      <div className="border-t border-line bg-panel px-3 pb-1 pt-3 sm:px-5 sm:pt-4">
        <div className="flex flex-col gap-x-6 gap-y-2 sm:flex-row sm:items-start">
          <div className="min-h-[5.25rem] flex-1 sm:min-h-[4.75rem]"><Caption steps={steps} index={index} ended={ended} outcome={outcome} /></div>
          {ended && mode !== "fixed" && (
            <button type="button" onClick={() => choose(mode === "normal" ? "broken" : "fixed")} className={`btn shrink-0 ${mode === "normal" ? "btn-warn" : "btn-primary"}`}>
              {mode === "normal" ? <><Zap size={14} aria-hidden="true" /> Now break it</> : <><ShieldCheck size={14} aria-hidden="true" /> Run it with the fix</>}
            </button>
          )}
        </div>
        <Transport steps={steps} player={player} clock={<Clock steps={steps} numbers={numbers} index={index} />} />
        <Steps steps={steps} index={index} outcome={outcome} go={go} />
      </div>
    </section>
  );
}
