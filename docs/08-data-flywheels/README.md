# 08. Data Flywheels

Turn production traffic into better and cheaper models, without teaching the model its own mistakes. Without controls, the loop amplifies whatever bias your feedback has.

## 1. Bottom Line (30-Second Summary)

**Use it when**

- One narrow task has enough volume that unit cost or latency matters, roughly 1M requests per month and up.
- You have an eval you trust, because the loop optimises whatever you measure.
- Your contracts and privacy notices allow training on this data.

**Do not use it when**

- Prompt caching, routing or a smaller stock model already meets the target. Try those first, they take days.
- The task changes monthly. Facts belong in [retrieval](../01-production-rag/README.md), not in weights.
- The only signal is thumbs up and down. That is a biased sample of 1–2% of users.

**The one thing to remember:** the flywheel's product is a curated dataset. Models are disposable outputs of it.

## 2. Reference Architecture

```mermaid
flowchart TD
    P[Production model] --> LOG[(Traces with consent flag)]
    U[User edits, retries, outcomes] --> LOG
    LOG --> FIL[Filter: consent, PII, tenant opt-out]
    FIL -.->|not allowed| BIN[Excluded and counted]
    FIL --> DED[Deduplicate, balance by slice]
    DED --> LBL{Label source}
    LBL -->|verifiable| AUTO[Outcome checks: tests pass, ticket closed]
    LBL -->|judgement| TEACH[Teacher model plus calibrated judge]
    LBL -->|uncertain| HUM[[Human review queue]]
    AUTO --> DS[(Dataset version with lineage)]
    TEACH --> DS
    HUM --> DS
    GOLD[(Frozen golden set, human only)] --> CHECK
    DS --> OVER{Overlap with golden set?}
    OVER -->|yes| REM[Remove from training]
    OVER -->|no| TRAIN[Fine-tune or distil candidates]
    REM --> TRAIN
    TRAIN --> CHECK{Eval gate per slice}
    CHECK -->|fail| DS
    CHECK -->|pass| SHADOW[Shadow, then 5% canary]
    SHADOW -->|worse| P
    SHADOW -->|better| NEW[Promote, keep old model warm]
    NEW --> P
```

**Four decisions**

