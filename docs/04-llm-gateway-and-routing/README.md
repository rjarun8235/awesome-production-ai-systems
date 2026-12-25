# 04. LLM Gateway and Routing

Put one service between your applications and every model provider, so that an outage, a price change or a runaway tenant is handled once. Without it, each team writes its own retry loop, and together those loops turn a brownout into an outage.

## 1. Bottom Line (30-Second Summary)

**Use it when**

- Two or more applications, or two or more providers, share spend, limits or credentials.
- A provider outage of 30 minutes would be an incident for you.
- Finance asks who spent what, and nobody can answer by team or feature.

**Do not use it when**

- You have one application and one provider. Use the SDK with a timeout, two retries and a budget alert.
- You want it mainly for semantic caching. Check your repeat rate first: long-tail traffic rarely repeats.
- Nobody will own it. A gateway is a tier-0 service, and an unowned one is a shared outage.

**The one thing to remember:** the gateway must be more reliable than the providers behind it, so keep it small, stateless where possible, and boring.

## 2. Reference Architecture

```mermaid
flowchart TD
    C[Clients] --> A[Authenticate tenant]
    A --> RL{Rate limit: requests and tokens}
    RL -->|over| R429[429 with Retry-After]
    RL --> BUD{Reserve budget}
    BUD -->|exhausted| R402[402 budget exceeded]
    BUD --> XC{Exact cache}
    XC -->|hit| OUT[Response]
    XC -->|miss| SF[Single-flight: merge identical requests]
    SF --> SC{Semantic cache, opt-in per route}
    SC -->|hit and guards pass| OUT
    SC -->|miss| RT[Router: pick tier]
    RT --> CB1{Breaker A}
    CB1 -->|closed| P1[Primary]
    P1 -.->|5xx, timeout, long Retry-After| CB2{Breaker B}
    CB1 -->|open| CB2
    CB2 -->|closed| P2[Second provider]
    P2 -.->|failed| P3[Self-hosted small model]
    CB2 -->|open| P3
    P1 --> SET[Settle budget, write trace and cache]
    P2 --> SET
    P3 --> SET
    SET --> OUT
    SET --> M[(Usage ledger)]
```

**Decisions that separate a gateway from a proxy**

1. **Retries have a budget.** Google's SRE guidance caps attempts per request and warns that layered retries amplify overload ([SRE book](https://sre.google/sre-book/addressing-cascading-failures/)). Limit retries to 10% of traffic. When a provider is down, retrying everything is an attack on it and on you.
2. **Breakers open on failure rate, not on consecutive failures.** A 60% brownout rarely gives you five failures in a row.
3. **Fallback is a product decision.** A different model gives different answers. Each route needs an eval pass on its fallback before the outage, and prompts must be tested against both.
4. **Never splice streams.** Fall back only before the first token has been sent.
5. **Reserve, then settle.** Checking `spent < limit` lets 500 concurrent requests through the same gap.

