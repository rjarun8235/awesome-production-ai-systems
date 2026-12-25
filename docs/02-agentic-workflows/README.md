# 02. Agentic Workflows

Let a model choose the next step while code decides what it is allowed to do. Without that split you get a loop that spends money, repeats side effects and cannot be resumed after a deploy.

## 1. Bottom Line (30-Second Summary)

**Use it when**

- The next step depends on the result of the last one, and you cannot list the branches in advance.
- A task needs three or more tools, and a wrong intermediate step can be detected and corrected.
- Tens of seconds of latency are acceptable, or the work runs in the background.

**Do not use it when**

- You can draw the flowchart. Write the flowchart, and use model calls as steps inside it.
- The p95 budget is under 3 seconds. Use one call with a good prompt.
- A mistake is irreversible and nobody can approve it. Fix the process first.

**The one thing to remember:** the model proposes, code disposes. Every limit that matters lives outside the prompt.

## 2. Reference Architecture

```mermaid
flowchart TD
    T[Task] --> Q[[Durable queue]]
    Q --> W[Worker with lease]
    W --> B{Within step, token and time budget?}
    B -->|no| STOP[Stop with partial result and reason]
    B -->|yes| M[Model proposes one action]
    M -.->|provider down| FB[Fallback model]
    FB --> VAL
    M --> VAL{Schema valid?}
    VAL -->|no, twice at most| M
    VAL -->|yes| LOOP{Same call seen 3 times?}
    LOOP -->|yes| STOP
    LOOP -->|no| POL{Policy check in code}
    POL -->|needs approval| H[Pause, notify a human]
    H -->|approve exact arguments| EX
    H -->|deny| OBS
    POL -->|allowed| EX[Run tool in sandbox with idempotency key]
    EX --> OBS[Append result, truncated]
    OBS --> CP[(Checkpoint)]
    CP --> B
    M -->|final answer| V[Validate outcome] --> DONE[Done]
```

Three decisions make this survivable:

