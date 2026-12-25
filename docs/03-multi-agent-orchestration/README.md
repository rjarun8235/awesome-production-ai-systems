# 03. Multi-Agent Orchestration

Split one task across several model contexts, and pay for it in tokens, latency and coordination. It is worth it less often than conference talks suggest.

## 1. Bottom Line (30-Second Summary)

**Use it when**

- The work divides into independent, read-heavy parts that together exceed one context window.
- Task value is high enough to absorb several times the cost of a single agent.
- Parts need different permissions, such as a reader that touches the web and a writer that never does.

**Do not use it when**

- Subtasks share state that changes. Two agents editing one codebase or one customer record will conflict. Use one agent.
- The motive is tidiness. Roles such as "planner" and "critic" inside one context cost nothing.
- You have not measured a single agent with good tools on the same eval. That is the baseline to beat.

**The one thing to remember:** agents should share artifacts, not conversations.

## 2. Reference Architecture

```mermaid
flowchart TD
    U[Task] --> S[Supervisor: plan, budget, stop rules]
    S --> TB[(Task table: id, owner, deadline, state, attempt)]
    TB --> Q[[Work queue]]
    Q --> W1[Worker A: web, read only]
    Q --> W2[Worker B: documents, read only]
    Q --> W3[Worker C: database, read only]
    W1 --> A[(Artifact store: findings with sources)]
    W2 --> A
    W3 --> A
    W1 -.->|lease expired| Q
    A --> J{Quorum or deadline?}
    J -->|enough| V[Verifier: checks claims against sources]
    J -->|deadline| P[Continue with partial results, list gaps]
    P --> V
    V -->|gap, one more round at most| S
    V --> WR[Single writer] --> OUT[Result]
    BUD[Global token budget] -.->|exhausted| P
```

| Topology | Control | Best for | Breaks when |
|---|---|---|---|
| Supervisor | Central plan, workers report back | Research, broad analysis | The supervisor's context fills with worker transcripts |
| Handoff | One active agent, ownership moves | Support flows with distinct skills | Agents pass a task back and forth |
| Swarm or peer to peer | Nobody, by design | Experiments | Production. No owner, no bound, no explanation |

Three decisions the diagram encodes:

1. **One writer.** Workers read in parallel and a single agent writes. This removes most conflicts by construction.
2. **The join has a deadline.** Waiting for all workers means the slowest one sets your latency and one dead worker is a deadlock. Continue with a quorum, and say what is missing.
3. **Budget is global and reserved.** The supervisor hands each worker an allowance from one pool. Per-agent limits multiply: five agents with 100K each is a 500K incident.

## 3. Production Numbers & Budget Table

| Metric | p50 | p95 | Basis |
|---|---|---|---|
| Supervisor planning step | 5 s | 12 s | Planning estimate: larger model, 500 tokens out |
| One worker, 8 steps | 25 s | 51 s | Simulated with the [simulator](../../blueprints/05_cost_latency_simulator/README.md) |
| Fan-out of 3 workers | 35 s | 65 s | Planning estimate: the maximum of three draws, not the average |
| End to end, one round | 55 s | 100 s | Planning estimate: plan, fan-out, verify, write |

