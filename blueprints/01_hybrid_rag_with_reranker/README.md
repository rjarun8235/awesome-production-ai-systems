# 01. Hybrid RAG with Reranker

BM25 and dense retrieval, fused by rank, reranked, answered with checked citations, and willing to say "I don't know". About 800 lines, no framework. Pattern guide: [Production RAG](../../docs/01-production-rag/README.md).

## Run it

```bash
cd blueprints/01_hybrid_rag_with_reranker
pip install -r requirements.txt
python main.py          # offline demo, no API key
```

```bash
python main.py --eval           # recall@1 per retrieval stage, plus abstention
python main.py --eval --k 3
python main.py "How long do you keep my prompts?"
python -m pytest
```

## What `--eval` shows

Recall@1 on the 20 answerable questions in `data/golden.jsonl`, offline mode:

| Stage | Identifier (5) | Paraphrase (8) | Mixed (7) | All (20) |
|---|---|---|---|---|
| BM25 | 100% | 25% | 86% | 65% |
| Dense | 60% | 88% | 86% | 80% |
| Hybrid (RRF) | 100% | 38% | 86% | 70% |
| Hybrid + rerank | 100% | 62% | 86% | 80% |

Read the columns, not the last one. Keyword search fails on paraphrases and dense search fails on error codes. Fusion fixes identifiers but, at rank 1, a weak BM25 list drags paraphrases down. That is why fusion feeds a reranker instead of the prompt. At `--k 3` hybrid reaches 95% and this toy reranker drops to 90%, which is the case for measuring every stage on your own questions before you pay for it.

**These numbers describe the harness, not the technique.** The offline embedder is feature hashing plus a short concept list, and the offline reranker is term coverage. Twenty questions also means one question moves a row by 5 points. Point the blueprint at real models before drawing conclusions.

## Use real models

| Variable | Purpose |
|---|---|
| `LLM_MODE` | `mock` (default), `openai`, `ollama`, or `auto` to use a key if set, then Ollama, then the mock |
| `OPENAI_API_KEY`, `OPENAI_BASE_URL`, `OPENAI_MODEL` | Any OpenAI-compatible chat API, with `LLM_MODE=openai` |
| `OLLAMA_BASE_URL`, `OLLAMA_MODEL` | A local server, with `LLM_MODE=ollama` |
| `EMBED_BASE_URL`, `EMBED_MODEL`, `EMBED_API_KEY` | Any OpenAI-compatible `/embeddings` endpoint |
| `RERANK_URL`, `RERANK_MODEL`, `RERANK_API_KEY`, `RERANK_MIN_SCORE` | Any endpoint with the common `/rerank` request shape |

A key alone never starts a paid call. `RERANK_MIN_SCORE` decides when the system refuses to answer. Score scales differ between rerankers, so recalibrate it with `--eval` when you change models.

## Production behaviours to copy

| Behaviour | Where |
|---|---|
| Identifiers such as `ERR-4013` stay whole in the keyword index | `hybrid_rag/text.py` |
| Title and heading travel with every chunk | `chunking.py`, `Chunk.indexed_text` |
| Unchanged documents cost no embeddings, and an ACL change forces a re-index | `chunking.py`, `Document.content_hash` |
| Deletes and updates leave no orphan chunks | `index.py`, `HybridIndex.upsert` |
| Access control and superseded documents are filtered before ranking | `index.py`, `HybridIndex._visible` |
| Reranker or embedder outage degrades to fused or keyword-only results | `pipeline.py`, `RagPipeline.retrieve` |
| No completion is bought when nothing relevant was found | `pipeline.py`, `RagPipeline.ask` |
| Uncited, wrongly cited or unsupported sentences are removed | `pipeline.py`, `verify_citations` |

## What this leaves out

- **Scale.** The index is an in-memory scan. Keep the class interface and put your search engine behind it.
- **Entailment.** The citation check is lexical. It catches an invented figure but not "is" turned into "is not".
- **Parsing.** Input is clean Markdown. Tables and scanned PDFs are where most real ingestion effort goes.