1. **State lives in a store, not in a process.** A run is a row that any worker can pick up. That gives you deploys, crash recovery and approvals that take two days, all with one mechanism. The 12-factor agents project calls this the [stateless reducer](https://github.com/humanlayer/12-factor-agents/blob/main/content/factor-12-stateless-reducer.md).
2. **Side effects are claimed before they run and recorded after.** On restart, "claimed but not recorded" means nobody knows whether the refund went out. Retry only if the downstream API honours idempotency keys. Otherwise ask a human.
3. **Approval binds to exact arguments.** The human approves a digest of `refund(A-1002, 900)`. If the model is asked again after approval, it may produce something else.

**Choose the least freedom that works:**

| Shape | Who picks the next step | Good for |
|---|---|---|
| Prompt chain | Code | Fixed pipelines: extract, validate, write |
| Router | Model picks once, code runs the branch | Triage, model tiering |
| State machine | Model picks among allowed transitions | Support flows, onboarding, claims |
| Open tool loop | Model, within budgets | Debugging, research, coding |

## 3. Production Numbers & Budget Table

| Metric | p50 | p95 | Basis |
|---|---|---|---|
| One model step | 2.6 s | 4 s | Planning estimate: mid-size model, 200 tokens out |
| One tool call | 250 ms | 1.2 s | Planning estimate: internal APIs |
| 8-step task | 25 s | 51 s | Simulated with the [simulator](../../blueprints/05_cost_latency_simulator/README.md), p95 runs take 16 steps |
| 40-step task, larger model | 3.5 min | 8.1 min | Simulated: same simulator, planning inputs |

| Budget item | Value | Basis |
|---|---|---|
| Cost per 1K tasks, 8 steps | $24.88 | Simulated: `python main.py`, list prices |
| Same, without prompt caching | $62.42 (2.5 times) | Simulated: `python main.py levers --preset agent` |
| Cost per 1K tasks, 16 steps | $60.18 cached, $183.60 uncached | Simulated: same command with `--steps 16` |
| Default limits | 12 steps, 40K tokens, 120 s active time, 3 identical calls | Planning estimate: set each at about twice your observed p95 |
| Failure budget | ≥ 95% of tasks end in success or an explained stop. Zero duplicate side effects | Planning estimate |
| First bottleneck | Context growth. Every step re-sends the history, so doubling steps multiplies cost by about 2.4 cached and 2.9 uncached | Simulated: compare the two rows above |

**Reliability compounds.** At 98% success per step, 8 steps give 85% and 20 steps give 67%. Validation and repair after each step matter more than a slightly better model.

## 4. Top 5 Production Failure Modes & Mitigations

| Failure Mode | Symptom | Root Cause | Concrete Fix |
|---|---|---|---|
| Duplicate side effect | Customer refunded twice after a deploy | Worker died between the API call and the checkpoint, then the step ran again | Idempotency key from run, tool and arguments, claimed in a transaction before the call and passed to the downstream API |
| Silent loop | Cost spike, runs hit the timeout, no errors in the log | A tool returns "not found" and the model retries the same call with the same arguments | Count identical calls and stop at 3, return actionable errors ("order ids look like A-1234"), alert when the share of runs hitting any limit exceeds 2% |
| Context rot | The agent forgets the original constraint around step 15 | Raw tool output fills the window | Cap tool output at about 4K characters, store the full result by reference, restate the goal and open items in a compact state block |
| Success that did not happen | Agent says "Email sent" and it was not | The final answer is generated text, not a check of the world | Verify the outcome in code against the effects table before marking the run done. In one study, 57% of 303 agent bugs raised no error at all ([arXiv 2612.32710](https://arxiv.org/html/2612.32710)) |
| Schema drift | Tool-call failures jump after an API or model change | The tool contract changed and the prompt example did not, or the new model formats arguments differently | Generate tool descriptions from the typed schema, reject unknown fields, pin the model version, run the tool-call eval slice in CI |

## 5. Implementation Checklist

- [ ] Step, token, time and spend limits enforced in code before each model call
- [ ] State checkpointed after every transition, and a test that kills the worker mid-tool and resumes
- [ ] Every side-effecting tool takes an idempotency key, with a test that replays it
- [ ] Tool arguments validated by a strict schema that rejects unknown fields
- [ ] Approval shows the exact arguments, expires, and cannot be satisfied by a different action
- [ ] Tool errors tell the model what to do next and never include stack traces or secrets
- [ ] Code execution and browsing run in a sandbox with no credentials and an egress allowlist
- [ ] A worker lease prevents two processes from advancing the same run
- [ ] Every stop has a machine-readable reason, charted by reason
- [ ] A kill switch disables one tool for all runs without a deploy

## 6. Staff / Principal Interview Traps

### Trap 1: "How do you guarantee exactly-once execution of a tool?"

**Sounds right:** "Checkpoint after each step and resume from the last one."

**High-bar answer:** You cannot get exactly-once delivery across a network boundary. You get at-least-once delivery plus an idempotent effect. The gap is between the API call succeeding and our checkpoint being written. So I claim the key in our database first, pass the same key downstream, and record the result after. On restart, a claimed but unrecorded effect is unknown. If the downstream API deduplicates, I retry with the same key. If it does not, such as plain SMTP, I stop and ask a human, or accept a rare duplicate where that is harmless. Then I would name which of our tools fall in each group.

### Trap 2: "The agent fails 15% of tasks. Would you use a better model?"

**Sounds right:** "Yes, a frontier model reasons better."

**High-bar answer:** First, where does it fail? I would bucket failed traces: wrong tool, wrong arguments, misleading tool result, lost context, or stopped by budget. Tool design usually dominates. Two tools with overlapping descriptions confuse every model. An error that says "400" teaches nothing. Then the arithmetic: at eight steps, 85% task success means about 98% per step, so fixing one weak step beats raising all of them slightly. A bigger model is a hypothesis to test on the eval set with cost per successful task as the metric, not cost per call.

### Trap 3: "Where do you put human approval?"

**Sounds right:** "Before every important action."

**High-bar answer:** Approval is a scarce resource. If people see 200 requests a day, they click yes, and the control becomes theatre. I rank actions by reversibility and blast radius. Reversible and small runs alone with an audit log. Irreversible or above a limit needs approval. A combination of untrusted input, sensitive access and an outbound side effect always needs it. I make the request reviewable in ten seconds by showing the exact arguments and the evidence. I measure approval rate and time: 99.9% approved in under two seconds means the threshold is wrong.

## 7. Runnable Blueprint Link

[`blueprints/04_tool_agent_with_guardrails`](../../blueprints/04_tool_agent_with_guardrails/README.md) implements this loop with SQLite checkpoints. Its tests kill the process before and after a refund and prove that the money moves once.

## Further Reading

- [Building Effective AI Agents, Anthropic](https://www.anthropic.com/engineering/building-effective-agents): the distinction between workflows and agents used here.
- [A Practical Guide to Building Agents, OpenAI](https://cdn.openai.com/business-guides-and-resources/a-practical-guide-to-building-agents.pdf): tool risk ratings and when to hand off to a person.
- [Unrolling the Codex agent loop, OpenAI](https://openai.com/index/unrolling-the-codex-agent-loop): how a production loop manages context and prompt caching.
- [12-factor agents, factor 12](https://github.com/humanlayer/12-factor-agents/blob/main/content/factor-12-stateless-reducer.md): the agent as a stateless reducer over events.
- [LLM Powered Autonomous Agents, Lil'Log](https://lilianweng.github.io/posts/2023-06-23-agent): planning, memory and tool use, with the research behind each.
- [Mastering AI System Design, Chapter 10](https://github.com/ava-orange-education/Mastering-AI-System-Design/tree/main/Chapter%2010): companion code for a design-oriented treatment.
