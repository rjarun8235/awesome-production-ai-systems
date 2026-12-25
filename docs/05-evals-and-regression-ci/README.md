# 05. Evals and Regression CI

Decide whether a prompt, model or retrieval change is safe to ship by measuring it, with the uncertainty shown. Without this, every release is a vibe check and regressions are reported by customers.

## 1. Bottom Line (30-Second Summary)

**Use it when**

- An LLM output reaches a user or triggers an action. That is everyone, from the first release.
- You change prompts, models, tools or retrieval more than once a quarter.
- A provider can change the model behind your alias.

**Do not use it when**

- A unit test would do. Schema validity, required fields and forbidden words are assertions, not judgements.
- You have not read 50 real outputs yet. Read them first. The metrics you need are in there.
- You plan to buy a generic "helpfulness" score. It moves for reasons unrelated to your product.

**The one thing to remember:** the gate must be able to say "I can't tell". A 60-case suite cannot see a 3-point regression, however green it looks.

## 2. Reference Architecture

```mermaid
flowchart TD
    subgraph Build the set
        PR[Production traces] --> SAMP[Stratified sample]
        INC[Incidents] --> SAMP
        SAMP --> LAB[Two people label, disagreements resolved]
        LAB --> GOLD[(Golden set, versioned)]
    end
    subgraph Every pull request
        CH[Prompt or model change] --> RUN[Run baseline and candidate on the same cases, 3 trials]
        GOLD --> RUN
        RUN --> CACHE[(Response cache by content hash)]
        RUN --> DET[Code checks: schema, facts, limits]
        RUN --> JUD[Calibrated judge]
        JUD -.->|judge unavailable| HOLD[Hold: no verdict, do not pass]
        DET --> STAT[Paired bootstrap per slice]
        JUD --> STAT
        STAT --> GATE{Gate}
        GATE -->|critical slice worse| BLOCK[Block]
        GATE -->|interval too wide| MORE[Inconclusive: add cases]
        GATE -->|better or equal within margin| SHIP[Canary 5%]
    end
    SHIP --> MON[Online metrics]
    MON -->|failures become cases| INC
```

**Decisions the diagram encodes**

1. **Paired comparison.** Baseline and candidate answer the same cases, so case difficulty cancels out. This needs far fewer cases than comparing two averages.
2. **Slices with vetoes.** An average hides the one that matters. In the blueprint, candidate v3 looks 6.7 points better overall and fails 4 of 16 critical cases.
3. **Code before judges.** Use a model judge only for what code cannot check.
4. **A judge outage holds the release.** Treating missing verdicts as passes is how a gate becomes decoration.

