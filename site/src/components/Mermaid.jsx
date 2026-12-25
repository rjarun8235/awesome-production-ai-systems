import { ChevronDown, Maximize2, Minimize2 } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

const THEMES = {
  light: { bg: "#F9FAF7", ink: "#131E1B", line: "#4C5A54", node: "#FFFFFF", border: "#0B6861", cluster: "#EDF1EC", clusterBorder: "#C8D0C9", label: "#F9FAF7" },
  dark: { bg: "#151C1A", ink: "#E7EDEA", line: "#A1AFA9", node: "#18332F", border: "#5CCFBB", cluster: "#101614", clusterBorder: "#303C38", label: "#151C1A" },
};

export default function Mermaid({ code, dark, title }) {
  const id = `m${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const box = useRef(null);
  const [svg, setSvg] = useState("");
  const [failed, setFailed] = useState(false);
  const [tall, setTall] = useState(false); // a long flowchart starts folded, so the page stays easy to scan
  const [open, setOpen] = useState(false);
  // A phone cannot fit a diagram and keep it readable, so it starts at actual size and scrolls.
  const [full, setFull] = useState(() => window.matchMedia("(max-width: 639px)").matches);

  useEffect(() => {
    let live = true;
    const t = THEMES[dark ? "dark" : "light"];
    (async () => {
      try {
        const { default: mermaid } = await import("mermaid");
        await document.fonts.ready; // labels are measured, so the font must be there first
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: "strict",
          theme: "base",
          flowchart: { useMaxWidth: false }, // the SVG keeps its real width, and CSS decides whether to shrink it
          fontFamily: '"IBM Plex Sans Variable", sans-serif',
          themeVariables: {
            fontSize: "15px", background: t.bg, primaryColor: t.node, primaryTextColor: t.ink, primaryBorderColor: t.border,
            secondaryColor: t.node, tertiaryColor: t.cluster, lineColor: t.line, textColor: t.ink, clusterBkg: t.cluster,
            clusterBorder: t.clusterBorder, edgeLabelBackground: t.label, titleColor: t.ink,
          },
        });
        const out = await mermaid.render(`${id}${dark ? "d" : "l"}`, code);
        if (live) setSvg(out.svg.replace("<svg ", `<svg aria-label="${title}" `));
      } catch {
        if (live) setFailed(true);
      }
    })();
    return () => { live = false; };
  }, [code, dark, id]);

  useEffect(() => {
    const el = box.current;
    if (!el || !svg) return;
    el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2;
    setTall(el.scrollHeight > 760);
  }, [svg, full]);

  if (failed) {
    return (
      <figure>
        <pre><code>{code}</code></pre>
        <figcaption className="mt-2 text-sm text-mute">The diagram could not be drawn, so this is its source.</figcaption>
      </figure>
    );
  }
  return (
    <figure className="overflow-hidden rounded-lg border border-line bg-panel">
      <div className="flex items-center justify-between border-b border-line pl-4">
        <figcaption className="text-sm text-mute">{title}</figcaption>
        <button type="button" onClick={() => setFull(!full)} className="flex min-h-11 items-center gap-2 px-4 text-sm text-mute hover:text-ink">
          {full ? <Minimize2 size={14} aria-hidden="true" /> : <Maximize2 size={14} aria-hidden="true" />}
          {full ? "Fit to width" : "Actual size"}
        </button>
      </div>
      <div
        ref={box}
        tabIndex={0}
        role="region"
        aria-label={title}
        className={`diagram overflow-x-auto p-4 ${full ? "diagram-full" : ""} ${tall && !open ? "max-h-[32rem] overflow-y-hidden" : ""}`}
        // Safe: the source is Markdown from this repo, and Mermaid runs in strict mode.
        dangerouslySetInnerHTML={{ __html: svg || '<div style="height:30rem"></div>' }}
      />
      {tall && (
        <div className={`relative border-t border-line ${open ? "" : "before:pointer-events-none before:absolute before:inset-x-0 before:bottom-full before:h-24 before:bg-gradient-to-t before:from-panel before:to-transparent"}`}>
          <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-12 w-full items-center justify-center gap-2 text-sm font-medium text-accent hover:bg-soft/50">
            {open ? "Fold the diagram" : "Show the whole diagram"} <ChevronDown size={16} aria-hidden="true" className={open ? "rotate-180" : ""} />
          </button>
        </div>
      )}
    </figure>
  );
}
