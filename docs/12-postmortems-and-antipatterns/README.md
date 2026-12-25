# 12. Postmortems and Antipatterns

Learn from outages without having them. This page explains how AI incidents differ from ordinary ones, and [ten postmortems](postmortems.md) show the mechanisms in detail.

## 1. Bottom Line (30-Second Summary)

**Use it when**

- You are about to launch: read the ten triggers and ask which ones your system would survive.
- You run a design review or a game day and need realistic scenarios.
- An AI incident just ended, and your normal template has no field for "the output was wrong".

**Do not use it when**

- An incident is happening now. Go to the first-response table below, then come back.
- You want blame. If the root cause is "human error" or "the model hallucinated", the analysis stopped too early.
- You need statistics about how often things fail. These are mechanisms, not frequencies.

**The one thing to remember:** AI incidents rarely start with a crash. They start with a normal-looking response that is wrong, expensive or unauthorised.

## 2. Reference Architecture

How an AI incident should flow through your organisation:

```mermaid
flowchart TD
    S1[Quality signal: judge, edits, refusals] --> TRI
    S2[Cost signal: spend rate] --> TRI
    S3[Safety signal: guard bypass, unusual tool use] --> TRI
    S4[User report with trace id] --> TRI
    TRI{Triage: what is the harm?} -->|money or data leaving now| KILL[Kill switch: disable tool or feature]
    TRI -->|wrong answers| DEG[Degrade: previous prompt, safer model, search only]
    TRI -->|slow or down| FB[Fallback provider, shed load]
    KILL --> EV
    DEG --> EV
    FB --> EV
    EV[(Freeze evidence: traces, prompts, versions, index alias)] --> SCOPE[Find every affected request]
    SCOPE --> REPAIR[Repair: refund, correct, notify]
    REPAIR --> PM[Blameless postmortem within 5 days]
    PM --> CASE[(New eval case or test)]
    CASE --> GATE[Release gate]
    PM --> PLAY[[Playbook and alert updated]]
    SCOPE -.->|traces expired| EST[Estimate from logs, notify widely]
    EST --> REPAIR
```

Three decisions:

1. **Contain before you explain.** You can turn off a tool in seconds. Understanding why the model called it takes hours.
2. **Rollback includes prompts, model aliases, indexes and flags.** Code rollback alone often changes nothing.
3. **Finding affected users is part of the incident.** A bad deploy ends when you roll back. A wrong answer keeps living in someone's inbox.

**First response in the first 15 minutes**

| Symptom | Do this first | Then check |
|---|---|---|
| Spend climbing | Lower the tenant or feature budget to its current value | Loop, retry storm, lost cache prefix |
| Wrong answers after a deploy | Roll back prompt, model alias and index together | Diff of versions between good and bad traces |
| Wrong answers with no deploy | Compare the served model and output length with last week | Provider change, source data change |
| Suspicious tool call | Disable that tool for all runs, revoke its credential | Which run read which untrusted content |
| p95 rising | Cap queue length, shed batch traffic | Prompt length, KV cache, provider status |

### Ten postmortems at a glance

Each scenario is a composite built from common mechanisms. Company details and figures are illustrative. Where a public incident shows a similar mechanism, the postmortem links to it.

