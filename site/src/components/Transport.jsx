import { ChevronLeft, ChevronRight, Pause, Play, RotateCcw } from "lucide-react";

/** Play controls: previous, play, next, and a timeline with one segment per step. */
export default function Transport({ steps, player, clock }) {
  const { index, playing, arrived, ended, dwell, go, toggle } = player;
  const last = steps.length - 1;
  const Icon = playing ? Pause : ended ? RotateCcw : Play;
  return (
    <div className="flex flex-wrap items-center gap-x-1.5 sm:flex-nowrap">
      <button type="button" onClick={toggle} className="play-btn" aria-label={playing ? "Pause" : ended ? "Play again" : "Play"} title={playing ? "Pause" : ended ? "Play again" : "Play"}>
        <Icon size={18} aria-hidden="true" fill={playing || !ended ? "currentColor" : "none"} />
      </button>
      <button type="button" onClick={() => go(index - 1)} disabled={index === 0} className="icon-btn" aria-label="Previous step" title="Previous step"><ChevronLeft size={20} aria-hidden="true" /></button>
      <ol className="-order-1 flex min-w-0 basis-full sm:order-none sm:flex-1 sm:basis-0" aria-label="Steps">
        {steps.map((s, i) => (
          <li key={i} className="flex-1">
            <button type="button" onClick={() => go(i)} aria-label={`Step ${i + 1} of ${steps.length}: ${s.say}`} aria-current={i === index ? "step" : undefined} className="segment" data-tone={s.bad ? "bad" : "ok"} data-state={i < index || (i === index && (ended || !playing)) ? "done" : i === index ? "now" : "todo"}>
              <span className="track"><span className="fill" style={i === index && playing && arrived ? { animation: `fill ${dwell}ms linear both` } : undefined} /></span>
            </button>
          </li>
        ))}
      </ol>
      <button type="button" onClick={() => go(index + 1)} disabled={index === last} className="icon-btn" aria-label="Next step" title="Next step"><ChevronRight size={20} aria-hidden="true" /></button>
      {clock}
    </div>
  );
}
