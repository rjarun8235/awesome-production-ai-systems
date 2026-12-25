// Pure logic behind the interactive models: routes on the board, scenario state and clock.
// No three.js in here, so node:test can check every scene.

const list = (v) => (v === undefined ? [] : [v].flat());

/** Corner points of an edge. Edges run along the grid; `first` says which axis comes first. */
function corners(nodes, { a, b, first = "x", via }) {
  const A = nodes[a].at;
  const B = nodes[b].at;
  if (via) return [A, ...via, B];
  if (A[0] === B[0] || A[1] === B[1]) return [A, B];
  return [A, first === "x" ? [B[0], A[1]] : [A[0], B[1]], B];
}

/** Dense points along an edge with rounded corners. */
export function edgePoints(nodes, edge, radius = 0.7, step = 0.1) {
  const c = corners(nodes, edge);
  const path = [c[0]];
  for (let i = 1; i < c.length - 1; i += 1) {
    const [p, q, r] = [c[i - 1], c[i], c[i + 1]];
    const toward = (from, to) => {
      const l = Math.hypot(to[0] - from[0], to[1] - from[1]);
      const k = Math.min(radius, l / 2) / l;
      return [from[0] + (to[0] - from[0]) * k, from[1] + (to[1] - from[1]) * k];
    };
    const s = toward(q, p);
    const e = toward(q, r);
    for (let k = 0; k <= 8; k += 1) {
      const t = k / 8;
      path.push([0, 1].map((d) => (1 - t) ** 2 * s[d] + 2 * (1 - t) * t * q[d] + t ** 2 * e[d]));
    }
  }
  path.push(c.at(-1));
  const out = [path[0]];
  for (let i = 1; i < path.length; i += 1) {
    const [p, q] = [path[i - 1], path[i]];
    const n = Math.max(1, Math.round(Math.hypot(q[0] - p[0], q[1] - p[1]) / step));
    for (let k = 1; k <= n; k += 1) out.push([p[0] + ((q[0] - p[0]) * k) / n, p[1] + ((q[1] - p[1]) * k) / n]);
  }
  return out;
}

/** Shortest route between two nodes. Edges work in both directions, because answers travel back. */
export function findPath({ edges }, from, to) {
  const seen = new Map([[from, null]]);
  const queue = [from];
  while (queue.length) {
    const at = queue.shift();
    if (at === to) break;
    edges.forEach((e, index) => {
      const next = e.a === at ? e.b : e.b === at ? e.a : null;
      if (next && !seen.has(next)) {
        seen.set(next, { index, reverse: e.b === at, prev: at });
        queue.push(next);
      }
    });
  }
  if (!seen.get(to)) return null;
  const path = [];
  for (let at = to; at !== from; at = seen.get(at).prev) path.unshift(seen.get(at));
  return path;
}

/** Which way each step moved, and which parts are broken, after step `index`. */
export function stateAt(steps, index) {
  let at = [];
  let states = {};
  const history = [];
  steps.slice(0, index + 1).forEach((s) => {
    const to = list(s.to);
    history.push({ from: s.jump ? [] : s.from ? list(s.from) : at, to, bad: Boolean(s.bad) });
    if (to.length) at = to;
    states = { ...states, ...s.set };
  });
  return { states, history };
}

const UNITS = { ms: 1, s: 1000, min: 60e3, h: 3600e3, days: 86400e3, day: 86400e3, weeks: 604800e3, week: 604800e3 };

/** "250 ms" to 250. Values that are not a single duration give null. */
export function toMs(text) {
  const m = String(text).trim().match(/^(<\s*)?([\d.,]+)\s*(ms|s|min|h|days?|weeks?)$/);
  return m ? Number(m[2].replace(",", "")) * UNITS[m[3]] : null;
}

/**
 * Time on the clock after each step, from the p50 column of the guide.
 * `rows` adds those rows. `until` sets the clock to a measured total instead.
 */
export function clockFor(steps, numbers) {
  const p50 = (metric) => {
    const row = numbers.find((r) => r.metric === metric);
    if (!row) throw new Error(`No row "${metric}" in the guide's tables`);
    return row.p50ms;
  };
  let elapsed = null;
  return steps.map((s) => {
    const before = elapsed;
    if (s.until) elapsed = p50(s.until);
    else if (s.rows) elapsed = (elapsed ?? 0) + list(s.rows).reduce((n, r) => n + p50(r), 0);
    return { elapsed, added: elapsed === before ? null : elapsed - (before ?? 0) };
  });
}

/** The steps of a scenario. A failure has two versions: without the fix, and with it. */
export const stepsOf = (scenario, fixed) => scenario.steps ?? (fixed ? scenario.fixed : scenario.broken);
export const outcomeOf = (scenario, fixed) => (scenario.steps ? scenario.outcome : fixed ? scenario.fixedOutcome : scenario.brokenOutcome);
