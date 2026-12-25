import { Play, Square } from "lucide-react";
import { useEffect, useState } from "react";
import { duration } from "../lib/format.js";

const REPLY = "Your refund was approved this morning. The money goes back to the card you paid with, and it usually arrives within a few working days. If it has not arrived by then, reply here with the order number and a person will look at it.".split(" ");

/** Plays the simulated latency in real time, because 5 seconds reads shorter than it feels. */
export default function FeelTheWait({ latency, agent }) {
  const [run, setRun] = useState(null); // { first, total, name }
  const [now, setNow] = useState(0);
  const { p50_ms: p50, p95_ms: p95, first_token_p50_ms: f50, first_token_p95_ms: f95 } = latency;

  useEffect(() => { setRun(null); }, [p50, p95]);
  useEffect(() => {
    if (!run) return undefined;
    const start = performance.now();
    let raf = requestAnimationFrame(function tick() {
      const t = Math.min(run.total, performance.now() - start);
      setNow(t);
      if (t < run.total) raf = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(raf);
  }, [run]);

  const start = (name, first, total) => { setNow(0); setRun({ name, first: Math.min(first, total), total }); };
  const done = run && now >= run.total;
  const words = !run || now < run.first ? 0 : done ? REPLY.length : Math.ceil(((now - run.first) / Math.max(1, run.total - run.first)) * REPLY.length);

  return (
    <section aria-labelledby="feel">
      <h2 id="feel" className="text-xl font-bold">Feel this wait</h2>
      <p className="mt-1 text-sm text-mute">Watch an answer arrive in real time, at the speed calculated above.{agent && " An agent works silently until its last call, unless you show its progress."}</p>
      <div className="mt-4 rounded-lg border border-line bg-panel p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" onClick={() => start("p50", f50, p50)} className="btn"><Play size={14} aria-hidden="true" /> Typical, {duration(p50)}</button>
          <button type="button" onClick={() => start("p95", f95, p95)} className="btn"><Play size={14} aria-hidden="true" /> 1 in 20, {duration(p95)}</button>
          {run && !done && <button type="button" onClick={() => setRun(null)} className="btn"><Square size={12} aria-hidden="true" fill="currentColor" /> Stop</button>}
          <p className="num ml-auto font-mono text-lg" aria-hidden="true">{run ? (now / 1000).toFixed(1) : "0.0"} s</p>
        </div>
        <div className="mt-4 min-h-[8.5rem] border-t border-line pt-4 sm:min-h-[6.5rem]">
          {!run && <p className="text-mute">Choose a speed, then try not to look away.</p>}
          {run && words === 0 && <p className="flex h-6 items-center gap-1.5" aria-hidden="true">{[0, 1, 2].map((i) => <span key={i} className="size-2 animate-pulse rounded-full bg-mute motion-reduce:animate-none" style={{ animationDelay: `${i * 200}ms` }} />)}</p>}
          {words > 0 && <p aria-hidden={!done}>{REPLY.slice(0, words).join(" ")}</p>}
          <p role="status" className={done ? "mt-2 text-sm text-mute" : "sr-only"}>
            {done ? `First word after ${duration(run.first)}, finished after ${duration(run.total)}.` : run ? "Waiting for the answer" : ""}
          </p>
        </div>
      </div>
    </section>
  );
}