1. **Rank feedback by honesty.** Verified outcome, then user edit, then escalation or retry, then explicit rating. An edited draft gives you a preference pair for free: the user's version is preferred over the model's.
2. **The golden set never comes from the loop.** Human-labelled, frozen, and checked for overlap on every build. Otherwise the model grades its own homework.
3. **Keep real data in every round.** Training repeatedly on model output degrades models, a result published as model collapse ([Nature](https://www.nature.com/articles/s41586-024-07566-y)). Keep a fixed share of human-verified data, and never use generation *N* as the only teacher of *N+1*.
4. **Lineage per example.** Source trace, consent, label source, teacher version. A deletion request then becomes a query and not an investigation.

**Does it pay?** NVIDIA describes an internal employee assistant where a fine-tuned 8B model replaced a 70B model for routing at 96% accuracy and 70% lower latency ([Adaptive Data Flywheel](https://arxiv.org/abs/2510.27051)). Its open blueprint reported inference cost cuts of up to 98.6% for some tasks, and has been deprecated since April 2026, so use it as a reference and not as a dependency ([NVIDIA](https://github.com/NVIDIA-AI-Blueprints/data-flywheel)).

## 3. Production Numbers & Budget Table

| Metric | p50 | p95 | Basis |
|---|---|---|---|
| Classification on a small model | 0.6 s | 1.5 s | Simulated with the [simulator](../../blueprints/05_cost_latency_simulator/README.md), planning inputs |
| Same request on a mid-size chat preset | 3.5 s | 4.8 s | Simulated: same simulator, longer output |
| Loop time, trace to promoted model | 2 weeks | 6 weeks | Planning estimate: labelling and canary dominate, training takes hours |
| Human review of one example | 60 s | 4 min | Planning estimate |

| Budget item | Value | Basis |
|---|---|---|
| Unit cost change, mid-size to small model | $1/$5 to $0.10/$0.50 per million tokens: 10 times lower | Cited: [OpenAI list prices](https://developers.openai.com/api/docs/pricing), 25 December 2026 |
| Fixed cost per iteration | $2,000–10,000 | Planning estimate: 2,000 human labels, teacher calls, training, two engineer-weeks not included |
| Break-even volume | At $2 saved per 1K requests and $6,000 per round: 3M requests | Derived from the row above |
| Dataset size to start | 500–2,000 clean examples for a narrow task, 10K+ for distillation | Planning estimate: plot quality against size at 25%, 50% and 100% before collecting more |
| Failure budget | No critical slice worse, overall not worse by more than 1 point | Planning estimate: see the case counts in [guide 05](../05-evals-and-regression-ci/README.md) |
| First bottleneck | Human review. 2,000 examples at 60 s each is 33 hours | Planning estimate |

## 4. Top 5 Production Failure Modes & Mitigations

| Failure Mode | Symptom | Root Cause | Concrete Fix |
|---|---|---|---|
| Optimising for applause | Ratings rise, accuracy falls, answers become flattering | Training on thumbs up rewards agreeableness. OpenAI traced a [sycophantic release](https://openai.com/index/expanding-on-sycophancy/) partly to a new reward signal from user feedback | Never use ratings as the only reward, require verified outcomes, add a sycophancy slice to the gate |
| Feedback loop bias | Rare intents get steadily worse | The model only sees data from what it already handles, and routing decides what gets labelled | Send 1–2% of traffic to random or teacher routing, set a minimum quota per slice, report quality for rare slices separately |
| Golden set contamination | Offline score jumps, online stays flat | Near-duplicates of eval cases entered training | Exact and near-duplicate checks (embedding similarity above 0.95) on every build, fail the build and do not only warn |
| Silent skill loss | Target task improves, JSON validity or refusals break | Fine-tuning on one task overwrote other behaviour | A regression pack for format, safety and refusals, mix 10–20% general examples, prefer adapters that can be removed |
| Data you may not use | A customer asks for deletion, or a contract forbids training | Consent was not stored with the trace | Default to excluded, consent flag at capture, lineage from example to model version, retrain or retire on deletion according to policy |

## 5. Implementation Checklist

- [ ] The simpler options (prompt, caching, routing, stock small model) are measured and written down
- [ ] Consent and tenant policy stored on each trace, with exclusion as the default
- [ ] PII removed before data enters the training store, with a measured miss rate
- [ ] Datasets versioned and immutable, with source and label origin per example
- [ ] Golden set human-labelled, frozen and overlap-checked on every build
- [ ] A learning curve shows that more data still helps
- [ ] Gate checks target task, critical slices, format, safety and latency
- [ ] Shadow run and canary with automatic rollback, old model kept warm for two weeks
- [ ] Exploration traffic reserved so the loop sees what it does not already do well
- [ ] Break-even volume calculated with real saved cost, and reviewed after 90 days

## 6. Staff / Principal Interview Traps

### Trap 1: "We have 10 million production conversations. How do we use them to fine-tune?"

**Sounds right:** "Clean them, then train on all of them."

**High-bar answer:** Those conversations are the current model's behaviour. Training on them teaches the small model to copy today's quality, mistakes included. So the work is selection: which examples have a verified good outcome? I would take slices where we fail, get corrected outputs from humans or a stronger teacher, and deduplicate hard. 2,000 excellent examples usually beat 2 million average ones for a narrow task. First I would check that we may use them at all. And I would plot quality against dataset size before paying for more labels.

### Trap 2: "Distillation cut our cost by 90%. Any concerns?"

**Sounds right:** "Watch for quality regressions."

**High-bar answer:** Several, and they show up later. First, total cost: inference fell 90%, but we now own retraining, hosting, on-call and evals, so I want cost per successful request including people. Second, the tail: students match the teacher on common inputs and fail on rare ones, so I would keep a confidence-based escalation to the teacher and track its rate as a health signal. Third, freeze: the stock model improves and gets cheaper every few months while ours does not. I would re-run the comparison against current stock small models each quarter and be happy to delete our model. Fourth, terms: some providers restrict using outputs to train other models, so legal should confirm.

### Trap 3: "How do you know the flywheel is turning?"

**Sounds right:** "Each new model scores higher."

**High-bar answer:** A rising score can come from contamination or from a set that got easier. I look at the loop itself. How long from a failure in production to that failure being fixed and guarded by a test? What share of last month's top failure cluster is gone from live traffic? Does a holdout that keeps the old model for 1–2% of users show the difference online? If those move, it turns. If only the offline score moves, we have built an expensive way to overfit.

## 7. Runnable Blueprint Link

There is no training blueprint in v1, because a credible one needs a GPU and real data. [`blueprints/03_eval_harness_ci`](../../blueprints/03_eval_harness_ci/README.md) is the gate this loop depends on. [`blueprints/05_cost_latency_simulator`](../../blueprints/05_cost_latency_simulator/README.md) calculates whether a smaller model pays for the effort.

## Further Reading

- [Adaptive Data Flywheel, NVIDIA](https://arxiv.org/abs/2510.27051): the case study behind the routing numbers above.
- [What is a data flywheel? NVIDIA](https://www.nvidia.com/en-us/glossary/data-flywheel): a short definition of the stages, useful for aligning non-specialists.
- [Agent Learning from Human Feedback, Databricks](https://www.databricks.com/blog/agent-learning-human-feedback-alhf-databricks-knowledge-assistant-case-study): learning from written expert feedback instead of ratings.
- [Models from traces, distil labs](https://github.com/distil-labs/distil-dlthub-models-from-traces): a small end-to-end repository from production traces to a model.
- [Agentic RL on gpt-oss, LinkedIn](https://huggingface.co/blog/LinkedIn/gpt-oss-agentic-rl): what it took to make agentic reinforcement learning work on an open model.
- [AI models collapse when trained on recursively generated data, Nature](https://www.nature.com/articles/s41586-024-07566-y): why real data must stay in the mix.
