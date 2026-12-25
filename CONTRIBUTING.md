# Contributing

The bar for this repo is simple: **would this page help an on-call engineer at 3 AM?** If yes, send it. If it is a link with a description, it belongs somewhere else.

## Three ways to help, smallest first

| Contribution | Effort | What we need |
|---|---|---|
| Fix a number | 5 minutes | The new value, a public source, and the date you checked it. No time for a PR? [Report it](../../issues/new?template=correct-a-number.yml) |
| Add a failure mode or postmortem | 30 minutes | Symptom, root cause, fix, and how you would have caught it earlier |
| Propose a pattern | A few hours | An accepted [pattern proposal](../../issues/new?template=propose-pattern.yml), then a PR using the template below |

You do not need permission to fix a number, a typo or a bug. For a new pattern, open the proposal first so nobody writes 2,000 words that overlap an existing page.

Questions and war stories go in [Discussions](../../discussions). Vulnerabilities go through the [private form](SECURITY.md).

## Rules that keep the quality up

1. **Every number has a label.** Use one of these five, exactly:
   - *Cited*: link the public source inline, next to the number.
   - *Measured*: code was timed or scored. Link the command in `blueprints/` that reproduces it, and say so next to the number if the data or the model is a mock.
   - *Simulated*: output of the simulator from stated inputs. Link the command. Everything from blueprint 05 is this, never *Measured*.
   - *Planning estimate*: say so, and state the assumption that would change it.
   - *Derived*: arithmetic on numbers already on the page. Show the arithmetic.
2. **Every failure mode has a concrete fix.** "Improve the prompt" and "add monitoring" are not fixes. Name the check, the threshold and where it runs.
3. **Say when not to use it.** A pattern with no downsides has not been used in production.
4. **Blueprint code runs offline.** `pytest` must pass with no API key and no network.
5. **No vendor pitch.** Disclose it if you work for a product you mention.
6. **No confidential material.** Composite the scenario, change the numbers, remove the names.

## Local setup

```bash
git clone https://github.com/rjarun8235/awesome-production-ai-systems.git
cd awesome-production-ai-systems
python -m venv .venv && source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install ruff pytest -r blueprints/01_hybrid_rag_with_reranker/requirements.txt \
  -r blueprints/02_resilient_llm_gateway/requirements.txt \
  -r blueprints/03_eval_harness_ci/requirements.txt \
  -r blueprints/04_tool_agent_with_guardrails/requirements.txt \
  -r blueprints/05_cost_latency_simulator/requirements.txt
```

Run what CI runs:

```bash
ruff check . && ruff format --check .
pytest
python .github/scripts/check_docs.py          # 7-section template, tables, internal links, anchors
cd site && npm ci && npm run validate:mermaid && npm test && npm run build
```

External links are not checked on pull requests, because third-party sites rate-limit bots. A weekly job checks them and opens an issue when one is gone.

## Pattern template

Copy this into `docs/NN-your-pattern/README.md`. The headings are enforced by `check_docs.py`, so keep them exactly as written.

````markdown
# NN. Pattern Name

One sentence: the problem this solves and what goes wrong without it.

## 1. Bottom Line (30-Second Summary)

**Use it when** (2–4 bullets with thresholds, not adjectives)

**Do not use it when** (2–4 bullets, each with the simpler alternative)

## 2. Reference Architecture

```mermaid
flowchart TD
    A[Client] --> B[Your component]
    B -.->|fallback| C[Degraded path]
```

Explain the two or three decisions the diagram encodes. Show the fallback path, and where it rejoins the main one. Draw top-down (`flowchart TD`): GitHub shrinks wide diagrams until nobody can read them.

## 3. Production Numbers & Budget Table

| Metric | p50 | p95 | Basis |
|---|---|---|---|
| End-to-end latency | | | Cited / Measured / Simulated / Planning estimate / Derived |

Include cost per 1K requests, the failure budget, and the first bottleneck you hit at scale.

## 4. Top 5 Production Failure Modes & Mitigations

| Failure Mode | Symptom | Root Cause | Concrete Fix |
|---|---|---|---|

## 5. Implementation Checklist

- [ ] 8–10 checks that someone can verify, not aspirations

## 6. Staff / Principal Interview Traps

Three questions. For each: the question, the answer that sounds right and fails, and the high-bar answer.

## 7. Runnable Blueprint Link

Link the matching folder in `blueprints/`, or say plainly that there is none and point to the closest one.

## Further Reading

3–6 public links, each with a clause on what it adds.
````

## Postmortem template

Add postmortems to [`docs/12-postmortems-and-antipatterns/postmortems.md`](docs/12-postmortems-and-antipatterns/postmortems.md):

```markdown
## PM-NN: Title that names the mechanism, not the symptom

- **Type:** Composite scenario | Public incident (link)
- **Impact:** who was affected, for how long, what it cost
- **Trigger:** the change or event
- **Root cause:** the design decision that let the trigger become an outage
- **Why it was not caught:** the missing signal
- **Fix:** what stopped it, then what stops the whole class
- **Detection you can add today:** one alert or test, with a threshold
```

## Pull request flow

1. Fork, branch, commit. Small PRs are reviewed faster.
2. Fill in the PR checklist. Reviewers check numbers first, prose second.
3. **All checks** must be green before a merge. If this is your first PR here, the checks wait until the maintainer starts them.
4. Your PR becomes one commit, and its title becomes the commit message. Write the title as the change: "docs: correct the rerank price in guide 01".

What runs on every PR:

| Check | What it proves |
|---|---|
| Blueprints | Lint, format and tests on Python 3.11 and 3.14, with no API key. The eval gate still blocks a bad prompt |
| Docs | Guides follow the template, internal links resolve, diagrams parse |
| Pattern Explorer | Site tests pass and the site builds |
| New dependencies | Nothing you add has a known high-severity vulnerability |

After a merge, the [explorer](https://rjarun8235.github.io/awesome-production-ai-systems/) updates by itself.

By contributing you agree that your work is released under the [MIT License](LICENSE), and that you will follow the [Code of Conduct](CODE_OF_CONDUCT.md).
