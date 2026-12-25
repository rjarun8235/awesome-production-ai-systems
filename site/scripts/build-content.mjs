// Turns docs/*.md, the README index and the blueprint 05 data into JSON for the site.
// The Markdown stays the only source: nothing on the site is written twice.
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Marked } from "marked";
import { toMs } from "../src/lib/flow.js";

const SITE = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ROOT = resolve(SITE, "..");
const OUT = join(SITE, "src", "generated");
export const REPO = "https://github.com/rjarun8235/awesome-production-ai-systems";
const PAGES = "https://rjarun8235.github.io/awesome-production-ai-systems/";

// Same layers, same order as assets/production-ai-stack-map.svg.
const LAYERS = [
  { id: "experience", name: "Experience", patterns: ["10"] },
  { id: "safety", name: "Safety and policy", patterns: ["06"] },
  { id: "gateway", name: "Gateway and routing", patterns: ["04"] },
  { id: "orchestration", name: "Orchestration", patterns: ["02", "03"] },
  { id: "knowledge", name: "Knowledge and retrieval", patterns: ["01"] },
  { id: "inference", name: "Models and inference", patterns: ["09", "11"] },
  { id: "learning", name: "Data and learning", patterns: ["05", "08"] },
  { id: "operations", name: "Observability and incidents", patterns: ["07", "12"] },
];

const read = (path) => readFileSync(join(ROOT, path), "utf8").replace(/\r\n/g, "\n");
const must = (value, what) => {
  if (value === undefined || value === null || value.length === 0) throw new Error(`Missing ${what}`);
  return value;
};

/** GitHub's heading anchor algorithm, close enough for the headings in this repo. */
export const slugify = (text) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s/g, "-");

const escapeHtml = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const plain = (md) =>
  md
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\*\*|`/g, "")
    .replace(/(^|\s)\*([^*]+)\*/g, "$1$2")
    .trim();

/** Map a link found in `fromDir` to an in-site route, a GitHub URL, or itself. */
export function rewriteLink(href, fromDir, selfRoute) {
  if (href.startsWith(PAGES)) return `#${href.slice(PAGES.length).replace(/^#/, "") || "/"}`;
  if (/^[a-z]+:/i.test(href)) return href;
  const [path, anchor] = href.split("#");
  const suffix = anchor ? `/${anchor}` : "";
  if (path === "") return `#${selfRoute}${suffix}`;
  const target = posix.normalize(posix.join(fromDir, path)).replace(/\/$/, "");
  if (target === "site") return "#/calculator";
  if (target === "docs/00-decision-matrix.md") return `#/decision-matrix${suffix}`;
  if (target === "docs/12-postmortems-and-antipatterns/postmortems.md") return `#/postmortems${suffix}`;
  const guide = target.match(/^docs\/(\d\d-[a-z-]+)(?:\/README\.md)?$/);
  if (guide) return `#/patterns/${guide[1]}${suffix}`;
  return `${REPO}/blob/main/${target}${anchor ? `#${anchor}` : ""}`;
}