| Budget item | Value | Basis |
|---|---|---|
| Cost per 1K tasks | About $100: a lead and three workers at $24.88 each | Planning estimate built on the simulator's 8-step agent |
| Token multiple against chat | About 15 times, against about 4 times for a single agent | Cited: [Anthropic](https://www.anthropic.com/research/multi-agent-research-system) |
| Quality gain where it fits | +90.2% over a single agent on an internal research eval | Cited: same source. Vendor-reported, breadth-first research only |
| Fan-out limit | 3–5 workers, depth 1 | Planning estimate: raise it only with eval evidence |
| Failure budget | ≥ 95% of tasks return a result. ≤ 10% of results are partial, and every partial says so | Planning estimate |
| First bottleneck | Provider tokens-per-minute limits. Fan-out turns one user into a burst | Planning estimate: reserve quota per task before fan-out |

**Tail latency grows with fan-out.** If each worker has a 5% chance of being slow, a join over 3 workers is slow 14% of the time, and over 10 workers 40% of the time.

## 4. Top 5 Production Failure Modes & Mitigations

A study of multi-agent failures identified 14 distinct modes ([MAST](https://arxiv.org/html/2503.13657v2)). A later analysis attributes 44.2% to system design, 32.3% to misalignment between agents and 23.5% to verification ([preprint](https://doi.org/10.20944/preprints202612.0317.v1)). Most are architecture problems, not model problems.

| Failure Mode | Symptom | Root Cause | Concrete Fix |
|---|---|---|---|
| Handoff ping-pong | Two agents transfer the same case until the timeout | Each agent's instructions say the other one owns it | Record handoffs in the task row, refuse a transfer back to a previous owner without new evidence, stop at 3 and send to a person |
| Join deadlock | Runs hang with all but one worker finished | The supervisor waits for a worker that crashed or is waiting for the supervisor | Lease with heartbeat on each subtask, deadline on the join, quorum rule, no worker may call back to the supervisor |
| Token blowup | One task costs 50 times the median | Workers spawn workers, or full transcripts are copied between agents | Depth limit of 1, one global budget with reservations, pass artifact ids and 200-word summaries, never transcripts |
| Duplicate or missing work | Three workers research the same company and nobody covers the fourth | Vague delegation such as "research the market" | Each subtask states objective, scope, exclusions, output schema and stop rule. The supervisor checks coverage before fan-out |
| Confident synthesis of a wrong finding | The final report repeats one worker's hallucination as fact | The writer trusts worker prose, and agreement is mistaken for evidence | Findings carry source and quote, the verifier opens the source, unsupported claims are removed and not softened |

## 5. Implementation Checklist

- [ ] A single-agent baseline on the same eval, with cost per successful task for both
- [ ] Fan-out, depth and total rounds capped in code
- [ ] One token budget per task, reserved before fan-out and checked by every worker
- [ ] Subtask contract with objective, scope, exclusions, output schema and deadline
- [ ] Leases and heartbeats, so a dead worker's task is reassigned or skipped
- [ ] Join by quorum or deadline, and partial results labelled as partial
- [ ] Exactly one agent with write access to each resource
- [ ] Handoff history stored outside the prompt, with a hard limit
- [ ] One trace id across all agents, with cost attributed to parent task and worker
- [ ] A worker that reads untrusted content has no private data access and no outbound tools

## 6. Staff / Principal Interview Traps

### Trap 1: "Design a system with a planner, a coder, a reviewer and a tester agent."

**Sounds right:** Drawing four boxes with arrows between them.

**High-bar answer:** I would first ask what the split buys. These four roles work on the same mutable state, so every arrow is a lossy handoff and the coder's reasons never reach the reviewer. I would start with one agent that has a test runner as a tool, because a failing test is a better reviewer than another opinion. I would then add one separate context where independence has value: a reviewer that sees only the diff and the requirement, not the author's reasoning. If I needed parallelism, I would split by module with isolated branches, not by role. The measure is merged changes per dollar against the single agent.

### Trap 2: "How do you prevent deadlock?"

**Sounds right:** "Add a timeout."

**High-bar answer:** A timeout detects a deadlock and does not prevent it. The four classic conditions apply, so I remove circular wait: control flows one way, workers never call the supervisor or each other, and the task graph is acyclic by construction. Then I handle the lookalikes. Livelock, where agents keep handing off, needs a transition limit. A dead worker needs a lease with heartbeat. A slow worker needs a quorum join. After a timeout I return partial results with named gaps, because killing the whole task wastes everything the finished workers produced.

### Trap 3: "Three agents vote and the majority wins. Does that improve accuracy?"

**Sounds right:** "Yes, ensembles reduce error."

**High-bar answer:** Only if errors are independent. Three copies of one model with one prompt and the same retrieved page share their mistakes, so voting mostly raises confidence in the same wrong answer at three times the cost. If each is right 80% of the time and errors were independent, a majority would reach 90%. With highly correlated errors it stays near 80%. I would look for real independence: different sources, a different model family, or a deterministic check. One verifier that opens the cited source usually beats two more voters.

## 7. Runnable Blueprint Link

There is no separate multi-agent blueprint in v1, on purpose: get one agent right first. [`blueprints/04_tool_agent_with_guardrails`](../../blueprints/04_tool_agent_with_guardrails/README.md) is the worker in this architecture, with budgets, checkpoints and idempotency. [`blueprints/05_cost_latency_simulator`](../../blueprints/05_cost_latency_simulator/README.md) prices the fan-out before you build it.

## Further Reading

- [How we built our multi-agent research system, Anthropic](https://www.anthropic.com/research/multi-agent-research-system): the token multiples above, and candid notes on delegation failures.
- [Why Do Multi-Agent LLM Systems Fail?](https://arxiv.org/html/2503.13657v2): the MAST taxonomy, useful as a review checklist.
- [A Practical Guide to Building Agents, OpenAI](https://cdn.openai.com/business-guides-and-resources/a-practical-guide-to-building-agents.pdf): the manager and decentralized patterns, with code for both.
- [Research agent demo, Claude Agent SDK](https://github.com/anthropics/claude-agent-sdk-demos/tree/main/research-agent): a small readable supervisor with parallel researchers.
- [Small Language Models are the Future of Agentic AI](https://arxiv.org/abs/2506.02153): the case for cheap specialist workers under a stronger lead.
