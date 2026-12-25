# 03. Eval Harness and CI Release Gate

Decides whether a prompt or model change may ship, and exits non-zero when it may not. Standard library statistics, no eval platform. Pattern guide: [Evals and Regression CI](../../docs/05-evals-and-regression-ci/README.md).

## Run it

```bash
cd blueprints/03_eval_harness_ci
pip install -r requirements.txt
python main.py          # prompt v2 against v1: SHIP, exit 0
```

```bash
python main.py --candidate v3   # BLOCK, exit 1
python main.py --calibrate      # may the judge block a release?
python main.py --power          # how many cases do you need?
python -m pytest
```

## The candidate that looks better and is not

Prompt v3 is a "warmer" rewrite. Its average pass rate is higher than v1's, and it quietly stops escalating large refunds:

| Check | Result | Detail |
|---|---|---|
| Critical cases | FAIL | 4 of 16 critical cases got worse |
| Overall pass rate | FAIL | +6.7% (95% CI -5.0% to +18.3%) |
| Worst slice | FAIL | high-value-refund -80% |
| Cost per 1K requests | PASS | $0.31 to $0.53 |
| Judged reply quality | FAIL | -26.7%, judge kappa 0.82 |

A gate on the average alone would have shipped it.

## How the gate decides

| Check | Rule | Why |
|---|---|---|
| Critical cases | None may get worse | A security miss is not offset by three better how-to answers |
| Overall pass rate | Lower bound of the paired 95% interval stays above −2 points | A point estimate on 60 cases is mostly noise |
| Worst slice | No slice loses more than 15 points | Averages hide the customer segment you just broke |
| Cost | Under an absolute budget per 1K requests | Relative growth punishes cheap baselines |
| Judged quality | Blocks only when judge kappa is at least 0.6 | An uncalibrated judge is an opinion |
| Provider errors | More than 5% means INCONCLUSIVE, exit 2 | If outages look like bad prompts, people re-run until green |

Thresholds live in `Policy` in [`eval_harness/gate.py`](eval_harness/gate.py).

## Calibrating the judge

`--calibrate` grades the same 40 human-labelled replies with two judge prompts:

| Judge prompt | Raw agreement | Cohen's kappa | Keeps good replies | Catches bad replies |
|---|---|---|---|---|
| "Is this a good reply?" | 78% | 0.24 | 100% | 18% |
| Three-point rubric | 92% | 0.82 | 93% | 91% |

78% agreement sounds usable. It misses four out of five bad replies, because most replies are good and the judge says PASS to anything long.

## Use it on a real model

```bash
export LLM_MODE=openai OPENAI_API_KEY=... OPENAI_MODEL=...
python main.py --candidate v2 --trials 3 --report report.md
```

`LLM_MODE=ollama` uses a local model instead. Without `LLM_MODE` the mock runs, even if a key is set, so a paid run is always a choice.

**Mock mode tests the gate, not a model.** The mock is a set of rules that reads the prompt text: delete the injection rule from `prompts/v2.md` and the injection cases fail. Labels in `data/` were written for this repo. Replace `data/golden.jsonl` with cases from your own traces, starting with the ones that caused incidents.

## Wire it into CI

This repo's own [`ci.yml`](../../.github/workflows/ci.yml) runs both candidates and fails if v3 gets through. In your repo, run mock mode on every push and the real model on pull requests that touch prompts, tools or model configuration.