**Semantic cache: useful, and the easiest way to serve someone the wrong answer.** On one curated question set, hit rates reached 61.6–68.8% ([GPT Semantic Cache](https://arxiv.org/pdf/2411.05276v1)). A study separating traffic by popularity found 40–60% for head queries and 5–15% for the tail, with false matches on code queries falling from 15% to 3% when the threshold rose from 0.80 to 0.90 ([arXiv 2510.26835](https://arxiv.org/html/2510.26835v1)). Plan with 10–30% and turn it on per route.

**Routing.** RouteLLM reports savings of up to 85% on MT-Bench while keeping 95% of GPT-4 quality, but 45% on MMLU and 35% on GSM8K ([RouteLLM](https://github.com/lm-sys/RouteLLM)). The saving depends on how much of your traffic is easy. Measure that before you train a router: a rule on route name and input length is a strong baseline.

## 3. Production Numbers & Budget Table

| Metric | p50 | p95 | Basis |
|---|---|---|---|
| Gateway overhead, cache miss | 0.08 ms | 0.13 ms | Measured on mock providers: `python main.py bench` in [blueprint 02](../../blueprints/02_resilient_llm_gateway/README.md), in process, no network |
| Gateway overhead in production | 5 ms | 20 ms | Planning estimate: one network hop, Redis for shared state, TLS |
| Exact cache hit | 3 ms | 10 ms | Planning estimate: Redis in the same zone |
| Semantic cache lookup | 25 ms | 80 ms | Planning estimate: embedding call plus vector search |
| Failover, breaker closed | 1 timeout | 1 timeout + 1 retry | Planning estimate: this is why the first-token timeout matters more than the total one |
| Failover, breaker open | < 1 ms | < 1 ms | Planning estimate: an in-memory check |

| Budget item | Value | Basis |
|---|---|---|
| Chat, no optimization beyond prompt caching | $2.78 per 1K | Simulated with the [simulator](../../blueprints/05_cost_latency_simulator/README.md) |
| Chat, 30% semantic hits | $1.95 per 1K (−30%) | Simulated: `python main.py levers --preset chat` |
| Chat, small model first, 25% escalate | $0.98 per 1K (−65%) | Simulated: same command. Assumes the escalation signal is right |
| Failure budget | 99.95% availability for the gateway, which is 21.9 minutes per month | Planning estimate |
| Combined provider availability | Two independent providers at 99.5% give 99.9975% on paper | Planning estimate: shared clouds and shared bugs make the real figure lower |
| First bottleneck | Long-lived streaming connections, not CPU. 1,000 requests/s at 5 s each is 5,000 open sockets | Derived: Little's law |

## 4. Top 5 Production Failure Modes & Mitigations

| Failure Mode | Symptom | Root Cause | Concrete Fix |
|---|---|---|---|
| Retry storm | Provider slows down, your request volume to it triples | SDK, gateway and job runner each retry three times: 27 attempts | Retry in one layer only, set SDK `max_retries=0` behind the gateway, cap retries at 10% of traffic, add full jitter |
| Semantic cache serves the wrong answer | "Cancel order 118" returns the answer for order 181 | Embeddings of near-identical sentences are close, whatever the number says | Compare numbers, negations and entities before reuse, tenant and permission scope in the key, no semantic cache on routes with user data, audit 1% of hits |
| Fallback nobody tested | Outage begins, fallback answers fail schema validation | The prompt was tuned for the primary, and the fallback was never evaluated | Run the eval suite on every provider in the chain weekly, send 1% of live traffic through the fallback, page if its pass rate drops 5 points |
| Budget race | A tenant with a $100 limit spends $2,300 in ten minutes | Spend is checked before the call and recorded after it | Reserve the maximum possible cost before the call, settle with actual usage, expire orphaned reservations |
| Gateway becomes the outage | All AI features fail together while providers are healthy | Shared Redis is down and every request waits for it, or a readiness probe checks providers | 20 ms timeout on shared state, fail open for cache and closed for budget above a small local allowance, probes check only the process itself |

## 5. Implementation Checklist

- [ ] Separate timeouts for connect, first token, gap between tokens, and total
- [ ] Exactly one layer retries, verified by a test that counts upstream attempts during a 503
- [ ] HTTP 400 is never retried or sent to another vendor
- [ ] Breaker opens on failure rate over a window with a minimum volume
- [ ] Every fallback route passes the same eval as the primary, on a schedule
- [ ] Budgets reserve before the call and return 402 when exhausted, because SDKs retry 429 automatically
- [ ] Cache keys include tenant, model, prompt version, tools and sampling settings
- [ ] Semantic cache off by default, threshold calibrated on 500+ labelled pairs per route
- [ ] Usage recorded with tenant, feature, model, cached tokens and trace id
- [ ] A quarterly game day that blocks the primary provider for 15 minutes in production

## 6. Staff / Principal Interview Traps

### Trap 1: "The provider is returning 429s. What does your gateway do?"

**Sounds right:** "Exponential backoff with jitter."

**High-bar answer:** First, which 429? A per-minute limit clears in seconds, a quota limit does not clear today. I read `Retry-After`. If it is shorter than the latency budget left on this request, I wait once. If not, I go to the fallback now, because politely waiting 60 seconds is still an outage for the user. Then I stop causing it: shape traffic with a token-based limiter below the provider limit, and reserve capacity for interactive traffic so that batch jobs hit the wall first. Backoff alone just moves the queue into my process and turns a rate limit into a memory problem.

### Trap 2: "What hit rate do you expect from semantic caching?"

**Sounds right:** "60 to 70%, as the papers show."

**High-bar answer:** Those numbers come from curated question sets. I would take a week of our logs, cluster by embedding, and compute how many requests have an equivalent earlier request in the same tenant and permission scope. Then I would label 500 pairs near the threshold, because the cost of a false hit is a wrong answer served quickly and confidently. The metric is not hit rate, it is net value: hits times saved cost, minus false hits times cost of a wrong answer. For support FAQs that is often positive. For agents and personalised answers it usually is not, and provider prompt caching gives most of the saving with no correctness risk.

### Trap 3: "Build or buy the gateway?"

**Sounds right:** "Buy. It is undifferentiated."

**High-bar answer:** The proxy part is a commodity: protocol translation, key storage, usage logs. Use an existing one. The policy part is ours: which routes may fall back to which models, what a tenant may spend, which data may leave which region. So I would adopt an open-source or managed proxy and keep policy in versioned configuration that we own and test. My exit criteria are: it adds under 20 ms at p95, it survives its own database being down, and we can replace it in a week because applications speak only the OpenAI-compatible protocol. I would also say what I would not do, which is put a third-party SaaS in the hot path without a bypass.

## 7. Runnable Blueprint Link

[`blueprints/02_resilient_llm_gateway`](../../blueprints/02_resilient_llm_gateway/README.md) is a working OpenAI-compatible gateway with the breaker, retry budget, both caches, single-flight, budgets and streaming fallback. `python main.py` runs an outage drill offline.

## Further Reading

- [Addressing Cascading Failures, Google SRE](https://sre.google/sre-book/addressing-cascading-failures/): retry budgets and load shedding, written long before LLMs and still the best chapter on this.
- [RouteLLM](https://github.com/lm-sys/RouteLLM): trained routers, with the per-benchmark savings quoted above.
- [LLMRouter](https://github.com/ulab-uiuc/LLMRouter): many routing methods behind one interface, good for comparing against a simple rule.
- [vLLM Semantic Router](https://github.com/vllm-project/semantic-router): routing by intent at the proxy layer.
- [vCache](https://arxiv.org/html/2502.03771): a semantic cache with a per-entry threshold and an error bound, instead of one global number.
- [Agentic caching engine, Towards Data Science](https://towardsdatascience.com/shipai/projects/agentic-caching-engine): a two-tier cache that refreshes only when the underlying data changed.
