# 01. Production RAG

Answer questions from private, changing documents, with citations, and say "I don't know" when the documents do not contain the answer. Without this discipline you get fluent answers from the wrong page.

## 1. Bottom Line (30-Second Summary)

**Use it when**

- Answers depend on facts that are private, larger than the context window, or updated more often than you retrain.
- Users or auditors need to see the source.
- Different users may see different documents.

**Do not use it when**

- The whole corpus is under roughly 50K tokens and changes rarely. Put it in a cached prompt instead: fewer parts, no recall problem.
- The question is an aggregation ("how many contracts expire in May?"). Use SQL.
- The failure is tone or format. Use few-shot examples or [fine-tuning](../08-data-flywheels/README.md).

**The one thing to remember:** most wrong answers are retrieval failures. Measure recall before you touch the prompt or the model.

## 2. Reference Architecture

```mermaid
flowchart TD
    subgraph Ingest
        S[Sources] --> Q[[Change queue]]
        Q --> C[Parse and chunk by heading]
        C --> H{Content hash changed?}
        H -->|no| X[Skip]
        H -->|yes| E[Embed and index]
        Q -->|poison message| DLQ[[Dead-letter queue]]
        S -->|delete or supersede| T[Tombstone]
    end
    subgraph Serve
        U[Question + user groups] --> AC{Semantic cache, keyed by user groups and index version}
        AC -->|hit| OUT[Answer with citations]
        AC -->|miss| F[ACL and freshness pre-filter]
        F --> B[BM25 top 20]
        F --> D[Dense top 20]
        B --> R[Rank fusion]
        D --> R
        R --> RR[Reranker]
        RR -.->|timeout| FO[Fused order]
        RR --> G{Score above threshold?}
        FO --> L
        G -->|no| ABS[Say: not found]
        G -->|yes| L[LLM with numbered sources]
        L --> V{Citations supported?}
        V -->|no| ABS
        V -->|yes| OUT
    end
    E --> IDX[(Hybrid index)]
    T --> IDX
    IDX --> B
    IDX --> D
```

Four decisions carry most of the weight:

