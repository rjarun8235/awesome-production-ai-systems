import { useEffect, useState } from "react";

/** True if the browser can draw the 3D models. Checked once. */
let webgl;
export function hasWebGL() {
  if (webgl === undefined) {
    try {
      const gl = document.createElement("canvas").getContext("webgl2");
      webgl = Boolean(gl);
      gl?.getExtension("WEBGL_lose_context")?.loseContext();
    } catch {
      webgl = false;
    }
  }
  return webgl;
}

export function useMedia(query) {
  const [match, setMatch] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const m = window.matchMedia(query);
    const update = () => setMatch(m.matches);
    m.addEventListener("change", update);
    return () => m.removeEventListener("change", update);
  }, [query]);
  return match;
}
export const useReducedMotion = () => useMedia("(prefers-reduced-motion: reduce)");

// Embedded previews can block storage, and then even reading it throws.
export const storage = {
  get(key) { try { return JSON.parse(window.localStorage.getItem(key)); } catch { return null; } },
  set(key, value) { try { window.localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; } },
};
