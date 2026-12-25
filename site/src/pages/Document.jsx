import { ArrowLeft, ArrowRight, ExternalLink } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import Checklist from "../components/Checklist.jsx";
import Failures from "../components/Failures.jsx";
import LatencyBars from "../components/LatencyBars.jsx";
import Mermaid from "../components/Mermaid.jsx";
import ModelThumb, { kindOf } from "../components/ModelThumb.jsx";
import Player from "../components/Player.jsx";
import index from "../generated/index.json";
import { guideHref } from "../lib/route.js";
import { GUIDE_SCENES } from "../scenes.js";
import { NotFound } from "../App.jsx";

const files = import.meta.glob("../generated/docs/*.json");

function Html({ html, as: Tag = "div", ...props }) {
  // Safe: generated at build time from Markdown in this repo.
  return <Tag {...props} dangerouslySetInnerHTML={{ __html: html }} />;
}

function Blocks({ blocks, dark, title }) {
  return (
    <div className="prose-doc">
      {blocks.map((b, i) => (b.type === "mermaid" ? <Mermaid key={i} code={b.code} dark={dark} title={`${title}: data flow`} /> : <Html key={i} html={b.html} className="prose-doc" />))}
    </div>
  );
}

export default function Document({ slug, anchor, isGuide, dark }) {
  const load = files[`../generated/docs/${slug}.json`];
  const [doc, setDoc] = useState(null);
  const heading = useRef(null);

  useEffect(() => {
    let live = true;
    load?.().then((m) => live && setDoc(m.default));
    return () => { live = false; };
  }, [load]);

  useEffect(() => {
    if (!doc) return;
    document.title = `${doc.title} | Production AI Systems`;
    if (!anchor) heading.current?.focus({ preventScroll: true });
  }, [doc, anchor]);

  useEffect(() => {
    if (!doc || !anchor) return undefined;
    const target = document.getElementById(anchor);
    if (target?.tagName === "DETAILS") target.open = true; // a link to a failure mode shows its fix
    const go = () => target?.scrollIntoView({ behavior: "instant" });
    go();
    // Diagrams above the target change its position once they are drawn.
    const observer = new ResizeObserver(go);
    observer.observe(document.getElementById("main"));
    const stop = () => observer.disconnect();
    const timer = setTimeout(stop, 2500);
    for (const e of ["wheel", "touchstart", "keydown", "pointerdown"]) window.addEventListener(e, stop, { once: true, passive: true });
    return () => { stop(); clearTimeout(timer); };
  }, [doc, anchor]);

  if (!load) return <NotFound />;
  if (!doc) return <p className="min-h-screen text-mute">Loading…</p>;
  return isGuide ? <Guide doc={doc} dark={dark} heading={heading} /> : <Page doc={doc} dark={dark} heading={heading} />;
}

function Back() {
  return <a href="#/patterns" className="-ml-1 inline-flex min-h-11 items-center gap-1.5 px-1 text-sm text-mute hover:text-ink"><ArrowLeft size={14} aria-hidden="true" /> All guides</a>;
}

function Page({ doc, dark, heading }) {
  return (
    <article className="mx-auto max-w-4xl">
      <Back />
      <h1 ref={heading} tabIndex={-1} className="h-page mb-6 mt-2">{doc.title}</h1>
      <Blocks blocks={doc.blocks} dark={dark} title={doc.title} />
    </article>
  );
}

/** The section that is being read: the last one whose heading has passed the top of the window. */
function useCurrentSection(sections) {
  const [current, setCurrent] = useState(null);
  useEffect(() => {
    let raf = 0;
    const measure = () => {
      raf = 0;
      const passed = sections.filter((s) => (document.getElementById(s.id)?.getBoundingClientRect().top ?? 1e9) < 180);
      setCurrent(passed.at(-1)?.id ?? null);
    };
    const onScroll = () => { raf ||= requestAnimationFrame(measure); };
    measure();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => { cancelAnimationFrame(raf); window.removeEventListener("scroll", onScroll); window.removeEventListener("resize", onScroll); };
  }, [sections]);
  return current;
}

// Instant on purpose: WebKit stops a smooth scroll when the page height changes, and the model changes it as it plays.
const jump = (id) => document.getElementById(id)?.scrollIntoView({ block: "start", behavior: "instant" });

