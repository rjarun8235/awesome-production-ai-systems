from __future__ import annotations

from dataclasses import replace
from datetime import date
from pathlib import Path

import httpx
import numpy as np
import pytest
from hybrid_rag import (
    Document,
    HybridIndex,
    OfflineEmbedder,
    OfflineReranker,
    RagPipeline,
    chunk_document,
    load_corpus,
    reciprocal_rank_fusion,
)
from hybrid_rag.evaluate import abstention, load_golden, recall_ablation
from hybrid_rag.llm import ChatClient
from hybrid_rag.pipeline import ABSTAIN, extractive_mock, verify_citations
from hybrid_rag.text import tokenize

DATA = Path(__file__).parents[1] / "data"
PUBLIC = frozenset({"public"})


class CountingEmbedder(OfflineEmbedder):
    def __init__(self):
        super().__init__()
        self.texts = 0

    def embed(self, texts: list[str]) -> np.ndarray:
        self.texts += len(texts)
        return super().embed(texts)


def make_pipeline(reply=extractive_mock, **kwargs) -> RagPipeline:
    index = HybridIndex(kwargs.pop("embedder", OfflineEmbedder()))
    for doc in load_corpus(DATA / "corpus.jsonl"):
        index.upsert(doc)
    reranker = kwargs.pop("reranker", OfflineReranker())
    return RagPipeline(
        index, reranker, ChatClient(reply, mode="mock"), today=date(2026, 12, 1), **kwargs
    )


def test_identifiers_survive_tokenization():
    assert {"err-4013", "err", "4013"} <= set(tokenize("What does ERR-4013 mean?"))


def test_rrf_rewards_agreement_over_one_high_rank():
    assert reciprocal_rank_fusion([["a", "b", "c"], ["d", "b", "e"]])[0] == "b"
    assert reciprocal_rank_fusion([[], ["x"]]) == ["x"]


def test_chunks_follow_headings_and_long_sections_overlap():
    body = "## Short\nOne line.\n\n## Long\n" + " ".join(f"w{i}" for i in range(50))
    doc = Document("d", "Doc", body, "2026-01-01")
    chunks = chunk_document(doc, max_words=20, overlap_words=5)
    assert [c.id for c in chunks] == ["d#short", "d#long", "d#long-2", "d#long-3"]
    assert chunks[1].text.split()[-5:] == chunks[2].text.split()[:5]
    assert chunks[-1].text.endswith("w49")
    assert chunks[1].indexed_text.startswith("Doc > Long")


def test_unchanged_document_costs_no_embeddings_and_acl_change_reindexes():
    embedder = CountingEmbedder()
    index = HybridIndex(embedder)
    doc = Document("d", "Doc", "## A\nHello world", "2026-01-01")
    assert index.upsert(doc) is True
    paid = embedder.texts
    assert index.upsert(doc) is False
    assert embedder.texts == paid
    assert index.upsert(replace(doc, acl=("hr",))) is True
    assert index.search_bm25("hello", PUBLIC) == []


def test_update_and_delete_leave_no_orphan_chunks():
    index = HybridIndex(OfflineEmbedder())
    index.upsert(Document("d", "Doc", "## A\nalpha\n## B\nbravo", "2026-01-01"))
    index.upsert(Document("d", "Doc", "## A\nalpha", "2026-02-01"))
    assert len(index) == 1
    assert index.search_bm25("bravo", PUBLIC) == []
    assert index.delete("d") == 1
    assert index.search_dense("alpha", PUBLIC) == []


def test_acl_is_applied_before_ranking():
    pipeline = make_pipeline()
    question = "When is the E6 base range reviewed?"
    assert pipeline.ask(question, ["public"]).abstained
    assert "April" in pipeline.ask(question, ["public", "hr"]).text
    ids = pipeline.index.search_dense(question, PUBLIC, limit=100)
    assert ids and not any(i.startswith("salary-bands") for i in ids)


def test_superseded_policy_never_reaches_the_answer():
    answer = make_pipeline().ask("Can I get my money back on a yearly plan?")
    assert "30 days" in answer.text and "60 days" not in answer.text
    assert answer.citations[0].chunk_id == "refund-policy-2026#annual-plans"


def test_unanswerable_question_never_calls_the_model():
    def explode(_):
        raise AssertionError("paid for a completion that could not be grounded")

    answer = make_pipeline(explode).ask("How do I bake sourdough bread?")
    assert answer.abstained and answer.text == ABSTAIN


@pytest.mark.parametrize(
    "reply",
    [
        "ERR-4013 means the key is valid but lacks the required scope.",  # no citation
        "ERR-4013 means the key is valid but lacks the required scope [9].",  # invented source
        "Your account was closed by the fraud team last week [1].",  # unsupported claim
        "ERR-4013 means the key is valid but lacks the required scope 7788 [1].",  # invented figure
    ],
)
def test_unsupported_answers_are_withheld(reply):
    answer = make_pipeline(lambda _: reply).ask("What does ERR-4013 mean?")
    assert answer.abstained
    assert answer.dropped_sentences == [reply]


def test_citation_after_the_full_stop_is_accepted():
    source = make_pipeline().index.get("error-codes#authentication-errors")
    kept, dropped, used = verify_citations(
        "ERR-4013 means the key is valid but lacks the required scope.[1]", [source]
    )
    assert len(kept) == 1 and not dropped and used == {1}


class DownReranker(OfflineReranker):
    def rerank(self, query, chunks):
        raise httpx.ReadTimeout("slow")


class DownForQueries(OfflineEmbedder):
    down = False

    def embed(self, texts):
        if self.down:
            raise httpx.ConnectError("embedding service is down")
        return super().embed(texts)


def test_degrades_when_the_reranker_or_embedder_is_down():
    answer = make_pipeline(reranker=DownReranker()).ask("What does ERR-4013 mean?")
    assert not answer.abstained
    assert any(w.startswith("reranker_unavailable") for w in answer.warnings)

    embedder = DownForQueries()
    pipeline = make_pipeline(embedder=embedder)
    embedder.down = True
    answer = pipeline.ask("What does ERR-4013 mean?")
    assert "scope" in answer.text
    assert any(w.startswith("dense_search_unavailable") for w in answer.warnings)


def test_stale_source_is_flagged():
    answer = make_pipeline(stale_after_days=30).ask("What does ERR-4013 mean?")
    assert any(w.startswith("stale_source") for w in answer.warnings)


def test_ablation_shows_why_you_need_both_retrievers():
    pipeline = make_pipeline()
    golden = load_golden(DATA / "golden.jsonl")
    top1 = recall_ablation(pipeline, golden, k=1)
    assert top1["bm25"]["identifier"] > top1["dense"]["identifier"]
    assert top1["dense"]["paraphrase"] > top1["bm25"]["paraphrase"]
    assert top1["hybrid+rerank"]["all"] >= top1["hybrid"]["all"]
    assert recall_ablation(pipeline, golden, k=3)["hybrid"]["all"] >= 0.9
    assert abstention(pipeline, golden)["correct_abstention"] == 1.0


def test_an_api_key_alone_never_starts_a_paid_call(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "sk-test")
    monkeypatch.setenv("OLLAMA_BASE_URL", "http://localhost:1")
    for value in (None, ""):  # unset, or set to nothing in a CI file
        if value is None:
            monkeypatch.delenv("LLM_MODE", raising=False)
        else:
            monkeypatch.setenv("LLM_MODE", value)
        assert ChatClient(lambda _: "x").mode == "mock"
    monkeypatch.setenv("LLM_MODE", "auto")
    assert ChatClient(lambda _: "x").mode == "openai"
