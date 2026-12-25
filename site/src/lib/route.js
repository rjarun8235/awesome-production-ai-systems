import { useEffect, useState } from "react";

// Hash routes need no server rewrites, so the build runs on GitHub Pages as plain files.
export function parseRoute(hash) {
  const parts = hash.replace(/^#\/?/, "").split("/").filter(Boolean).map(decodeURIComponent);
  const [page = "home", a, b] = parts;
  if (page === "home") return { page };
  if (page === "patterns") return a ? { page: "guide", slug: a, anchor: b } : { page: "patterns" };
  if (page === "wizard" || page === "calculator") return { page };
  if (page === "decision-matrix" || page === "postmortems") return { page: "doc", slug: page, anchor: a };
  return { page: "missing" };
}

export function useRoute() {
  const [route, setRoute] = useState(() => parseRoute(window.location.hash));
  useEffect(() => {
    const update = () => setRoute(parseRoute(window.location.hash));
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);
  return route;
}

export const guideHref = (slug, anchor) => `#/patterns/${slug}${anchor ? `/${anchor}` : ""}`;
