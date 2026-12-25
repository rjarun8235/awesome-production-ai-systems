/** The p50 and p95 table of a guide, drawn to scale. Values without a duration stay as text. */
export default function LatencyBars({ rows }) {
  const timed = rows.filter((r) => r.p50ms !== null && r.p95ms !== null);
  const values = timed.flatMap((r) => [r.p50ms, r.p95ms]).filter((v) => v > 0);
  const max = Math.max(...values);
  const min = Math.min(...values);
  const log = max / min > 200; // otherwise the fast rows would be invisible
  const floor = Math.log10(min) - 0.4;
  const at = (v) => (log ? Math.max(0, (Math.log10(Math.max(v, min)) - floor) / (Math.log10(max) - floor)) : v / max) * 100;
  return (
    <div>
      {timed.length > 0 && (
        <p className="mb-4 flex flex-wrap items-center gap-x-5 gap-y-1 text-sm text-mute">
          <span className="flex items-center gap-2"><span className="size-2.5 rounded-full bg-accent" aria-hidden="true" /> p50, a typical request</span>
          <span className="flex items-center gap-2"><span className="h-2.5 w-0.5 bg-gold" aria-hidden="true" /> p95, 1 in 20 is slower</span>
          {log && <span>Each step on this scale is a multiple, not an equal amount of time.</span>}
        </p>
      )}
      <ul className="divide-y divide-line border-y border-line">
        {rows.map((r) => (
          <li key={r.metric} className="py-3.5">
            <div className="flex flex-wrap items-baseline justify-between gap-x-6">
              <h3 className="font-medium">{r.metric}</h3>
              <p className="num font-mono text-sm"><span className="sr-only">p50 </span>{r.p50}<span className="px-1.5 text-mute" aria-hidden="true">→</span><span className="sr-only">, p95 </span>{r.p95}</p>
            </div>
            {r.p50ms !== null && r.p95ms !== null && (
              <div className="relative my-2.5 h-2.5 rounded-full bg-line/50" aria-hidden="true">
                <span className="absolute inset-y-0 left-0 rounded-full bg-accent/25" style={{ width: `${at(r.p95ms)}%` }} />
                <span className="absolute inset-y-0 left-0 rounded-full bg-accent" style={{ width: `max(0.625rem, ${at(r.p50ms)}%)` }} />
                <span className="absolute -inset-y-1 w-0.5 -translate-x-full bg-gold" style={{ left: `max(0.75rem, ${at(r.p95ms)}%)` }} />
              </div>
            )}
            <p className="prose-doc text-sm text-mute" dangerouslySetInnerHTML={{ __html: r.basis }} />
          </li>
        ))}
      </ul>
    </div>
  );
}
