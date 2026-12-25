import { BookOpen, Calculator as CalculatorIcon, ExternalLink, Map as MapIcon, Moon, Search, Signpost, Sun } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import Palette from "./components/Palette.jsx";
import index from "./generated/index.json";
import pricing from "./generated/pricing.json";
import { useRoute } from "./lib/route.js";
import Home from "./pages/Home.jsx";

const Guides = lazy(() => import("./pages/Guides.jsx"));
const Document = lazy(() => import("./pages/Document.jsx"));
const Wizard = lazy(() => import("./pages/Wizard.jsx"));
const Calculator = lazy(() => import("./pages/Calculator.jsx"));

const NAV = [
  { href: "#/", label: "Map", icon: MapIcon, pages: ["home"] },
  { href: "#/patterns", label: "Guides", icon: BookOpen, pages: ["patterns", "guide", "doc"] },
  { href: "#/wizard", label: "Wizard", icon: Signpost, pages: ["wizard"] },
  { href: "#/calculator", label: "Calculator", icon: CalculatorIcon, pages: ["calculator"] },
];

const TITLES = { home: "Interactive map", patterns: "Guides", wizard: "Decision wizard", calculator: "Cost and latency calculator", missing: "Page not found" };
const isMac = /Mac|iPhone|iPad/.test(navigator.platform);

export default function App() {
  const route = useRoute();
  const [dark, setDark] = useState(() => document.documentElement.classList.contains("dark"));
  const [query, setQuery] = useState("");
  const [layer, setLayer] = useState("");
  const [searching, setSearching] = useState(false);
  const closeSearch = useCallback(() => setSearching(false), []);

  useEffect(() => { document.documentElement.classList.toggle("dark", dark); }, [dark]);

  useEffect(() => {
    if (TITLES[route.page]) document.title = `${TITLES[route.page]} | Production AI Systems`;
    if (!route.anchor) window.scrollTo({ top: 0, behavior: "instant" });
  }, [route.page, route.slug, route.anchor]);

  useEffect(() => {
    const onKey = (e) => {
      const typing = e.target.closest?.("input, textarea, select, [contenteditable]");
      if ((e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey)) || (e.key === "/" && !typing)) {
        e.preventDefault();
        setSearching(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="flex min-h-screen flex-col">
      <a href="#main" onClick={(e) => { e.preventDefault(); document.getElementById("main").focus(); }} className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded focus:bg-panel focus:p-3">
        Skip to content
      </a>
      <header className="sticky top-0 z-30 border-b border-line bg-bg">
        <div className="mx-auto flex h-14 max-w-[90rem] items-center gap-x-6 px-4 sm:px-6">
          <a href="#/" className="flex min-h-11 items-center whitespace-nowrap font-display font-bold tracking-tight">Production AI Systems</a>
          <nav aria-label="Main" className="hidden self-stretch md:flex">
            {NAV.map((item) => <NavLink key={item.href} item={item} current={item.pages.includes(route.page)} />)}
          </nav>
          <div className="ml-auto flex items-center gap-1">
            <button type="button" onClick={() => setSearching(true)} aria-label="Search" aria-keyshortcuts="Control+K Meta+K" className="flex min-h-11 min-w-11 items-center justify-center gap-2 rounded text-mute hover:text-ink lg:mr-2 lg:min-h-9 lg:w-64 lg:justify-start lg:border lg:border-line lg:bg-panel lg:px-3">
              <Search size={18} aria-hidden="true" className="lg:size-4" />
              <span className="hidden flex-1 text-left text-sm lg:block">Search a symptom</span>
              <kbd className="hidden font-mono text-xs lg:block">{isMac ? "⌘K" : "Ctrl K"}</kbd>
            </button>
            <a href={index.repo} target="_blank" rel="noopener noreferrer" className="hidden min-h-11 items-center gap-1.5 px-3 text-sm text-mute hover:text-ink md:flex">GitHub <ExternalLink size={14} aria-hidden="true" /></a>
            <button type="button" onClick={() => setDark(!dark)} aria-label={dark ? "Switch to day" : "Switch to 3 AM"} title={dark ? "Switch to day" : "Switch to 3 AM"} className="icon-btn">
              {dark ? <Sun size={18} aria-hidden="true" /> : <Moon size={18} aria-hidden="true" />}
            </button>
          </div>
        </div>
      </header>

      <main id="main" tabIndex={-1} className="w-full flex-1 outline-none">
        <Suspense fallback={<div className="page text-mute">Loading…</div>}>
          {route.page === "home" && <Home dark={dark} />}
          {route.page !== "home" && (
            <div className="page">
              {route.page === "patterns" && <Guides dark={dark} query={query} setQuery={setQuery} layer={layer} setLayer={setLayer} />}
              {(route.page === "guide" || route.page === "doc") && <Document key={route.slug} slug={route.slug} anchor={route.anchor} isGuide={route.page === "guide"} dark={dark} />}
              {route.page === "wizard" && <Wizard dark={dark} />}
              {route.page === "calculator" && <Calculator />}
              {route.page === "missing" && <NotFound />}
            </div>
          )}
        </Suspense>
      </main>

      <footer className="border-t border-line pb-[calc(3.5rem+env(safe-area-inset-bottom))] md:pb-0">
        <div className="mx-auto flex max-w-[90rem] flex-wrap justify-between gap-x-8 gap-y-2 px-4 py-6 text-sm text-mute sm:px-6">
          <p>
            By <a className="link" href="https://www.linkedin.com/in/raj-arun-r/" target="_blank" rel="noopener noreferrer">Raj Arun</a>, Head of Tech &amp; AI, author of{" "}
            <a className="link" href="https://orangeava.com/products/mastering-large-language-models-with-python" target="_blank" rel="noopener noreferrer">Mastering Large Language Models with Python</a>. MIT License.{" "}
            <a className="link md:hidden" href={index.repo} target="_blank" rel="noopener noreferrer">GitHub</a>
          </p>
          <p>
            List prices from {new Date(`${pricing.snapshot_date}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })}.{" "}
            <a className="link" href={`${index.repo}/blob/main/CONTRIBUTING.md`} target="_blank" rel="noopener noreferrer">Correct a number</a>
          </p>
        </div>
      </footer>

      <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-4 border-t border-line bg-panel pb-[env(safe-area-inset-bottom)] md:hidden">
        {NAV.map(({ href, label, icon: Icon, pages }) => {
          const current = pages.includes(route.page);
          return (
            <a key={href} href={href} aria-current={current ? "page" : undefined} className={`flex h-14 flex-col items-center justify-center gap-0.5 text-xs font-medium ${current ? "text-accent" : "text-mute"}`}>
              <Icon size={20} aria-hidden="true" /> {label}
            </a>
          );
        })}
      </nav>
      <Palette open={searching} onClose={closeSearch} />
    </div>
  );
}

function NavLink({ item, current }) {
  return (
    <a href={item.href} aria-current={current ? "page" : undefined} className={`flex items-center border-b-2 px-3 text-sm font-medium transition-colors ${current ? "border-accent text-ink" : "border-transparent text-mute hover:text-ink"}`}>
      {item.label}
    </a>
  );
}

export function NotFound() {
  return (
    <div>
      <h1 className="h-page">This page does not exist</h1>
      <p className="mt-3 text-mute">The guide may have been renamed.</p>
      <a href="#/patterns" className="btn mt-5">Browse all guides</a>
    </div>
  );
}
