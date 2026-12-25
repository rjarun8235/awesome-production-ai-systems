# 00. Decision Matrix: Prompting vs RAG vs Fine-Tuning vs Multi-Agent

Most teams pick the architecture first and discover the problem later. This page works the other way: answer up to ten questions, get a starting point (it may be no AI at all), and know which measurement would justify moving up. The [Pattern Explorer](https://rjarun8235.github.io/awesome-production-ai-systems/#/wizard) asks the same questions interactively.

## The 60-second version

```mermaid
%%{init: {"flowchart": {"nodeSpacing": 16, "rankSpacing": 36, "wrappingWidth": 130, "padding": 8}}}%%
flowchart TD
    Y{Would rules, a query or a form cover almost every case?} -->|yes| Z[Plain code, no model]
    Y -->|no| A[What fails with a good prompt and a strong model?]
    A --> B{Does the model lack facts?}
    B -->|yes| C{Do the facts fit in context and rarely change?}
    C -->|yes| D[Put them in a cached prompt]
    C -->|no| E[RAG: guide 01]
    B -->|no| F{Does it lack behaviour: format, tone, narrow skill?}
    F -->|yes| G{Do you have 500+ graded examples and an eval?}
    G -->|no| H[Few-shot prompt, build the eval: guide 05]
    G -->|yes| I[Fine-tune or distil: guide 08]
    F -->|no| J{Does it need to act or look things up mid-task?}
    J -->|no| K[Keep the prompt, fix the spec]
    J -->|yes| L{Can you draw the steps in advance?}
    L -->|yes| M[Workflow with model calls as steps: guide 02]
    L -->|no| N{Parallel, read-heavy, larger than one context?}
    N -->|no| O[Single tool agent: guide 02]
    N -->|yes| P[Multi-agent: guide 03]
```

The order matters. Each arrow to the right adds a system that can page you.

## What each choice costs

Costs come from the [simulator](../blueprints/05_cost_latency_simulator/README.md) using list prices from 25 December 2026. Token counts and latency inputs are planning estimates, so use the ratios with more confidence than the absolute values.

| Approach | Cost per 1K requests | p50 / p95 | Fixes | Does not fix | New way to get paged |
|---|---|---|---|---|---|
| Plain code, no model | No tokens | Milliseconds | Known rules, lookups, calculations | Free text, judgement | A case nobody wrote a rule for |
| Prompt, small model | $0.13 | 0.6 s / 1.5 s | Unclear instructions, output format | Missing facts | Provider changes the model under you |
| Prompt, mid-size model | $2.78 | 3.5 s / 4.8 s | Same, with harder reasoning | Missing facts | Same |
| Fixed workflow, three model calls | About $8 (planning estimate: three mid-size calls) | About 10 s in sequence (planning estimate) | Known steps, each one testable | Inputs that need a step you did not draw | One bad step feeds the next |
| RAG with reranker | $7.05 | 4.3 s / 5.6 s | Missing, private or changing facts | Behaviour, multi-step tasks | Stale index, permission leak |
| Fine-tuned small model | Close to the small-model row, plus training and hosting | 0.6 s / 1.5 s | Style, format, narrow skill, unit cost | Facts that change | Silent drift, retraining debt |
| Tool agent, 8 steps | $24.88 | 25 s / 51 s | Tasks whose next step depends on the last result | Bad tools | Loops, runaway spend, wrong side effects |
| Multi-agent, one lead and three workers | About $100 (planning estimate: four 8-step agents) | Depends on the slowest worker | Broad parallel research | Tasks with shared state | Coordination failure, token blowup |

Anthropic reports the same shape from production: agents used about 4 times the tokens of chat, and multi-agent systems about 15 times ([Anthropic](https://www.anthropic.com/research/multi-agent-research-system)).

## Score your problem

**Question 1:** Would written rules, a database query or a form handle almost every case? If yes, build that and stop here. It needs no tokens and no eval set, and every branch can have a test.

If no, go through the table. For every question you answer with yes, add the points in that row. The highest column is your starting point, not your destination. On a tie, take the simpler one, which is further left.

| Question | Prompting | Fixed workflow | RAG | Fine-tuning | Single agent | Multi-agent |
|---|---|---|---|---|---|---|
| Do answers depend on private or changing facts? | 0 | 0 | +3 | −2 | +1 | 0 |
| Must every answer cite a source? | 0 | 0 | +3 | −2 | 0 | 0 |
| Is the failure about style, format or a narrow label set? | +2 | 0 | 0 | +3 | −1 | −2 |
| Do you have 500+ graded examples? | 0 | 0 | 0 | +2 | 0 | 0 |
| Does it take several steps that you can list in advance? | 0 | +4 | 0 | 0 | −3 | −3 |
| Does the next step depend on the last result? | −2 | −2 | −1 | −2 | +3 | +2 |
| Does the work split into independent, read-only parts that together exceed one context? | 0 | +1 | −1 | 0 | 0 | +3 |
| Is the p95 budget under 3 seconds? | +2 | −1 | +1 | +2 | −3 | −4 |
| Is there no eval set yet? | +2 | 0 | 0 | −3 | −1 | −3 |

Two rules override the score:

1. **No eval, no upgrade.** Without a golden set you cannot tell whether the bigger architecture helped. Start with [guide 05](05-evals-and-regression-ci/README.md).
2. **Irreversible actions need code-level controls** whatever the score says. Read [guide 06](06-guardrails-and-security/README.md) before the agent gets write access.

## Exit criteria: when to move up

| You are at | Stay until | Then try |
|---|---|---|
| Plain code | People keep handling the same kind of leftover case by reading it, because no rule fits | A prompt for those cases only |
| Prompting | Error analysis on 100 real failures shows more than 30% are missing facts | RAG |
| Prompting | More than 30% are format or behaviour errors that survive few-shot examples | Fine-tuning |
| Fixed workflow | Traces show inputs that need a step you did not draw | Single agent for that step only |
| RAG | Recall@10 is above 90% and answers are still wrong because one lookup is not enough | Single agent with search as a tool |
| Single agent | Traces show the context filling with read-only exploration that could run in parallel | Multi-agent |
| Any | The larger design beats the smaller one on your eval by more than the confidence interval | Keep it |

The percentages are planning thresholds. What matters is that you write yours down before you look at the results.

## Five expensive misroutes

| What people do | Why it fails | Do this |
|---|---|---|
| Fine-tune to teach facts | The model learns to sound informed. Facts change and weights do not | RAG, then fine-tune for style if needed |
| Add RAG to fix tone or format | Retrieval adds context, not discipline | Schema enforcement and few-shot examples |
| Use an agent where a workflow would do | Every free choice is a new failure path | Hard-code the known steps |
| Split one agent into five for clarity | Role names are not a performance feature. Each handoff loses context | Better tools and one context |
| Move to a bigger model to fix retrieval | A stronger model writes more convincing answers from the wrong page | Measure recall first |

## Combinations that work

- **RAG plus a small fine-tuned reranker or router.** Facts stay in the index, the cheap model learns only the ranking.
- **Workflow with one agentic step.** Fixed intake, one bounded agent, fixed validation. Most "agents" in production should look like this.
- **Large model as teacher, small model in production.** Ship on the large model, capture graded traces, distil when volume pays for it. See [guide 08](08-data-flywheels/README.md).

## Worked examples

**Invoice total check.** Add the lines, compare with the total, flag a mismatch. Rules cover every case, so write plain code. A model would add cost, delay and wrong sums.

**Contract intake.** Extract the fields, compare them with your standard terms, draft a summary: the same three steps for every contract. A fixed workflow scores highest. You can test each step alone, which you cannot do with an agent that picks its own order.

**Internal policy assistant.** Facts are private and change monthly, citations are required, p95 budget is 6 s. RAG scores highest. Skip agents: one lookup answers most questions. Budget about $7 per 1K questions.

**Ticket routing, 2 million per month.** Fixed label set, 1.5 s budget, labels already exist. Fine-tuning scores highest, and the bill says wait: a prompted small model costs $0.13 per 1K, about $260 a month. Train only if the prompt misses your accuracy target, because there is little cost left to save.

**Refund assistant.** The next step depends on the order status, and money moves. A single agent scores highest. Give it typed tools, idempotency keys and human approval above a limit: [blueprint 04](../blueprints/04_tool_agent_with_guardrails/README.md). Not multi-agent, because there is one shared state.

**Market research brief.** Dozens of independent sources, read-only, and each finding changes what to look for next. Minutes are acceptable and the value per task is high. This is where multi-agent earns its cost.
