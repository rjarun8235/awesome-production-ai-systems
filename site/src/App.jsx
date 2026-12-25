import { ExternalLink, Moon, Sun } from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";
import index from "./generated/index.json";
import pricing from "./generated/pricing.json";
import { useRoute } from "./lib/route.js";
import Patterns from "./pages/Patterns.jsx";

const Document = lazy(() => import("./pages/Document.jsx"));
const Wizard = lazy(() => import("./pages/Wizard.jsx"));
const Calculator = lazy(() => import("./pages/Calculator.jsx"));

const NAV = [
  { href: "#/", label: "Patterns", pages: ["patterns", "guide", "doc"] },
  { href: "#/wizard", label: "Wizard", pages: ["wizard"] },
  { href: "#/calculator", label: "Calculator", pages: ["calculator"] },
];

const TITLES = { patterns: "Patterns", wizard: "Decision wizard", calculator: "Cost and latency calculator" };

export default function App() {
  const route = useRoute();
  const [dark, setDark] = useState(() => document.documentElement.classList.contains("dark"));
  const [query, setQuery] = useState("");
  const [layer, setLayer] = useState("");

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
  }, [dark]);

  useEffect(() => {
    if (TITLES[route.page]) document.title = `${TITLES[route.page]} | Production AI Systems`;
    if (!route.anchor) window.scrollTo({ top: 0, behavior: "instant" });
  }, [route.page, route.slug, route.anchor]);

  return (
    <div className="flex min-h-screen flex-col">
      <a href="#main" onClick={(e) => { e.preventDefault(); document.getElementById("main").focus(); }} className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded focus:bg-panel focus:p-3">
        Skip to content
      </a>
      <header className="sticky top-0 z-20 border-b border-line bg-bg">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 px-4 sm:px-6">
          <a href="#/" className="flex min-h-11 items-center text-sm font-semibold sm:min-h-14">Production AI Systems</a>
          <nav aria-label="Main" className="order-last -mx-1 flex w-full gap-1 sm:order-none sm:mx-0 sm:w-auto">
            {NAV.map((item) => {
              const current = item.pages.includes(route.page);
              return (
                <a
                  key={item.href}
                  href={item.href}
                  aria-current={current ? "page" : undefined}
                  className={`flex min-h-11 items-center border-b-2 px-3 text-sm transition-colors sm:min-h-14 ${current ? "border-accent font-medium text-ink" : "border-transparent text-mute hover:text-ink"}`}
                >
                  {item.label}
                </a>
              );
            })}
          </nav>
          <div className="ml-auto flex items-center">
            <a href={index.repo} target="_blank" rel="noopener noreferrer" className="flex min-h-11 items-center gap-1.5 px-3 text-sm text-mute hover:text-ink">
              GitHub <ExternalLink size={14} aria-hidden="true" />
            </a>
            <button type="button" onClick={() => setDark(!dark)} aria-label={dark ? "Use light theme" : "Use dark theme"} title={dark ? "Use light theme" : "Use dark theme"} className="flex size-11 items-center justify-center text-mute hover:text-ink">
              {dark ? <Sun size={18} aria-hidden="true" /> : <Moon size={18} aria-hidden="true" />}
            </button>
          </div>
        </div>
      </header>

      <main id="main" tabIndex={-1} className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 outline-none sm:px-6">
        <Suspense fallback={<p className="text-mute">Loading…</p>}>
          {route.page === "patterns" && <Patterns query={query} setQuery={setQuery} layer={layer} setLayer={setLayer} />}
          {(route.page === "guide" || route.page === "doc") && <Document key={route.slug} slug={route.slug} anchor={route.anchor} isGuide={route.page === "guide"} dark={dark} />}
          {route.page === "wizard" && <Wizard />}
          {route.page === "calculator" && <Calculator />}
          {route.page === "missing" && <NotFound />}
        </Suspense>
      </main>

      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-6xl flex-wrap justify-between gap-x-8 gap-y-2 px-4 py-6 text-sm text-mute sm:px-6">
          <p>By Raj Arun, Head of Tech &amp; AI. MIT License.</p>
          <p>
            List prices from {new Date(`${pricing.snapshot_date}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })}.{" "}
            <a className="text-accent underline underline-offset-2" href={`${index.repo}/blob/main/CONTRIBUTING.md`} target="_blank" rel="noopener noreferrer">Correct a number</a>
          </p>
        </div>
      </footer>
    </div>
  );
}

export function NotFound() {
  return (
    <div>
      <h1 className="text-xl font-semibold">This page does not exist</h1>
      <p className="mt-2 text-mute">The guide may have been renamed.</p>
      <a href="#/" className="btn mt-4">Browse all patterns</a>
    </div>
  );
}