/** Render Markdown to blocks. Mermaid stays as source so the browser can draw it on demand. */
function render(markdown, fromDir, selfRoute) {
  const md = new Marked({
    gfm: true,
    renderer: {
      code({ text, lang }) {
        return `<pre tabindex="0"><code${lang ? ` class="language-${lang}"` : ""}>${escapeHtml(text)}</code></pre>\n`;
      },
      heading({ tokens, depth, text }) {
        return `<h${depth} id="${slugify(plain(text))}">${this.parser.parseInline(tokens)}</h${depth}>\n`;
      },
      link({ href, tokens }) {
        const url = rewriteLink(href, fromDir, selfRoute);
        const external = url.startsWith("#") ? "" : ' target="_blank" rel="noopener noreferrer"';
        return `<a href="${url.replace(/&/g, "&amp;").replace(/"/g, "&quot;")}"${external}>${this.parser.parseInline(tokens)}</a>`;
      },
      // Phones show each row as a labelled block (see .stack in index.css). Explicit roles keep it a table for screen readers.
      table(token) {
        const labels = token.header.map((c) => plain(c.text).replace(/"/g, "&quot;"));
        const inner = (c) => this.parser.parseInline(c.tokens);
        const head = token.header.map((c) => `<th role="columnheader">${inner(c)}</th>`).join("");
        const row = (r) => `<tr role="row">${r.map((c, i) => (i ? `<td role="cell" data-label="${labels[i]}"><div>${inner(c)}</div></td>` : `<td role="cell">${inner(c)}</td>`)).join("")}</tr>`;
        return `<div class="table-scroll stack" tabindex="0" role="region" aria-label="Table: ${labels[0] || "data"}"><table role="table"><thead role="rowgroup"><tr role="row">${head}</tr></thead><tbody role="rowgroup">${token.rows.map(row).join("")}</tbody></table></div>\n`;
      },
    },
  });
  return markdown
    .split(/^```mermaid\n([\s\S]*?)^```$/m)
    .map((part, i) => (i % 2 ? { type: "mermaid", code: part.trim() } : { type: "html", html: md.parse(part).trim() }))
    .filter((b) => b.code || b.html);
}

const tableRows = (md) =>
  md
    .split("\n")
    .filter((l) => l.startsWith("|") && !/^\|[\s:|-]+\|$/.test(l))
    .map((l) => l.slice(1, -1).split("|").map((c) => c.trim()));

const splitSections = (md) => {
  const [intro, ...rest] = md.split(/^## /m);
  return {
    intro,
    sections: rest.map((s) => {
      const nl = s.indexOf("\n");
      return { title: s.slice(0, nl).trim(), body: s.slice(nl + 1).trim() };
    }),
  };
};

const listAfter = (md, label) => {
  const chunk = md.split(`**${label}**`)[1] ?? "";
  return chunk
    .split(/\n\*\*/)[0]
    .split("\n")
    .filter((l) => l.startsWith("- "))
    .map((l) => l.slice(2));
};

/** Rows of the "p50 | p95" tables, so the site can draw them and the models can count with them. */
function parseNumbers(md, inline) {
  let on = false;
  const rows = [];
  for (const line of md.split("\n")) {
    if (!line.startsWith("|")) { on = false; continue; }
    const cells = tableRows(line)[0];
    if (!cells) continue;
    if (cells[1] === "p50" && cells[2] === "p95") { on = true; continue; }
    if (on) rows.push({ metric: plain(cells[0]), p50: plain(cells[1]), p95: plain(cells[2]), p50ms: toMs(cells[1]), p95ms: toMs(cells[2]), basis: inline(cells[3]) });
  }
  return rows;
}

/** Guide 12 lists which postmortem belongs to which guide. */
const postmortemsByGuide = () => {
  const map = {};
  for (const [, id, guide] of read("docs/12-postmortems-and-antipatterns/README.md").matchAll(/^\| \[(PM-\d\d)\].*\| \[(\d\d)\]\(/gm)) (map[guide] ??= []).push(id);
  return map;
};

function parseGuide(slug, indexRow, related, postmortems) {
  const dir = `docs/${slug}`;
  const route = `/patterns/${slug}`;
  const source = read(`${dir}/README.md`);
  const inline = (md) => render(md, dir, route).map((b) => b.html).join("").replace(/^<p>|<\/p>$/g, "");
  const { intro, sections } = splitSections(source);
  const [, number, title] = must(intro.match(/^# (\d\d)\. (.+)$/m), `${slug} title`);
  const summary = intro.split("\n").slice(1).join("\n").trim();
  const by = (n) => must(sections.find((s) => s.title.startsWith(`${n}.`))?.body, `${slug} section ${n}`);

  const failures = tableRows(by(4)).slice(1).map(([mode, symptom, cause, fix]) => ({ mode, symptom, cause, fix }));
  const checklist = by(5).split("\n").filter((l) => l.startsWith("- [ ] ")).map((l) => l.slice(6));
  const traps = by(6).split(/^### /m).slice(1).map((t) => {
    const [head, ...body] = t.split("\n");
    const [wrong, right] = body.join("\n").split("**High-bar answer:**");
    return {
      question: plain(head.replace(/^Trap \d+: /, "")).replace(/^"|"$/g, ""),
      wrong: inline(wrong.replace("**Sounds right:**", "").trim()),
      right: render(must(right, `${slug} trap answer`).trim(), dir, route)[0].html,
    };
  });
  const remember = must(by(1).match(/\*\*The one thing to remember:\*\* (.+)/)?.[1], `${slug} remember`);

  // The p50/p95 tables are drawn as bars, so take them out of the section text.
  const budget = by(3).split("\n").reduce((acc, line) => {
    const isHead = /^\|[^|]+\| p50 \| p95 \|/.test(line);
    if (isHead) acc.skip = true;
    else if (!line.startsWith("|")) acc.skip = false;
    if (!acc.skip) acc.lines.push(line);
    return acc;
  }, { lines: [], skip: false }).lines.join("\n");
  // Section 4 becomes an accordion. Keep any text around its table.
  const aroundFailures = by(4).split("\n").filter((l) => !l.startsWith("|")).join("\n").trim();
  const words = source.replace(/^```[\s\S]*?^```$/gm, "").split(/\s+/).length;

  const guide = {
    slug,
    number,
    title,
    summary: inline(summary),
    remember: inline(remember),
    minutes: Math.max(1, Math.round(words / 230)),
    numbers: parseNumbers(by(3), inline),
    failures: failures.map((f) => ({ id: slugify(plain(f.mode)), mode: plain(f.mode), symptom: inline(f.symptom), cause: inline(f.cause), fix: inline(f.fix) })),
    postmortems: related.map((id) => { const { title, anchor, impact } = must(postmortems.find((p) => p.id === id), id); return { id, title, anchor, impact }; }),
    useWhen: listAfter(by(1), "Use it when").map(inline),
    avoidWhen: listAfter(by(1), "Do not use it when").map(inline),
    sections: sections.map((s) => ({
      id: slugify(plain(s.title)),
      title: s.title.replace(/^\d\. /, "").replace(" (30-Second Summary)", ""),
      kind: s.title.startsWith("1.") ? "summary" : s.title.startsWith("3.") ? "numbers" : s.title.startsWith("4.") ? "failures" : s.title.startsWith("5.") ? "checklist" : s.title.startsWith("6.") ? "traps" : "prose",
      blocks: /^[156]\./.test(s.title) ? [] : render(s.title.startsWith("3.") ? budget : s.title.startsWith("4.") ? aroundFailures : s.body, dir, route),
    })),
    checklist: checklist.map(inline),
    checklistText: checklist.map(plain),
    traps,
    source: `${REPO}/blob/main/${dir}/README.md`,
  };

  const layer = must(LAYERS.find((l) => l.patterns.includes(number)), `${slug} layer`);
  const card = {
    slug,
    number,
    title,
    layer: layer.id,
    layerName: layer.name,
    problem: plain(indexRow[1]),
    lever: plain(indexRow[2]),
    remember: plain(remember),
    summary: plain(summary),
    minutes: guide.minutes,
    failures: failures.map((f) => ({ id: slugify(plain(f.mode)), mode: plain(f.mode), symptom: plain(f.symptom), text: plain(`${f.cause} ${f.fix}`) })),
    text: plain(sections.map((s) => s.body.replace(/^```[\s\S]*?^```$/gm, "")).join(" ")).replace(/[|#\n-]+/g, " ").toLowerCase(),
  };
  return { guide, card, traps: traps.length, failures: failures.length };
}

function parsePostmortems() {
  const md = read("docs/12-postmortems-and-antipatterns/postmortems.md");
  return [...md.matchAll(/^## (PM-\d\d): (.+)\n([\s\S]*?)(?=^## )/gm)].map(([, id, title, body]) => ({
    id,
    title,
    anchor: slugify(`${id}: ${title}`),
    impact: plain(body.match(/\*\*Impact:\*\* (.+)/)[1]),
    text: plain(body).toLowerCase(),
  }));
}

function parseDecisionMatrix() {
  const { sections } = splitSections(read("docs/00-decision-matrix.md"));
  const rows = (title) => tableRows(must(sections.find((s) => s.title === title)?.body, title));
  const [head, ...questions] = rows("Score your problem");
  // The first question is a gate: yes means plain code, so it has no points.
  const gate = must(read("docs/00-decision-matrix.md").match(/\*\*Question 1:\*\* (.+?\?)/)?.[1], "Question 1");
  return {
    options: head.slice(1),
    questions: [
      { text: plain(gate), points: head.slice(1).map(() => 0) },
      ...questions.map(([text, ...points]) => ({ text: plain(text), points: points.map((p) => Number(p.replace("−", "-"))) })),
    ],
    costs: rows("What each choice costs").slice(1).map(([approach, cost, latency, fixes, not, page]) => ({
      approach: plain(approach), cost: plain(cost), latency: plain(latency), fixes: plain(fixes), not: plain(not), page: plain(page),
    })),
    exits: rows("Exit criteria: when to move up").slice(1).map(([at, until, next]) => ({ at: plain(at), until: plain(until), next: plain(next) })),
  };
}

export function buildContent() {
  const index = Object.fromEntries(
    tableRows(read("README.md").split("## Master Index")[1].split("\n### ")[0])
      .filter((r) => /^\[\d\d\./.test(r[0]))
      .map((r) => [r[0].slice(1, 3), r]),
  );
  const slugs = readdirSync(join(ROOT, "docs"), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  const postmortems = parsePostmortems();
  const related = postmortemsByGuide();
  const guides = slugs.map((slug) => parseGuide(slug, must(index[slug.slice(0, 2)], `README index row for ${slug}`), related[slug.slice(0, 2)] ?? [], postmortems));
  const page = (path, route) => {
    const md = read(path);
    return {
      title: plain(md.match(/^# (.+)$/m)[1]),
      blocks: render(md.replace(/^# .+\n/, ""), posix.dirname(path), route),
      source: `${REPO}/blob/main/${path}`,
    };
  };
  return {
    index: { repo: REPO, layers: LAYERS, patterns: guides.map((g) => g.card), postmortems },
    decision: parseDecisionMatrix(),
    guides: guides.map((g) => g.guide),
    pages: {
      "decision-matrix": page("docs/00-decision-matrix.md", "/decision-matrix"),
      postmortems: page("docs/12-postmortems-and-antipatterns/postmortems.md", "/postmortems"),
    },
    pricing: JSON.parse(read("blueprints/05_cost_latency_simulator/data/pricing.json")),
    workloads: JSON.parse(read("blueprints/05_cost_latency_simulator/data/workloads.json")),
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const content = buildContent();
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(join(OUT, "docs"), { recursive: true });
  const save = (name, data) => writeFileSync(join(OUT, name), JSON.stringify(data));
  save("index.json", content.index);
  save("decision.json", content.decision);
  save("pricing.json", content.pricing);
  save("workloads.json", content.workloads);
  for (const g of content.guides) save(`docs/${g.slug}.json`, g);
  for (const [name, p] of Object.entries(content.pages)) save(`docs/${name}.json`, p);
  console.log(`Generated ${content.guides.length} guides, ${content.index.postmortems.length} postmortems, ${content.decision.questions.length} wizard questions`);
}