| # | Mechanism | Guide |
|---|---|---|
| [PM-01](postmortems.md#pm-01-three-retry-layers-turned-a-brownout-into-an-outage) | Three retry layers multiply load by 27 | [04](../04-llm-gateway-and-routing/README.md) |
| [PM-02](postmortems.md#pm-02-a-timestamp-in-the-system-prompt-more-than-doubled-the-bill) | A timestamp disables prompt caching | [09](../09-latency-and-cost-engineering/README.md) |
| [PM-03](postmortems.md#pm-03-the-semantic-cache-answered-with-another-order) | Near-identical questions share a cached answer | [04](../04-llm-gateway-and-routing/README.md) |
| [PM-04](postmortems.md#pm-04-the-superseded-policy-kept-winning-retrieval) | An outdated document ranks first | [01](../01-production-rag/README.md) |
| [PM-05](postmortems.md#pm-05-the-refund-that-ran-twice-after-a-deploy) | A side effect repeats after a restart | [02](../02-agentic-workflows/README.md) |
| [PM-06](postmortems.md#pm-06-a-support-ticket-told-the-agent-what-to-do) | Indirect injection reaches a tool | [06](../06-guardrails-and-security/README.md) |
| [PM-07](postmortems.md#pm-07-two-agents-handed-one-ticket-back-and-forth-all-weekend) | Unbounded handoffs | [03](../03-multi-agent-orchestration/README.md) |
| [PM-08](postmortems.md#pm-08-the-eval-average-went-up-and-refunds-broke) | An average hides a critical slice | [05](../05-evals-and-regression-ci/README.md) |
| [PM-09](postmortems.md#pm-09-the-embedding-upgrade-that-halved-recall-in-silence) | Two embedding spaces in one index | [01](../01-production-rag/README.md) |
| [PM-10](postmortems.md#pm-10-one-long-document-froze-every-stream) | KV cache exhaustion on a shared GPU | [11](../11-edge-and-local-inference/README.md) |

## 3. Production Numbers & Budget Table

| Metric | p50 | p95 | Basis |
|---|---|---|---|
| Time to detect, availability incident | 3 min | 15 min | Planning estimate: standard alerting |
| Time to detect, quality incident | 6 h | 5 days | Planning estimate: without online evals, users are the detector |
| Time to contain with a kill switch | 2 min | 10 min | Planning estimate: your target, proven in a drill |
| Time to contain without one | 45 min | 4 h | Planning estimate: needs a code change and a deploy |
| Time to list affected users | 1 h | 2 days | Planning estimate: depends on trace retention |

| Budget item | Value | Basis |
|---|---|---|
| Cost per 1K requests of being ready | $0.05–0.10 | Planning estimate: online judging at 2%, from [guide 07](../07-observability-and-tracing/README.md) |
| Cost of a runaway agent for one night | $720 at one 8-step run per second for 8 hours, $1,800 if the loop also breaks prompt caching | Planning estimate: 28,800 runs at the unit costs from [guide 02](../02-agentic-workflows/README.md) |
| Failure budget for quality | 1% of weekly answers judged wrong. When spent, prompt and model changes stop until the cause is fixed | Planning estimate |
| Game days | One per quarter, 90 minutes | Planning estimate |
| First bottleneck | People who understand both the model behaviour and the system. Train the normal on-call rotation | Planning estimate: from how incidents are staffed, not from data |

## 4. Top 5 Production Failure Modes & Mitigations

These are failures of incident response itself:

| Failure Mode | Symptom | Root Cause | Concrete Fix |
|---|---|---|---|
| Detected by customers | First alert is a support ticket or a social media post | Alerts cover errors and latency only | Alert on refusal rate, output length, edit rate and spend per tenant, as listed in [guide 07](../07-observability-and-tracing/README.md) |
| Rollback changes nothing | Code is reverted and answers stay wrong | Prompt, alias, index or cached answers changed separately | One release manifest that pins code, prompt, model, index and cache namespace, rolled back as a unit |
| "The model hallucinated" as root cause | The same incident returns in a month | Analysis stops at the model and skips the missing control | Ask which check should have caught it. Every postmortem ships one test or alert |
| Evidence is gone | Nobody can reproduce the bad answer | Traces expired, sampled out, or content was not stored | Keep all flagged traces for 30 days, a button that freezes evidence, store ids that allow the prompt to be rebuilt |
| Harm continues after the fix | Users act on wrong answers days later | No process to find and correct past outputs | Query by version and time window, correct in the same channel, keep a template for notices |

## 5. Implementation Checklist

- [ ] A kill switch per tool and per AI feature, usable by on-call without a deploy
- [ ] One command rolls back code, prompt, model alias and index together
- [ ] Alerts exist for quality, cost and safety, and not only for errors and latency
- [ ] Every AI response carries a trace id that a user can quote
- [ ] Traces of flagged requests are kept for at least 30 days
- [ ] The incident template asks for affected outputs, versions and the missing control
- [ ] Every postmortem adds one eval case or test before it is closed
- [ ] On-call has practised "wrong answers, no errors" in the last quarter
- [ ] Notices for customers about wrong AI output are drafted and approved in advance

## 6. Staff / Principal Interview Traps

### Trap 1: "Users report bad answers, all dashboards are green. Walk me through it."

**Sounds right:** "Check the logs, then roll back the last deploy."

**High-bar answer:** I take three reported examples and open their traces, because "bad" has to become specific. I compare them with good traces from last week on five fields: prompt version, served model, index version, retrieved ids and output length. The field that differs usually points to the change. At the same time I limit harm: if the feature acts on the world, I switch it to suggest-only now. If nothing changed on our side, I suspect the provider. In September 2025 Anthropic published three overlapping infrastructure bugs that degraded answers for part of its traffic ([postmortem](https://www.anthropic.com/research/a-postmortem-of-three-recent-issues)). Then I fix the real defect, which is that customers told us first.

### Trap 2: "What was the root cause? The model made something up."

**Sounds right:** "Yes, so we improved the prompt."

**High-bar answer:** The model making something up is a property of the component, like a disk that fails. The root cause is the design that let one wrong output reach a customer or an API. Why was there no source check? Why was a refund possible without a check in code? In the Air Canada case the tribunal held the airline responsible for what its chatbot said ([decision](https://decisions.civilresolutionbc.ca/crt/crtd/en/525448/1/document.do)), so "the bot said it" is not a defence. My action items are controls: a validator, a limit, a test. A prompt change can be one of them, but never the only one.

### Trap 3: "How would you run chaos engineering for an AI system?"

**Sounds right:** "Kill pods and block the provider."

**High-bar answer:** That covers availability, and I would do it. But the interesting failures return HTTP 200. So I inject bad content: a provider that answers with valid but wrong JSON, a retriever that returns last year's document, a tool result that contains instructions, a judge that is offline, a stream that stops halfway. For each I state the expected behaviour first: refuse, ask, degrade or stop. I start in staging with recorded traffic, then use a small slice in production with a kill switch in my hand. Success is not that nothing broke. It is that the right alert fired in the time we promised.

## 7. Runnable Blueprint Link

Several postmortems can be replayed offline: [`blueprints/02_resilient_llm_gateway`](../../blueprints/02_resilient_llm_gateway/README.md) runs the retry and cache scenarios (PM-01, PM-03), [`blueprints/04_tool_agent_with_guardrails`](../../blueprints/04_tool_agent_with_guardrails/README.md) covers the double refund and the injection (PM-05, PM-06), and [`blueprints/03_eval_harness_ci`](../../blueprints/03_eval_harness_ci/README.md) blocks the release from PM-08.

## Further Reading

- [A postmortem of three recent issues, Anthropic](https://www.anthropic.com/research/a-postmortem-of-three-recent-issues): quality incidents explained in unusual detail.
- [Expanding on what we missed with sycophancy, OpenAI](https://openai.com/index/expanding-on-sycophancy/): a release that passed its tests and was still wrong.
- [OpenAI, 11 December 2024 write-up](https://status.openai.com/incidents/ctrsv3lwd797/write-up): a cascading failure in the control plane.
- [Why Airbnb won't charge you twice](https://bytesizeddesign.substack.com/p/why-airbnb-wont-charge-you-twice): idempotency from a payments team, directly useful for agents.
- [An update on recent Claude Code quality reports, Anthropic](https://www.anthropic.com/research/april-23-postmortem): three separate changes that looked like one vague decline, and that evals did not reproduce at first.
- [Mastering AI System Design](https://github.com/ava-orange-education/Mastering-AI-System-Design): companion code for a broader design treatment.
