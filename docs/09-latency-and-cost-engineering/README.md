# 09. Latency and Cost Engineering

Meet a latency budget and a unit cost at the same time, by pulling the levers in the right order. Most teams start with the hardest lever and skip the free one.

## 1. Bottom Line (30-Second Summary)

**Use it when**

- Model spend is above $1,000 per month, or growing faster than usage.
- p95 is above your target, or users abandon before the first token.
- You are about to sign a commitment or buy GPUs.

**Do not use it when**

- The product has no users yet. Ship on the strongest model and optimise what survives.
- You have no eval. Every lever here can quietly lower quality.
- You want to optimise the average. Users feel p95, and budgets are set by the longest runs.

**The one thing to remember:** order your levers. Cache the prefix, shorten the output, route to a smaller model, then batch. Self-hosting comes last.

## 2. Reference Architecture

```mermaid
flowchart TD
    R[Request with deadline] --> CL{Interactive?}
    CL -->|no| BQ[[Batch queue: 50% discount]]
    BQ --> BAPI[Batch API]
    CL -->|yes| AC[Admission control: queue limit]
    AC -.->|over limit| SHED[Smaller model or 503 with Retry-After]
    AC --> BUILD[Build prompt: stable prefix first]
    BUILD --> PC{Provider prefix cache}
    PC -->|hit| CHEAP[Cached input price]
    PC -->|miss| FULL[Full input price]
    CHEAP --> SM[Small model]
    FULL --> SM
    SM -->|confident| ST[Stream first tokens]
    SM -.->|low confidence| BIG[Larger model]
    BIG --> ST
    ST --> CAP[Output cap, stop sequences]
    CAP --> OUT[Client]
    OUT --> MET[(First token, total, cost per request)]
```

**A latency model you can do in your head**

`total = queue + network + first token + output tokens ÷ tokens per second`

For 350 output tokens at 100 tokens per second, generation takes 3.5 s. Nothing you do to retrieval or network will fix that. **Output length is the main latency lever. Prefix caching and first-token work decide how fast it feels.**

**The levers, in order**

| # | Lever | Cost effect | Latency effect | Effort | Risk |
|---|---|---|---|---|---|
| 1 | Stable prefix for prompt caching | 8-step agent: $62.42 to $24.88 per 1K | Faster first token on long prompts | Hours | None for quality |
| 2 | Shorter output: caps, terse formats | −13% RAG, −27% chat at half length | Proportional to tokens removed | Hours | Truncation |
| 3 | Small model first, escalate 25% | −42% RAG, −65% chat, −64% agent | Faster on the easy 75%, slower on the rest | Days | Bad escalation signal |
| 4 | Batch API for offline work | −50% | Hours instead of seconds | Days | None for quality |
| 5 | Semantic cache at 30% hits | −30% | Near zero on a hit | Weeks | Wrong answers |
| 6 | Prompt compression | Depends on ratio | Adds a model call | Weeks | Lost constraints |
| 7 | Self-hosting | Only at high utilization | You own the tail | Months | On-call |

