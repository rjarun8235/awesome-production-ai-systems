// Small weighted search. Every word must match somewhere, and a failure mode that matches is
// returned with the card, because people search for symptoms.

const STOP = new Set(["a", "an", "the", "of", "in", "on", "to", "is", "my", "our", "and", "or", "for", "with"]);

export const tokenize = (query) =>
  query
    .toLowerCase()
    .split(/[^\p{L}\p{N}@%$.]+/u)
    .filter((t) => t && !STOP.has(t))
    .map((t) => (t.length > 4 ? t.replace(/(ies|es|s)$/, (m) => (m === "ies" ? "i" : "")) : t));

const has = (text, token) => text.includes(token);
const count = (text, tokens) => tokens.filter((t) => has(text, t)).length;

function scoreFields(tokens, fields) {
  let total = 0;
  for (const token of tokens) {
    const weight = Math.max(0, ...fields.map(([text, w]) => (has(text.toLowerCase(), token) ? w : 0)));
    if (weight === 0) return 0;
    total += weight;
  }
  return total;
}

export function searchPatterns(patterns, query, layer) {
  const tokens = tokenize(query);
  const pool = layer ? patterns.filter((p) => p.layer === layer) : patterns;
  if (tokens.length === 0) return pool.map((pattern) => ({ pattern, match: null }));
  return pool
    .map((pattern) => {
      const base = scoreFields(tokens, [
        [pattern.title, 10],
        [pattern.problem, 7],
        [`${pattern.summary} ${pattern.remember} ${pattern.lever}`, 5],
        [pattern.text, 1],
      ]);
      let match = null;
      let best = 0;
      for (const f of pattern.failures) {
        const strong = count(`${f.mode} ${f.symptom}`.toLowerCase(), tokens);
        const hits = count(`${f.mode} ${f.symptom} ${f.text}`.toLowerCase(), tokens);
        const value = hits === tokens.length ? 4 + 4 * strong : 0;
        if (value > best) [best, match] = [value, f];
      }
      return { pattern, match, score: base + best };
    })
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score || a.pattern.number.localeCompare(b.pattern.number));
}

export function searchPostmortems(postmortems, query) {
  const tokens = tokenize(query);
  if (tokens.length === 0) return [];
  return postmortems
    .map((pm) => ({ pm, score: scoreFields(tokens, [[pm.title, 5], [pm.impact, 3], [pm.text, 1]]) }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 4)
    .map((r) => r.pm);
}
