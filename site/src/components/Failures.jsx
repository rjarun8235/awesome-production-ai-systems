import { ChevronDown, Play } from "lucide-react";

/** Symptoms first, because that is what you see at 3 AM. Cause and fix open on demand. */
export default function Failures({ failures, postmortems, watchable, onWatch }) {
  return (
    <>
      <ul className="overflow-hidden rounded-lg border border-line bg-panel">
        {failures.map((f) => (
          <li key={f.id} className="border-b border-line last:border-b-0">
            <details id={f.id} className="group/f">
              <summary className="flex cursor-pointer list-none items-start gap-4 px-4 py-4 hover:bg-soft/40 sm:px-5 [&::-webkit-details-marker]:hidden">
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold">{f.mode}</span>
                  <span className="mt-0.5 block text-mute" dangerouslySetInnerHTML={{ __html: f.symptom }} />
                </span>
                <ChevronDown size={20} aria-hidden="true" className="mt-0.5 shrink-0 text-mute transition-transform group-open/f:rotate-180 motion-reduce:transition-none" />
              </summary>
              <div className="grid gap-5 px-4 pb-5 pt-1 sm:grid-cols-[2fr_3fr] sm:px-5">
                <div>
                  <h3 className="text-sm font-semibold text-warn">Why it happens</h3>
                  <div className="prose-doc mt-1" dangerouslySetInnerHTML={{ __html: f.cause }} />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-accent">How to fix it</h3>
                  <div className="prose-doc mt-1" dangerouslySetInnerHTML={{ __html: f.fix }} />
                </div>
                {f.mode === watchable && (
                  <button type="button" onClick={onWatch} className="btn justify-self-start sm:col-span-2"><Play size={14} aria-hidden="true" /> Watch it happen</button>
                )}
              </div>
            </details>
          </li>
        ))}
      </ul>
      {postmortems.length > 0 && (
        <div className="mt-6">
          <h3 className="font-semibold">How it could look: composite scenarios</h3>
          <p className="mt-1 text-sm text-mute">Built from common failure mechanisms. Companies and figures are illustrative.</p>
          <ul className="mt-2 space-y-1">
            {postmortems.map((pm) => (
              <li key={pm.id}>
                <a href={`#/postmortems/${pm.anchor}`} className="group block rounded px-2 py-2 -mx-2 hover:bg-soft/60">
                  <span className="font-medium text-accent underline decoration-accent/40 underline-offset-4 group-hover:decoration-accent">{pm.title}</span>
                  <span className="mt-0.5 block text-sm text-mute">{pm.impact}</span>
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}
