import { useCallback, useEffect, useRef, useState } from "react";

const readingTime = (text) => 900 + text.length * 40;

/**
 * Plays the steps of a scenario on a stage. Without a stage (no WebGL) the steps still
 * advance, so the text version works the same way.
 */
export function usePlayback({ stage, steps, ready, startPlaying = false }) {
  const [state, setState] = useState({ index: 0, playing: startPlaying, animate: true, ended: false });
  const [arrived, setArrived] = useState(false);
  const run = useRef(0);
  const { index, playing, animate, ended } = state;
  const last = steps.length - 1;
  const at = Math.min(index, last);

  useEffect(() => {
    if (!ready) return;
    const id = (run.current += 1);
    setArrived(false);
    Promise.resolve(stage?.show(steps, at, animate)).then(() => id === run.current && setArrived(true));
  }, [stage, steps, at, animate, ready]);
  useEffect(() => () => { run.current = -1; }, []);

  const dwell = readingTime(steps[at].say);
  useEffect(() => {
    if (!playing || !arrived) return undefined;
    const timer = setTimeout(() => {
      setState((s) => (at >= last ? { ...s, playing: false, ended: true } : { ...s, index: at + 1, animate: true }));
    }, dwell);
    return () => clearTimeout(timer);
  }, [playing, arrived, at, last, dwell]);

  const go = useCallback((i, keepPlaying = false) => {
    setState((s) => ({ index: i, playing: keepPlaying && s.playing, animate: i === s.index + 1, ended: false }));
  }, []);
  const restart = useCallback(() => setState({ index: 0, playing: true, animate: true, ended: false }), []);
  const toggle = useCallback(() => {
    setState((s) => (s.ended || (!s.playing && s.index >= last) ? { index: 0, playing: true, animate: true, ended: false } : { ...s, playing: !s.playing }));
  }, [last]);
  const pause = useCallback(() => setState((s) => ({ ...s, playing: false })), []);

  return { index: at, playing, arrived, ended: ended || (!playing && at === last && arrived), dwell, go, restart, toggle, pause };
}
