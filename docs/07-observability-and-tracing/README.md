# 07. Observability and Tracing

See why one answer was wrong, who paid for it, and whether quality moved this week. Standard monitoring cannot tell you, because a wrong answer returns HTTP 200.

## 1. Bottom Line (30-Second Summary)

**Use it when**

- A request involves more than one model call, retrieval or tool.
- Someone will ask "why did it say that?" about a request from last Tuesday.
- Monthly model spend is above the cost of one engineer-day.

**Do not use it when**

- You want to store every prompt forever. That is a privacy liability with a dashboard. Sample and expire.
- One log line per call already answers your questions. Start there and add spans when it stops.
- You hope traces will tell you whether quality is good. They tell you where to look. [Evals](../05-evals-and-regression-ci/README.md) tell you whether it is good.

**The one thing to remember:** measure outcomes, not only calls. Latency, errors and tokens can all look normal while answers get worse.

## 2. Reference Architecture

```mermaid
flowchart TD
    subgraph Request path
        APP[App] --> GW[Gateway] --> LLM[Model]
        APP --> RET[Retrieval]
        APP --> TOOL[Tools]
    end
    APP --> SDK[OTel SDK: async, bounded queue]
    GW --> SDK
    RET --> SDK
    TOOL --> SDK
    SDK -.->|queue full: drop and count| DROP[Dropped span counter]
    SDK --> COL[Collector: redact, tail-sample]
    COL -->|all requests| MET[(Metrics: tokens, cost, latency)]
    COL -->|errors, slow, 5% of the rest| TR[(Traces, 30 days)]
    COL -->|content, restricted| BLOB[(Prompt store, 7–30 days)]
    TR --> ONL[Online judge on 1–5%]
    FB[User feedback with trace id] --> TR
    ONL --> ALERT[Drift and quality alerts]
    MET --> ALERT
    ALERT --> ONC[On-call with trace links]
    ONL --> GOLD[(Eval candidates)]
```

**One trace, five kinds of span**

| Span | Attributes that pay for themselves |
|---|---|
| Request | tenant, feature, user hash, app version, outcome, total cost |
| Retrieval | index version, filters, top-k ids and scores, refusal reason |
| Model call | provider, requested and served model, prompt version, input, output and cached tokens, finish reason, first-token time, attempt number |
| Tool call | name, argument digest, idempotency key, policy decision, result size |
| Guard | name, decision, score, bypassed or not |

Record the **served** model, not only the requested one. Aliases and fallbacks make them different, and that difference is often the explanation.