Simulated with `python main.py levers` in [blueprint 05](../../blueprints/05_cost_latency_simulator/README.md), each lever applied alone. Batch discount from [OpenAI](https://developers.openai.com/api/docs/pricing) and [Google](https://ai.google.dev/gemini-api/docs/pricing). They do not add up: caching and routing both work on the same input tokens.

**Prefix caching rules.** Put stable content first (system prompt, tools, examples), then documents, then the user's message. One timestamp at the top disables it. Cached input costs a twentieth of the normal price at OpenAI for the tiers above the smallest. Anthropic charges 1.25 times the input price to write a 5-minute cache and 2 times for one hour ([Anthropic](https://platform.claude.com/docs/en/about-claude/pricing)), so a prefix that is never reused costs more.

**Long prompts change the price of the whole call.** Above 272,000 input tokens, [OpenAI](https://developers.openai.com/api/docs/pricing) charges twice the input price and 1.5 times the output price for the OpenAI models in our [price file](../../blueprints/05_cost_latency_simulator/data/pricing.json). Agents reach that limit late in a run, so compact the history before it does.

## 3. Production Numbers & Budget Table

| Workload | p50 | p95 | Basis |
|---|---|---|---|
| Classification, small model | 0.6 s | 1.5 s | Simulated: `python main.py` in blueprint 05, planning inputs |
| Chat, mid-size model | 3.5 s | 4.8 s | Simulated: same command |
| RAG with reranker | 4.3 s | 5.6 s | Simulated: same command |
| Agent, 8 steps | 25 s | 51 s | Simulated: same command |
| First token, 10K-token prompt, low or no reasoning effort | 0.75–5.75 s | Not reported | Cited: range of medians across three models, October 2026 ([report on Artificial Analysis data](https://ravoid.com/blog/time-to-first-token/)) |

| Budget item | Value | Basis |
|---|---|---|
| Cost per 1K requests | $0.13 classification, $2.78 chat, $7.05 RAG, $24.88 agent | Simulated: same command, list prices 25 December 2026 |
| 40-step agent on a larger model | $512 per 1K runs | Simulated: same command |
| Failure budget | 99% of interactive requests inside the deadline. Shed load rather than miss it for everyone | Planning estimate |
| First bottleneck | Queueing, long before 100% utilization | Simulated: see the table below |

**What utilization does to p95 wait** (16 slots, simulated with `python main.py queue`):

| Utilization | 45% | 67% | 78% | 89% | 96% |
|---|---|---|---|---|---|
| Added wait, p95 | 0 ms | 0.4 s | 1.4 s | 4.1 s | 9.9 s |

Plan for 60–70% at peak. The last 20% of capacity costs more latency than it saves money.

## 4. Top 5 Production Failure Modes & Mitigations

| Failure Mode | Symptom | Root Cause | Concrete Fix |
|---|---|---|---|
| Cache quietly stops working | Input cost doubles after a harmless deploy | A date, request id or reordered tool list changed the prefix | Alert when the cached-token share drops 20 points, snapshot test on the first 1K tokens of each prompt, serialise tools in a fixed order |
| Queue collapse | p95 goes from 3 s to 40 s in minutes, and stays there | Clients time out and retry while the server still works on abandoned requests | Bounded queue, reject early with `Retry-After`, propagate deadlines, cancel generation when the client disconnects |
| Cheaper model, higher bill | Unit price falls, total cost rises | The small model needs more steps, retries or longer answers | Track cost per successful task, not per token, and include escalations and retries |
| Reasoning tokens eat the budget | Slow, expensive answers with little visible text | Default effort setting is high for a simple task. One model took 1.17 s to its first token at low effort and 10.59 s at its default ([same report](https://ravoid.com/blog/time-to-first-token/)) | Set effort per route, cap total output tokens, record reasoning tokens as a separate metric |
| Truncated output accepted | Broken JSON, or an answer without its caveat | Output cap reached and `finish_reason` ignored | Treat `length` as an error, retry once with a higher cap, alert above 0.5% |

## 5. Implementation Checklist

- [ ] A latency budget per stage, adding up to the p95 target, on the team dashboard
- [ ] First token, tokens per second and total time measured separately
- [ ] Prompt order is stable to variable, and the cached share is monitored per route
- [ ] Output caps per route, with `finish_reason` checked
- [ ] Reasoning effort set explicitly for each route
- [ ] Offline work uses the batch API
- [ ] Deadlines propagate to every downstream call, and disconnects cancel generation
- [ ] Admission control rejects before the queue exceeds the deadline
- [ ] Cost per successful task tracked weekly per feature
- [ ] Every lever shipped behind the eval gate, one at a time

## 6. Staff / Principal Interview Traps

### Trap 1: "Cut our LLM bill by 50%. Where do you start?"

**Sounds right:** "Switch to a cheaper model, or self-host an open one."

**High-bar answer:** With the breakdown: spend by feature, then by uncached input, cached input and output. Usually two features are 80% of it. If uncached input dominates, I fix prompt order, because it costs hours and cannot lower quality. For our agent that alone was 60%. If output dominates, I shorten it. Then I check for work nobody uses: background summaries, retries, evals on every commit. Only then do I route to smaller models, behind the eval gate. Self-hosting is last. An H100 at $4.40 per hour is about $3,200 per month before redundancy and on-call, so it has to replace a larger API bill at good utilization.

### Trap 2: "Streaming makes it faster, right?"

**Sounds right:** "Yes, users see tokens immediately."

**High-bar answer:** Streaming changes perceived latency, and total time stays the same. It helps when a person reads the output. It does nothing when the consumer is code that needs the full JSON. It also has costs. You cannot validate or moderate the full answer before the user sees it, fallback is impossible after the first token, and each stream holds a connection open for seconds. So for high-risk routes I buffer by sentence and check before release. I set separate targets for first token and for total time, because optimising one can hurt the other: larger batches improve throughput and delay the first token.

### Trap 3: "GPU utilization is 95%. Great, isn't it?"

**Sounds right:** "Yes, we are using what we pay for."

**High-bar answer:** Two problems. First, that metric usually reports that a kernel was running, not that the GPU did useful work, so it can read 95% at a small batch. I would look at tokens per second against a benchmark, batch size and KV cache occupancy. Second, if it is real saturation, the queue is exploding: with 16 slots our simulation adds 0.4 s of p95 wait at 67% and 9.9 s at 96%. For interactive traffic I target 60–70% and fill the rest with batch work that can be preempted. That gives high utilization and a good tail, which one shared queue cannot.

## 7. Runnable Blueprint Link

[`blueprints/05_cost_latency_simulator`](../../blueprints/05_cost_latency_simulator/README.md) produced the numbers on this page. Change `data/workloads.json` to your own tokens and run it again. The [Pattern Explorer](../../site/) has the same model as a calculator in the browser.

## Further Reading

- [Mastering LLM Techniques: Inference Optimization, NVIDIA](https://developer.nvidia.com/blog/mastering-llm-techniques-inference-optimization): prefill, decode, batching and attention variants in one place.
- [Continuous batching, Hugging Face](https://huggingface.co/blog/continuous_batching): from first principles, with diagrams.
- [DistServe](https://arxiv.org/abs/2401.09670): separating prefill and decode, with goodput under latency targets as the metric.
- [Disaggregated serving guide, vLLM](https://vllm.ai/blog/2026-09-29-disaggregated-serving-guide): when that separation is worth it in practice.
- [LMCache](https://github.com/LMCache/LMCache): sharing and offloading KV cache across instances.
- [LLMLingua](https://arxiv.org/html/2310.05736): prompt compression with a small model, reporting ratios up to 20 times.