**Calibrate the judge or do not use it.** GPT-4 judges agreed with humans over 80% of the time in the original study ([Zheng et al.](https://arxiv.org/html/2306.05685v1)), but raw agreement flatters: one analysis found it exceeds chance-corrected agreement by 33–41 points ([arXiv 2606.19544](https://arxiv.org/html/2606.19544v1)). If 85% of replies are good, a judge that always says "good" scores 85%. Report Cohen's kappa and the share of bad replies caught.

## 3. Production Numbers & Budget Table

| Metric | p50 | p95 | Basis |
|---|---|---|---|
| Code-only checks, full suite | 10 s | 30 s | Planning estimate: responses cached |
| Eval on a pull request, 360 calls | 3 min | 8 min | Planning estimate: 60 cases × 2 versions × 3 trials, 10 in parallel |
| Nightly full suite, 1,000 cases | 20 min | 45 min | Planning estimate: same parallelism, two trials |

| Budget item | Value | Basis |
|---|---|---|
| Cost per pull request | About $3.50 | Planning estimate: 360 answers plus 360 judge calls on a mid-size model |
| Cost per 1K judged requests in production sampling | About $5 | Planning estimate: 1,500 tokens in and 200 out per judgement on a mid-size tier, rounded up for retries |
| Judge quality, plain prompt | 78% raw agreement, kappa 0.24, catches 18% of bad replies | Measured on a mock judge and 40 replies labelled for this repo: `python main.py --calibrate` in [blueprint 03](../../blueprints/03_eval_harness_ci/README.md). It describes the harness, not a real model |
| Judge quality, rubric with evidence | 92%, kappa 0.82, catches 91% | Measured on the same mock and labels, same command |
| Acceptable judge | Kappa ≥ 0.6 and ≥ 80% of bad replies caught, on 100+ human labels | Planning estimate |
| Failure budget | At most 1 escaped regression per quarter. Every one becomes a case | Planning estimate |
| First bottleneck | Human labels: about 60 per person-hour for simple rubrics, 15 for expert domains | Planning estimate |

**How many cases do you need?** Paired design, 80% power, 95% confidence, computed with `python main.py --power`:

| Regression to detect | 10% of cases flip | 20% of cases flip |
|---|---|---|
| 10 points | 77 | 155 |
| 5 points | 312 | 626 |
| 3 points | 870 | 1,742 |
| 1 point | 7,847 | 15,696 |

## 4. Top 5 Production Failure Modes & Mitigations

| Failure Mode | Symptom | Root Cause | Concrete Fix |
|---|---|---|---|
| Green gate, angry users | Suite passes, complaints rise | The golden set was written by engineers and does not look like traffic | Sample cases from production by intent and length, refresh 10% monthly, compare the topic mix of the suite with live traffic each quarter |
| Average hides a disaster | Overall score up, refunds now wrong | One metric for all cases | Tag critical slices, block on any significant loss there, print the worst slice first in the report |
| Judge drift | Scores move with no change on your side | The judge model behind an alias was updated, or the judge prompt was edited | Pin the judge version, re-run 100 human-labelled anchors weekly, block releases if kappa falls below 0.6 |
| Flaky gate gets ignored | People re-run until green | One trial per case and no interval | Three trials, paired bootstrap, an explicit "inconclusive" result, no re-run without a changed input |
| Suite leaks into the prompt | 98% offline, 80% online | Failing cases were pasted in as few-shot examples | Split dev and held-out sets, check n-gram overlap between prompt and held-out cases in CI, rotate the held-out set |

## 5. Implementation Checklist

- [ ] At least 100 real cases, versioned in git, each with a slice tag and an owner
- [ ] Critical slices named, with a stricter rule than the average
- [ ] Code checks cover everything that code can check
- [ ] Judge calibrated against human labels, with kappa and the share of bad replies caught in the report
- [ ] Baseline and candidate run on the same cases, with at least 3 trials
- [ ] The report shows the interval, cost change and latency change, not only the score
- [ ] The gate has three outcomes: ship, block, inconclusive
- [ ] Model versions pinned, and a scheduled run that catches provider-side changes
- [ ] CI proves that the gate blocks a known-bad prompt
- [ ] Every production incident adds a case before the fix is merged

## 6. Staff / Principal Interview Traps

### Trap 1: "Our new prompt scores 91% against 88% on 200 cases. Ship it?"

**Sounds right:** "Yes, three points is a clear improvement."

**High-bar answer:** I can't tell yet. If I treat them as independent samples, the standard error on that difference is about 3 points, so the interval includes zero. Because both prompts ran on the same cases, I would do a paired test: how many cases flipped each way? 10 fixed and 4 broken is weak evidence. Then I would read the 4 that broke. If one is a safety or money case, the average does not matter. Then cost and latency. The decision could still be to ship, for example if it is also 30% cheaper and the test shows it is not worse by more than 2 points. That is a non-inferiority question, and I would state the margin before looking.

### Trap 2: "How do you evaluate an agent that can take many paths?"

**Sounds right:** "Compare its trajectory with the expected steps."

**High-bar answer:** Grading the path punishes good solutions nobody thought of. I grade the outcome in the world: is the refund in the database, once, with the right amount? Then I add invariants on the path: never called a forbidden tool, asked for approval above the limit, stayed within budget. Trajectory metrics such as number of steps are diagnostics, not gates. Because agents vary between runs, I report the pass rate over several trials and also the share of tasks that pass every time. For a user, 80% on each of three attempts can mean that only half the tasks are reliable.

### Trap 3: "Who evaluates the evaluator?"

**Sounds right:** "We use a stronger model as the judge."

**High-bar answer:** Stronger is not calibrated. I treat the judge as a classifier with a confusion matrix measured on human labels. I check known biases: position, length and style, and a preference for its own family's output. I use binary questions with evidence ("quote the sentence that violates the rule") because a 1–10 scale invites noise. I keep anchors with known answers in every run, so drift shows up as an anchor failure and not as a product trend. And I correct the reported rate: if the judge catches 80% of bad replies, a measured 4% failure rate is closer to 5%, before false alarms.

## 7. Runnable Blueprint Link

[`blueprints/03_eval_harness_ci`](../../blueprints/03_eval_harness_ci/README.md) runs a paired evaluation with slices, bootstrap intervals, judge calibration and a gate with an exit code. CI in this repo runs it on every push and checks that the bad candidate is blocked.

## Further Reading

- [Judging LLM-as-a-Judge, Zheng et al.](https://arxiv.org/html/2306.05685v1): the original agreement numbers and the first list of judge biases.
- [Your AI Product Needs Evals, Hamel Husain](https://hamelhusain.substack.com/p/evals): a case study in building evaluation before tuning.
- [A Practical Synthetic Eval Playbook](https://pamelabhattacharya.substack.com/p/a-practical-synthetic-eval-playbook): designing cases for known risks before customers find them.
- [Evaluating AI agents, Amazon](https://aws.amazon.com/blogs/machine-learning/evaluating-ai-agents-real-world-lessons-from-building-agentic-systems-at-amazon): lessons from agent evaluation at scale.
- [OpenAI Evals](https://github.com/openai/evals): a registry of eval formats worth borrowing from.
- [April 23 postmortem, Anthropic](https://www.anthropic.com/research/april-23-postmortem): a public account of quality regressions that evals did not catch at first.