function Guide({ doc, dark, heading }) {
  const i = index.patterns.findIndex((p) => p.slug === doc.slug);
  const scene = GUIDE_SCENES[doc.number];
  const [mode, setMode] = useState("normal");
  const current = useCurrentSection(doc.sections);
  const watch = useCallback(() => { setMode("broken"); jump("watch"); }, []);

  return (
    <article>
      <Back />
      <div className="mt-2 flex items-start justify-between gap-6">
        <div className="min-w-0">
          <h1 ref={heading} tabIndex={-1} className="h-page"><span className="mr-3 font-mono text-[0.6em] font-normal tracking-normal text-accent">{doc.number}</span>{doc.title}</h1>
          <Html as="p" html={doc.summary} className="prose-doc mt-4 max-w-3xl text-mute sm:text-lg" />
          <p className="mt-3 text-sm text-mute">{doc.minutes} minute read</p>
        </div>
      </div>

      <div className="mt-6 -mx-2 sm:mx-0"><Player scene={scene} numbers={doc.numbers} dark={dark} mode={mode} setMode={setMode} /></div>

      <div className="mt-10 grid grid-cols-[minmax(0,1fr)] gap-x-12 lg:grid-cols-[13rem_minmax(0,1fr)]">
        <SectionNav doc={doc} current={current} />
        <div className="min-w-0">
          {doc.sections.map((s) => (
            <section key={s.id} id={s.id} className="mb-16">
              <h2 className="h-section mb-5">{s.title}</h2>
              {s.kind === "summary" && <Summary doc={doc} />}
              {s.kind === "numbers" && <LatencyBars rows={doc.numbers} />}
              {s.kind === "failures" && <Failures failures={doc.failures} postmortems={doc.postmortems} watchable={scene.failure.failure} onWatch={watch} />}
              {s.kind === "checklist" && <Checklist slug={doc.slug} title={doc.title} items={doc.checklist} texts={doc.checklistText} />}
              {s.kind === "traps" && <Traps traps={doc.traps} />}
              {s.blocks.length > 0 && <div className={s.kind === "prose" ? "" : "mt-8"}><Blocks blocks={s.blocks} dark={dark} title={doc.title} /></div>}
            </section>
          ))}
          <a href={doc.source} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-1.5 text-sm text-mute hover:text-ink">Edit on GitHub <ExternalLink size={14} aria-hidden="true" /></a>
        </div>
      </div>
      <Neighbours prev={index.patterns[i - 1]} next={index.patterns[i + 1]} dark={dark} />
    </article>
  );
}

function SectionNav({ doc, current }) {
  const at = doc.sections.findIndex((s) => s.id === current);
  return (
    <>
      <nav aria-label="Sections" className="hidden lg:block">
        <ol className="sticky top-20 text-sm">
          {doc.sections.map((s, i) => (
            <li key={s.id}>
              <a href={guideHref(doc.slug, s.id)} aria-current={s.id === current ? "location" : undefined} className={`block border-l-2 py-2 pl-4 leading-snug transition-colors ${s.id === current ? "border-accent font-medium text-ink" : i < at ? "border-accent/40 text-mute hover:text-ink" : "border-line text-mute hover:text-ink"}`}>{s.title}</a>
            </li>
          ))}
        </ol>
      </nav>
      <div className="sticky top-14 z-20 -mx-4 mb-8 border-b border-line bg-bg px-4 py-2 sm:-mx-6 sm:px-6 lg:hidden">
        <label className="flex items-center gap-3 text-sm">
          <span className="shrink-0 text-mute">Section</span>
          <select value={current ?? ""} onChange={(e) => jump(e.target.value)} className="field min-w-0 flex-1 text-base">
            {!current && <option value="">Choose</option>}
            {doc.sections.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
          </select>
        </label>
      </div>
    </>
  );
}

function Neighbours({ prev, next, dark }) {
  return (
    <nav aria-label="Other guides" className="mt-8 grid gap-3 border-t border-line pt-8 sm:grid-cols-2">
      {[[prev, "Previous"], [next, "Next"]].map(([p, label]) => p && (
        <a key={label} href={guideHref(p.slug)} className={`group flex items-center gap-4 rounded-lg border border-line bg-panel p-3 pr-5 transition-colors hover:border-accent ${label === "Next" ? "sm:col-start-2" : ""}`}>
          <ModelThumb kind={kindOf(p.number)} dark={dark} className="size-20" />
          <span className="min-w-0 flex-1">
            <span className="block text-sm text-mute">{label}</span>
            <span className="block font-semibold group-hover:text-accent">{p.title}</span>
            <span className="mt-0.5 block text-sm text-mute">{p.problem}</span>
          </span>
          {label === "Next" && <ArrowRight size={18} aria-hidden="true" className="shrink-0 text-mute group-hover:text-accent" />}
        </a>
      ))}
    </nav>
  );
}

function Summary({ doc }) {
  const lists = [["Use it when", doc.useWhen], ["Do not use it when", doc.avoidWhen]];
  return (
    <>
      <div className="rounded-lg bg-soft p-5 sm:p-6">
        <p className="label">The one thing to remember</p>
        <Html as="p" html={doc.remember} className="prose-doc mt-1.5 font-display text-xl font-semibold leading-snug first-letter:uppercase sm:text-2xl sm:leading-snug" />
      </div>
      <div className="mt-8 grid gap-8 md:grid-cols-2">
        {lists.map(([title, items]) => (
          <div key={title}>
            <h3 className="font-semibold">{title}</h3>
            <ul className="prose-doc mt-3 list-disc pl-5 marker:text-mute">
              {items.map((html) => <Html key={html} as="li" html={html} />)}
            </ul>
          </div>
        ))}
      </div>
    </>
  );
}

function Traps({ traps }) {
  return (
    <ol className="space-y-4">
      {traps.map((t, i) => (
        <li key={t.question} className="rounded-lg border border-line bg-panel p-5">
          <h3 className="font-semibold">{t.question}</h3>
          <p className="mt-3 text-mute">Sounds right: <Html as="span" html={t.wrong} /></p>
          <Reveal id={`trap-${i}`} html={t.right} />
        </li>
      ))}
    </ol>
  );
}

function Reveal({ id, html }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)} className="btn mt-4">
        {open ? "Hide the high-bar answer" : "Show the high-bar answer"}
      </button>
      <div id={id} hidden={!open} className="mt-4"><Html html={html} className="prose-doc" /></div>
    </>
  );
}