**Naming.** Use the OpenTelemetry GenAI conventions (`gen_ai.request.model`, `gen_ai.usage.input_tokens`). They now live in [their own repository](https://github.com/open-telemetry/semantic-conventions-genai) and are still marked as in development ([spans document](https://github.com/open-telemetry/semantic-conventions/blob/v1.41.0/docs/gen-ai/gen-ai-spans.md)), so keep the names in one constants file.

**Telemetry must never block a request.** Use a bounded in-memory queue, export asynchronously, drop when full, and count the drops. OpenAI's outage of 11 December 2024 began with a new telemetry service that overloaded Kubernetes control planes ([OpenAI](https://status.openai.com/incidents/ctrsv3lwd797/write-up)). Observability is production software.

## 3. Production Numbers & Budget Table

| Metric | p50 | p95 | Basis |
|---|---|---|---|
| Tracing overhead on the request | < 1 ms | 2 ms | Planning estimate: asynchronous export, bounded queue |
| Trace visible after the request | 5 s | 30 s | Planning estimate: tail sampling waits for the trace to finish |
| Online quality score available | 2 min | 15 min | Planning estimate: batched judge |
| Time to root cause with traces | 20 min | 2 h | Planning estimate: your target, track it per incident |

| Budget item | Value | Basis |
|---|---|---|
| Trace size with content | 20–60 KB for RAG, 200 KB–2 MB for agents | Planning estimate: about 4 bytes per token, history repeated per step |
| Storage for 1M RAG requests per day | 40 GB per day with full content, 2 GB at 5% sampling | Planning estimate: 40 KB per trace |
| Online judging at 2% | About $0.05–0.10 per 1K total requests | Planning estimate: $2.50–5 per 1K judged |
| Total observability budget | 5–10% of model spend | Planning estimate: above that, sample harder |
| Failure budget | ≤ 1% spans dropped, 100% of requests in cost metrics | Planning estimate |
| First bottleneck | Metric cardinality. User id or prompt hash as a label creates millions of series | Planning estimate: put those on spans, never on metrics |

**Alerts worth waking someone for**

| Signal | Threshold to start with |
|---|---|
| Spend rate per tenant | 3 times the same hour last week, for 10 minutes |
| First-token p95 | Above budget for 10 minutes |
| Refusal or "not found" rate | ±50% relative to the 7-day baseline, for 1 hour |
| Output length p50 | ±30% day over day. Cheap, and catches silent model changes |
| Served model differs from requested | Above 2% for 15 minutes |
| Guard bypass count | Above 0 |

## 4. Top 5 Production Failure Modes & Mitigations

| Failure Mode | Symptom | Root Cause | Concrete Fix |
|---|---|---|---|
| All green, answers wrong | Dashboards healthy, users complain | Only infrastructure signals exist | Judge 1–5% of traffic by slice, track proxies such as retry, edit and escalation rate, alert on change against a 7-day baseline |
| Bill nobody can explain | Monthly spend up 40%, no owner | Cost is known per API key and not per feature | Require tenant and feature at the gateway, reject calls without them, compute cost from recorded tokens with a dated price table |
| Broken trace across a queue | Agent steps appear as unrelated traces | Trace context is not passed through the queue or a resumed run | Store `traceparent` in the job and run record, link resumed spans to the original, test it with a run that pauses |
| Telemetry takes down the app | Latency rises when the collector is slow | Synchronous export or an unbounded queue | Bounded queue, drop on full, short export timeout, load test with the collector switched off |
| Sensitive data in traces | Support staff can read customer documents | Full prompts captured by default | Content capture off by default, redaction in the collector, separate store with stricter access and 7–30 day expiry |

## 5. Implementation Checklist

- [ ] One trace id from user click to every model, tool and retrieval call, returned in the response header
- [ ] Prompt version, model served and index version on every relevant span
- [ ] Input, output, cached and reasoning tokens recorded from the provider's response, not estimated
- [ ] Cost calculated per request and reconciled with the provider invoice monthly, within 2%
- [ ] Tail sampling keeps all errors, slow requests and negative feedback
- [ ] Content capture is opt-in, redacted and expires
- [ ] Load test passes with the collector down
- [ ] User feedback stores the trace id
- [ ] Every alert links to example traces and names an owner
- [ ] Deploys, prompt changes and provider model changes appear as markers on every chart

## 6. Staff / Principal Interview Traps

### Trap 1: "How do you detect that quality has dropped in production?"

**Sounds right:** "Run an LLM judge on a sample and alert when the score falls."

**High-bar answer:** I use three layers with different delays. Within minutes: cheap distributions such as output length, refusal rate, schema failures and tool error rate. They need no judge and they catch broken deploys and silent model changes. Within hours: a calibrated judge on a stratified sample, compared per slice. Detecting a drop from 95% to 90% takes roughly 430 judged samples per side at 80% power, so at 1% sampling I need about 43,000 requests before I can say anything. That number decides the sampling rate. Within days: user behaviour such as retries and escalations. I page only on the first layer and on critical slices. The rest is a ticket.

### Trap 2: "Embedding drift is up 20%. What do you do?"

**Sounds right:** "Retrain or refresh the index."

**High-bar answer:** First I ask whether anything got worse. Input drift is not a failure. It may be a marketing campaign or a new customer. I would cluster the new traffic, see what the new topic is, and check quality on that slice. If quality holds, I add the slice to the eval set and move on. If it is poor, the usual fix is missing content, not retraining. I would also rule out ourselves: a change to the embedding model or text normalisation looks exactly like drift. A drift chart without a quality chart next to it creates work and no decisions.

### Trap 3: "Do you log full prompts and responses?"

**Sounds right:** "Yes, you need them for debugging." Or: "No, for privacy."

**High-bar answer:** Both, by tier. Metadata for 100% of requests: tokens, versions, ids, decisions. Content for a small sample plus all failures, redacted, in a separate store with its own access list and a short expiry. Customers with stricter contracts have content capture turned off by policy. Because content can be missing, I make the metadata good enough to replay: retrieved chunk ids, prompt version and argument digests let me rebuild the prompt from source systems under normal access control. That turns a privacy argument into an engineering design.

## 7. Runnable Blueprint Link

There is no separate observability blueprint in v1. The closest is [`blueprints/02_resilient_llm_gateway`](../../blueprints/02_resilient_llm_gateway/README.md), whose `gateway/telemetry.py` exposes cost, tokens, cache results, retries and fallbacks as Prometheus metrics, and returns the served model with every response. The [eval harness](../../blueprints/03_eval_harness_ci/README.md) shows how to score sampled traffic with intervals.

## Further Reading

- [OpenTelemetry GenAI semantic conventions](https://github.com/open-telemetry/semantic-conventions-genai): attribute names to adopt, with their stability status.
- [The KPIs that matter for production AI agents, Google Cloud](https://cloud.google.com/transform/the-kpis-that-actually-matter-for-production-ai-agents): business-level metrics to put next to the technical ones.
- [Reliable LLM inference at scale, Databricks](https://www.databricks.com/blog/reliable-llm-inference-scale): capacity units, cost-aware load balancing, and black-box health checks that catch silent failures.
- [AIPerf](https://github.com/ai-dynamo/aiperf): load generation with first-token and inter-token percentiles, so your dashboards have a baseline.
- [InferOps](https://github.com/asadhanif3188/InferOps): a reference architecture for serving on Kubernetes, with failure testing.
- [OpenAI, 11 December 2024 incident write-up](https://status.openai.com/incidents/ctrsv3lwd797/write-up): how a telemetry rollout became an outage.