1. **Two retrievers, because they fail differently.** Keyword search finds `ERR-4013` and misses "money back". Dense search does the opposite. Fusing by rank avoids comparing BM25 scores with cosine scores, and `k = 60` is the constant from the [original RRF paper](https://dl.acm.org/doi/pdf/10.1145/1571941.1572114).
2. **Permissions filter before ranking, never after.** A post-filter returns too few results to restricted users and leaks through counts and scores.
3. **Refusing is a feature with a threshold.** The reranker score decides whether to call the model at all, which also saves the cost of answering unanswerable questions.
4. **Every dependency has a worse but working path.** No reranker means fused order. That path has no score to threshold, so the prompt rule and the citation check do the refusing. No embedding service means keyword results only.

**Chunking.** Split on document structure, keep 150–400 tokens per chunk, and prepend title and heading to every chunk. "After 14 days the charge is final" is unfindable without the words "refund policy" attached. Anthropic measured the effect of adding context: top-20 retrieval failure fell from 5.7% to 3.7% with contextual embeddings, to 2.9% with contextual BM25 added, and to 1.9% with reranking ([Anthropic](https://www.anthropic.com/engineering/contextual-retrieval)).

**Context order.** Models use the start and end of a long context better than the middle ([Liu et al.](https://arxiv.org/abs/2307.03172)). Send four to eight strong chunks, not forty weak ones.

## 3. Production Numbers & Budget Table

| Stage | p50 | p95 | Basis |
|---|---|---|---|
| Query embedding | 40 ms | 150 ms | Planning estimate: hosted API, same region |
| Hybrid search, up to 10M chunks | 30 ms | 120 ms | Planning estimate: warm index, filters on indexed fields |
| Rerank 20–50 chunks | 200 ms | 600 ms | Planning estimate. Cited reference points: 447 ms average for [Cohere Rerank 4 Fast](https://agentset.ai/rerankers/cohere-rerank-4-fast), 614 ms for [Pro](https://agentset.ai/rerankers/cohere-rerank-4-pro) |
| Time to first token | 800 ms | 2.0 s | Planning estimate: mid-size model, 4K tokens in |
| Full answer, 350 tokens | 4.3 s | 5.6 s | Simulated with the [simulator](../../blueprints/05_cost_latency_simulator/README.md) from the inputs above |

| Budget item | Value | Basis |
|---|---|---|
| Cost per 1K requests | $7.05, of which $2.50 is reranking | Simulated: `python main.py levers --preset rag`, list prices |
| Reranking priced per token instead of per search | About $0.30 per 1K instead of $2.50 | Derived: 6K tokens per call at $0.05 per 1M tokens on Cohere's own API, against $2.00–2.50 per 1K searches at resellers ([price comparison](https://broadrouter.com/reranker-api-pricing/cohere/)) |
| With 30% semantic cache hits | $4.94 (−30%) | Simulated: same command |
| Without prompt caching | $8.31 (+18%) | Simulated: same command |
| Failure budget | 99.5% of questions answered or correctly refused, which is 3.6 hours of failure per month | Planning estimate |
| Quality budget | Recall@10 ≥ 90%, unsupported claims ≤ 2%, false refusals ≤ 5% | Planning estimate: set yours from user impact |
| Freshness budget | Source change visible in under 15 minutes, deletion in under 5 | Planning estimate |
| First bottleneck | Re-embedding after a model change: every chunk must be embedded again before you can switch | Planning estimate: keep storage for two indexes side by side |

## 4. Top 5 Production Failure Modes & Mitigations

| Failure Mode | Symptom | Root Cause | Concrete Fix |
|---|---|---|---|
| Superseded document wins | Confident answer from last year's policy, with a valid citation | Old version is still indexed and matches the query better than the new one | Store `superseded_by` and `updated_at`, exclude superseded documents in the pre-filter, warn when a cited source is older than its review interval |
| Permission leak | A user sees a fact from a document they cannot open | ACLs copied at ingestion and never refreshed, or filtering after top-k | Filter on groups inside the search query, include the ACL in the content hash so a permission change re-indexes, run a nightly test with a no-access user that must return nothing |
| Identifier blindness | "What is ERR-4013?" returns the generic errors page | Dense embeddings blur rare tokens, or the tokenizer splits the code | Keep identifiers whole in the keyword index, use hybrid search, track recall for identifier questions as its own slice |
| Mixed embedding spaces | Recall drops across the board with no error after a deploy | The query embedder was upgraded and the index was not | Stamp every vector with the model version, refuse to start if query and index versions differ, migrate by dual-writing to a second index and switching an alias |
| Citation theatre | Answers carry `[2]` but source 2 says something else | The model writes citations as text and nobody checks them | Verify each sentence against its cited chunk, drop unsupported sentences, alert when the drop rate exceeds 2% over an hour |

## 5. Implementation Checklist

- [ ] A golden set of 100+ real questions, tagged by kind (identifier, paraphrase, multi-part, unanswerable), with recall@k tracked per kind
- [ ] Keyword and dense retrieval both measured alone, fused, and reranked, so each stage has proven its place
- [ ] ACL filter runs inside the search call, and a test proves a user with no groups gets zero results
- [ ] Deleting a source removes all its chunks within the freshness budget, checked by a synthetic delete every hour
- [ ] Embedding model name and version stored with every vector and checked at startup
- [ ] Refusal threshold calibrated on unanswerable questions, not guessed
- [ ] Reranker timeout at or below 1.5 s, with fused order as the tested fallback
- [ ] Citations verified after generation, with the drop rate on a dashboard
- [ ] Index age exposed as a metric: `now − max(updated_at)` per source, with an alert per source
- [ ] Retrieved text treated as untrusted input, as in [guide 06](../06-guardrails-and-security/README.md)

## 6. Staff / Principal Interview Traps

### Trap 1: "Context windows are a million tokens now. Why retrieve at all?"

**Sounds right:** "RAG is a workaround that long context makes obsolete."

**High-bar answer:** Long context and retrieval solve different problems. Retrieval enforces permissions per user, gives a citation per claim, keeps cost proportional to the answer instead of the corpus, and lets a delete take effect in minutes. At $1 per million input tokens, an uncached 500K-token prompt costs $500 per 1K questions before output, against about $7 for the RAG path. I would use long context for a small stable corpus with prompt caching, and I would use retrieval to choose what goes into a long context for the rest. Then I would name the test: same golden set, both designs, compare accuracy per dollar.

### Trap 2: "Users say answers are wrong. What do you do first?"

**Sounds right:** "Try a better model, or tune the prompt."

**High-bar answer:** Split the error. Take 100 failures and check whether the right chunk was in the retrieved set. If it was missing, it is a retrieval problem: look at chunking, the missing retriever, or a stale index. If it was there but ranked low, it is a reranking problem. If it was in the prompt and the answer is still wrong, only then is it a generation problem. Each bucket has a different owner and a different fix. Changing the model first hides retrieval failures behind better prose.

### Trap 3: "How do you change the embedding model with zero downtime?"

**Sounds right:** "Re-embed everything overnight, then deploy."

**High-bar answer:** Vectors from two models are not comparable, so there is never a safe moment with one mixed index. Create index B, dual-write new changes to A and B, backfill B from the source of truth, not from A. Compare recall on the golden set and shadow 1–5% of live queries. Move the alias, keep A warm for a week, and only then delete it. The cache keys must include the index version, or users keep receiving answers from the old one. I would also budget for it: the backfill is rate-limited by the embedding API, not by our compute.

## 7. Runnable Blueprint Link

[`blueprints/01_hybrid_rag_with_reranker`](../../blueprints/01_hybrid_rag_with_reranker/README.md) implements the serving path: hybrid retrieval, rank fusion, reranking with fallback, ACL and staleness filters, verified citations and refusal. `python main.py --eval` prints the recall ablation per question kind.

## Further Reading

- [Contextual Retrieval, Anthropic](https://www.anthropic.com/engineering/contextual-retrieval): the ablation behind the chunk-context advice above.
- [AI Search, Databricks](https://docs.databricks.com/aws/en/vector-search/vector-search): how a managed index handles sync, filters and hybrid queries.
- [Decoupled by Design: Billion-Scale Vector Search, Databricks](https://www.databricks.com/blog/decoupled-design-billion-scale-vector-search): separating storage from compute when vectors no longer fit in memory.
- [Adaptive Chunking](https://github.com/ekimetrics/adaptive-chunking): choosing a chunking method per document instead of one global size.
- [PageIndex](https://github.com/VectifyAI/PageIndex): a vectorless alternative that navigates document structure, worth testing on long structured reports.
- [LettuceDetect](https://github.com/KRLabsOrg/LettuceDetect): span-level grounding checks, the step up from lexical citation verification.
