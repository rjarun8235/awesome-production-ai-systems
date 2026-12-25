import { RotateCcw } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { edgePoints, stateAt } from "../lib/flow.js";
import { hasWebGL, useReducedMotion } from "../lib/env.js";

/**
 * The 3D model with its labels. `onStage` hands the engine to the parent, which plays steps on it.
 * Labels are real buttons over the canvas, so they are sharp, readable and work with a keyboard.
 */
export default function Stage({ scene, steps, index, dark, focus = null, onStage, onNode, describe, className = "" }) {
  const host = useRef(null);
  const labels = useRef({});
  const pick = useRef(onNode);
  pick.current = onNode;
  const reduced = useReducedMotion();
  const [stage, setStage] = useState(null);
  const [flat, setFlat] = useState(() => !hasWebGL());
  const [moved, setMoved] = useState(false);
  const theme = useRef(dark);
  theme.current = dark;

  useEffect(() => {
    if (flat) { onStage(null, true); return undefined; }
    let engine = null;
    let live = true;
    import("../three/stage.js")
      .then(({ Stage: Engine }) => {
        if (!live) return;
        engine = new Engine(host.current, scene, { dark: theme.current, reduced, onMoved: setMoved, onPick: (id) => pick.current(id) });
        for (const [id, el] of Object.entries(labels.current)) if (el) engine.setLabel(id, el);
        document.fonts.ready.then(() => live && engine.measureLabels());
        setStage(engine);
        onStage(engine, true);
      })
      .catch(() => live && setFlat(true));
    return () => {
      live = false;
      onStage(null, false);
      setStage(null);
      setMoved(false);
      engine?.dispose();
    };
  }, [scene, reduced, flat, onStage]);

  useEffect(() => { stage?.setTheme(dark); }, [stage, dark]);
  useEffect(() => { stage?.setFocus(focus); }, [stage, focus]);

  const { active, bad, states } = useMemo(() => {
    const { states: s, history } = stateAt(steps, index);
    return { active: new Set(history.at(-1)?.to), bad: Boolean(history.at(-1)?.bad), states: s };
  }, [steps, index]);
  const tone = (id) => (states[id] === "down" ? "down" : active.has(id) ? (bad ? "bad" : "active") : states[id] === "hot" ? "bad" : "idle");

  if (flat) return <FlatMap scene={scene} tone={tone} onNode={onNode} describe={describe} className={className} />;
  return (
    <div ref={host} className={`stage ${className}`} data-ready={stage ? "true" : "false"}>
      {Object.entries(scene.nodes).map(([id, n]) => (
        <button
          key={id}
          ref={(el) => { labels.current[id] = el; }}
          type="button"
          className="node-label"
          data-tone={tone(id)}
          aria-label={describe(id)}
          onClick={() => onNode(id)}
          onPointerEnter={() => stage?.setHover(id)}
          onPointerLeave={() => stage?.setHover(null)}
          onFocus={() => stage?.setHover(id)}
          onBlur={() => stage?.setHover(null)}
        >
          {n.label}
        </button>
      ))}
      {moved && (
        <button type="button" onClick={() => stage.resetView()} className="icon-btn absolute right-2 top-2 z-[3000] bg-panel/90 shadow-sm" aria-label="Reset the view" title="Reset the view">
          <RotateCcw size={16} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

/** The same model as a plain drawing, for browsers that cannot show 3D. */
function FlatMap({ scene, tone, onNode, describe, className }) {
  const nodes = Object.entries(scene.nodes);
  const xs = nodes.map(([, n]) => n.at[0]);
  const zs = nodes.map(([, n]) => n.at[1]);
  const [x0, x1, z0, z1] = [Math.min(...xs) - 1.7, Math.max(...xs) + 1.7, Math.min(...zs) - 1.2, Math.max(...zs) + 1.2];
  return (
    <div className={`flat-map ${className}`}>
      <div className="relative m-auto w-full" style={{ aspectRatio: `${x1 - x0} / ${z1 - z0}` }}>
        <svg viewBox={`${x0} ${z0} ${x1 - x0} ${z1 - z0}`} className="absolute inset-0 size-full text-line" aria-hidden="true">
          {scene.edges.map((e) => (
            <polyline key={`${e.a}-${e.b}`} points={edgePoints(scene.nodes, e).map((p) => p.join(",")).join(" ")} fill="none" stroke="currentColor" strokeWidth="0.1" strokeDasharray={e.dashed ? "0.25 0.2" : undefined} />
          ))}
        </svg>
        {nodes.map(([id, n]) => (
          <button key={id} type="button" className="flat-node" data-tone={tone(id)} aria-label={describe(id)} onClick={() => onNode(id)} style={{ left: `${((n.at[0] - x0) / (x1 - x0)) * 100}%`, top: `${((n.at[1] - z0) / (z1 - z0)) * 100}%`, width: `${(2.6 / (x1 - x0)) * 100}%` }}>
            {n.label}
          </button>
        ))}
      </div>
    </div>
  );
}
