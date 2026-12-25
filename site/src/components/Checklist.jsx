import { Check, Copy } from "lucide-react";
import { useEffect, useState } from "react";
import { storage } from "../lib/env.js";

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Embedded pages may not use the clipboard API. The older way still works there.
    const box = document.createElement("textarea");
    box.value = text;
    box.style.cssText = "position:fixed;opacity:0";
    document.body.append(box);
    box.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch { /* nothing left to try */ }
    box.remove();
    return ok;
  }
}

/** Ticks are stored by text, so they survive when the guide gains or loses a line. */
export default function Checklist({ slug, title, items, texts }) {
  const key = `checklist:${slug}`;
  const [done, setDone] = useState(() => new Set(storage.get(key) ?? []));
  const [saved, setSaved] = useState(true);
  const [copied, setCopied] = useState("");
  const count = texts.filter((t) => done.has(t)).length;

  const toggle = (text) => {
    const next = new Set(done);
    if (!next.delete(text)) next.add(text);
    setDone(next);
    setSaved(storage.set(key, [...next]));
  };
  const copy = async () => {
    const ok = await copyText(`## ${title}: launch checklist\n\n${texts.map((t) => `- [${done.has(t) ? "x" : " "}] ${t}`).join("\n")}\n`);
    setCopied(ok ? "Copied" : "Copying is blocked here");
  };
  useEffect(() => {
    if (!copied) return undefined;
    const timer = setTimeout(() => setCopied(""), 2500);
    return () => clearTimeout(timer);
  }, [copied]);

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-x-5 gap-y-2">
        <div className="min-w-0 flex-1 basis-56">
          <p role="status" className="text-sm text-mute">
            {count === items.length ? "All checks done. Ready for the launch review." : `${count} of ${items.length} done.`}{" "}
            {saved ? "Ticks are saved in this browser." : "This browser blocks storage, so ticks last until you leave."}
          </p>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-line/60" aria-hidden="true">
            <div className="h-full origin-left rounded-full bg-accent transition-transform duration-300 motion-reduce:transition-none" style={{ transform: `scaleX(${count / items.length})` }} />
          </div>
        </div>
        <button type="button" onClick={copy} className="btn">
          {copied === "Copied" ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />} <span aria-live="polite">{copied || "Copy as Markdown"}</span>
        </button>
      </div>
      <ul className="divide-y divide-line rounded-lg border border-line bg-panel">
        {items.map((html, i) => (
          <li key={texts[i]}>
            <label className="flex cursor-pointer gap-3 px-4 py-3 hover:bg-soft/40">
              <input type="checkbox" checked={done.has(texts[i])} onChange={() => toggle(texts[i])} className="mt-0.5 size-5 shrink-0" />
              <span className={`prose-doc ${done.has(texts[i]) ? "text-mute" : ""}`} dangerouslySetInnerHTML={{ __html: html }} />
            </label>
          </li>
        ))}
      </ul>
    </>
  );
}
