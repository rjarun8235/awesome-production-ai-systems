// Parses every ```mermaid block in the repo with the same Mermaid version the site ships.
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SKIP = new Set(["node_modules", ".git", "dist", ".venv"]);

// Mermaid sanitises labels through DOMPurify, which needs a window.
const { window } = new JSDOM("");
globalThis.window = window;
globalThis.document = window.document;
const { default: mermaid } = await import("mermaid");
mermaid.initialize({ startOnLoad: false });

const files = readdirSync(ROOT, { recursive: true, withFileTypes: true })
  .filter((e) => e.isFile() && e.name.endsWith(".md"))
  .map((e) => join(e.parentPath, e.name))
  .filter((p) => !relative(ROOT, p).split(/[\\/]/).some((part) => SKIP.has(part)))
  .sort();

let count = 0;
let failed = 0;
for (const file of files) {
  const text = readFileSync(file, "utf8").replace(/\r\n/g, "\n");
  for (const match of text.matchAll(/^```mermaid\n([\s\S]*?)^```$/gm)) {
    count += 1;
    const line = text.slice(0, match.index).split("\n").length;
    try {
      await mermaid.parse(match[1]);
    } catch (error) {
      failed += 1;
      console.error(`${relative(ROOT, file)}:${line}\n  ${String(error.message ?? error).split("\n").slice(0, 3).join("\n  ")}`);
    }
  }
}
console.log(`${count} Mermaid diagrams, ${failed} invalid`);
process.exit(failed || count === 0 ? 1 : 0);
