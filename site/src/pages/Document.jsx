import { ArrowLeft, ArrowRight, ExternalLink } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import Mermaid from "../components/Mermaid.jsx";
import index from "../generated/index.json";
import { guideHref } from "../lib/route.js";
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
    const go = () => document.getElementById(anchor)?.scrollIntoView({ behavior: "instant" });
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
  if (!doc) return <p className="text-mute">Loading…</p>;
  return isGuide ? <Guide doc={doc} dark={dark} heading={heading} /> : <Page doc={doc} dark={dark} heading={heading} />;
}

function Back() {
  return <a href="#/" className="-ml-1 inline-flex min-h-11 items-center gap-1.5 px-1 text-sm text-mute hover:text-ink"><ArrowLeft size={14} aria-hidden="true" /> All patterns</a>;
}

function Page({ doc, dark, heading }) {
  return (
    <article className="mx-auto max-w-4xl">
      <Back />
      <h1 ref={heading} tabIndex={-1} className="mb-6 mt-2 text-xl font-semibold">{doc.title}</h1>
      <Blocks blocks={doc.blocks} dark={dark} title={doc.title} />
    </article>
  );
}

function Guide({ doc, dark, heading }) {
  const i = index.patterns.findIndex((p) => p.slug === doc.slug);
  const prev = index.patterns[i - 1];
  const next = index.patterns[i + 1];
  return (
    <>
      <Back />
      <div className="mt-2 grid gap-10 lg:grid-cols-[13rem_minmax(0,1fr)]">
        <nav aria-label="Sections" className="hidden lg:block">
          <ul className="sticky top-20 border-l border-line text-sm">
            {doc.sections.map((s) => (
              <li key={s.id}>
                <a href={guideHref(doc.slug, s.id)} className="block py-2 pl-4 text-mute hover:text-ink">{s.title}</a>
              </li>
            ))}
          </ul>
        </nav>
        <article className="min-w-0">
          <p className="font-mono text-sm text-accent">{doc.number}</p>
          <h1 ref={heading} tabIndex={-1} className="mt-1 text-xl font-semibold">{doc.title}</h1>
          <Html as="p" html={doc.summary} className="mt-3 max-w-3xl text-lg leading-relaxed text-mute" />
          {doc.sections.map((s) => (
            <section key={s.id} id={s.id} className="mt-12">
              <h2 className="mb-4 text-lg font-semibold">{s.title}</h2>
              {s.kind === "summary" && <Summary doc={doc} />}
              {s.kind === "checklist" && <Checklist items={doc.checklist} />}
              {s.kind === "traps" && <Traps traps={doc.traps} />}
              {s.kind === "prose" && <Blocks blocks={s.blocks} dark={dark} title={doc.title} />}
            </section>
          ))}
          <div className="mt-14 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-6">
            <a href={doc.source} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-1.5 text-sm text-mute hover:text-ink">Edit on GitHub <ExternalLink size={14} aria-hidden="true" /></a>
            <div className="flex flex-wrap gap-3">
              {prev && <a href={guideHref(prev.slug)} className="btn"><ArrowLeft size={14} aria-hidden="true" /> {prev.title}</a>}
              {next && <a href={guideHref(next.slug)} className="btn">{next.title} <ArrowRight size={14} aria-hidden="true" /></a>}
            </div>
          </div>
        </article>
      </div>
    </>
  );
}

function Summary({ doc }) {
  const lists = [["Use it when", doc.useWhen], ["Do not use it when", doc.avoidWhen]];
  return (
    <>
      <div className="grid gap-8 md:grid-cols-2">
        {lists.map(([title, items]) => (
          <div key={title}>
            <h3 className="font-semibold">{title}</h3>
            <ul className="prose-doc mt-3 list-disc pl-5 marker:text-mute">
              {items.map((html) => <Html key={html} as="li" html={html} />)}
            </ul>
          </div>
        ))}
      </div>
      <div className="mt-8 rounded-md bg-soft p-5">
        <p className="label">The one thing to remember</p>
        <Html as="p" html={doc.remember} className="prose-doc mt-1 text-lg font-medium first-letter:uppercase" />
      </div>
    </>
  );
}

function Checklist({ items }) {
  const [done, setDone] = useState(() => items.map(() => false));
  const count = done.filter(Boolean).length;
  return (
    <>
      <p role="status" className="mb-3 text-sm text-mute">
        {count === items.length ? "All checks done. Ready for the launch review." : `${count} of ${items.length} done. Ticks are not saved.`}
      </p>
      <ul className="divide-y divide-line rounded-md border border-line bg-panel">
        {items.map((html, i) => (
          <li key={html} className="flex gap-3 px-4 py-3">
            <input id={`check-${i}`} type="checkbox" checked={done[i]} onChange={() => setDone(done.map((d, j) => (i === j ? !d : d)))} className="mt-1 size-4 shrink-0" />
            <Html as="label" htmlFor={`check-${i}`} html={html} className={`prose-doc cursor-pointer ${done[i] ? "text-mute" : ""}`} />
          </li>
        ))}
      </ul>
    </>
  );
}

function Traps({ traps }) {
  return (
    <ol className="space-y-4">
      {traps.map((t, i) => (
        <li key={t.question} className="rounded-md border border-line bg-panel p-5">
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
