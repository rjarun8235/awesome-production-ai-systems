import { useEffect, useRef } from "react";
import { hasWebGL, useReducedMotion } from "../lib/env.js";
import { SYSTEM_SCENE } from "../scenes.js";

export const kindOf = (number) => SYSTEM_SCENE.nodes[number].kind;

/** A piece of the model as a small live picture. It turns while its card (`.group`) is hovered or focused. */
export default function ModelThumb({ kind, dark, className = "size-20" }) {
  const canvas = useRef(null);
  const reduced = useReducedMotion();
  useEffect(() => {
    if (!hasWebGL()) return undefined;
    const el = canvas.current;
    const card = el.closest(".group") ?? el;
    let live = true;
    let raf = 0;
    let draw = null;
    let hover = false;
    let speed = 0;
    let turn = 0;
    let t = 1;
    let last = 0;
    const frame = (now) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      speed += ((hover ? 1 : 0) - speed) * (1 - Math.exp(-6 * dt));
      t += dt;
      // Turn while hovered, then settle back at the front view the short way round.
      turn = hover ? turn + dt * 0.9 * speed : turn + (Math.round(turn / 6.2832) * 6.2832 - turn) * (1 - Math.exp(-5 * dt));
      draw(el, kind, { dark, t, turn, heat: 0.35 * speed });
      raf = hover || speed > 0.01 ? requestAnimationFrame(frame) : 0;
    };
    const start = () => { hover = true; if (!raf && draw && !reduced) { last = performance.now(); raf = requestAnimationFrame(frame); } };
    const stop = () => { hover = false; };
    const seen = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      seen.disconnect();
      import("../three/thumbs.js").then((m) => { if (live) { draw = m.drawThumb; draw(el, kind, { dark }); el.dataset.ready = "true"; } }).catch(() => {});
    }, { rootMargin: "200px" });
    seen.observe(el);
    card.addEventListener("pointerenter", start);
    card.addEventListener("pointerleave", stop);
    card.addEventListener("focusin", start);
    card.addEventListener("focusout", stop);
    return () => {
      live = false;
      seen.disconnect();
      cancelAnimationFrame(raf);
      card.removeEventListener("pointerenter", start);
      card.removeEventListener("pointerleave", stop);
      card.removeEventListener("focusin", start);
      card.removeEventListener("focusout", stop);
    };
  }, [kind, dark, reduced]);
  return <canvas ref={canvas} width={200} height={200} aria-hidden="true" className={`thumb shrink-0 ${className}`} />;
}
