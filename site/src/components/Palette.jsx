import { CornerDownLeft, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import index from "../generated/index.json";
import { searchAll } from "../lib/search.js";

/** Search over guides, failure modes, postmortems and tools, from anywhere. */
export default function Palette({ open, onClose }) {
  const dialog = useRef(null);
  const list = useRef(null);
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const results = useMemo(() => searchAll(index, query), [query]);

  useEffect(() => {
    const d = dialog.current;
    if (open && !d.open) { setQuery(""); setAt(0); d.showModal(); }
    if (!open && d.open) d.close();
  }, [open]);
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" }); }, [at, results]);

  const visit = (r) => { onClose(); window.location.hash = r.href.slice(1); };
  const onKeyDown = (e) => {
    if (e.key === "ArrowDown") setAt((at + 1) % results.length || 0);
    else if (e.key === "ArrowUp") setAt((at - 1 + results.length) % results.length || 0);
    else if (e.key === "Enter" && results[at]) visit(results[at]);
    else return;
    e.preventDefault();
  };

  return (
    <dialog ref={dialog} onClose={onClose} onClick={(e) => e.target === dialog.current && onClose()} className="palette" aria-label="Search">
      {open && (
        <div className="flex max-h-[inherit] flex-col">
          <div className="flex items-center gap-3 border-b border-line px-4">
            <Search size={18} aria-hidden="true" className="shrink-0 text-mute" />
            <input
              autoFocus
              type="text"
              role="combobox"
              aria-expanded="true"
              aria-controls="palette-list"
              aria-activedescendant={results[at] ? `r-${at}` : undefined}
              aria-label="Search guides, failure modes and postmortems"
              placeholder="A symptom, a pattern or a tool"
              value={query}
              onChange={(e) => { setQuery(e.target.value); setAt(0); }}
              onKeyDown={onKeyDown}
              className="h-14 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-mute"
            />
            <button type="button" onClick={onClose} className="-mr-2 min-h-11 shrink-0 px-2 text-sm text-mute hover:text-ink">Close</button>
          </div>
          {results.length === 0 ? (
            <p className="px-4 py-8 text-mute">Nothing matches “{query}”. Try one word for the symptom, such as “timeout” or “cost”.</p>
          ) : (
            <ul ref={list} id="palette-list" role="listbox" aria-label="Results" className="overflow-y-auto overscroll-contain p-2">
              {results.map((r, i) => (
                <li key={`${r.group}-${r.id}`} role="presentation">
                  {r.group !== results[i - 1]?.group && <p className="label px-3 pb-1 pt-3" aria-hidden="true">{r.group}</p>}
                  <div id={`r-${i}`} role="option" aria-selected={i === at} onPointerMove={() => i !== at && setAt(i)} onClick={() => visit(r)} className={`flex cursor-pointer items-center gap-3 rounded px-3 py-2.5 ${i === at ? "bg-soft" : ""}`}>
                    <span className="w-5 shrink-0 font-mono text-sm text-accent">{r.number}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium">{r.title}</span>
                      <span className="block truncate text-sm text-mute">{r.detail}</span>
                    </span>
                    {i === at && <CornerDownLeft size={16} aria-hidden="true" className="hidden shrink-0 text-mute sm:block" />}
                  </div>
                </li>
              ))}
            </ul>
          )}
          <p role="status" className="sr-only">{results.length} results</p>
        </div>
      )}
    </dialog>
  );
}
