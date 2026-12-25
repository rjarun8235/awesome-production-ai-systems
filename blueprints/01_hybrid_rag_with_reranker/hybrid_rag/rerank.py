"""Rerankers. Scores are used twice: to order chunks, and to decide whether to answer at all."""

from __future__ import annotations

import os
from typing import Protocol

import httpx

from .chunking import Chunk
from .embed import _CONCEPT_OF
from .text import tokenize


class Reranker(Protocol):
    name: str
    min_score: float  # below this the pipeline abstains. Calibrate per model on your golden set.

    def rerank(self, query: str, chunks: list[Chunk]) -> list[tuple[Chunk, float]]: ...


class OfflineReranker:
    """Share of the query's terms that the chunk covers, with identifiers weighted heavily.

    Like a cross-encoder it scores query and chunk together. Unlike one it has learned nothing.
    """

    name = "offline-coverage-v1"
    min_score = 0.34

    @staticmethod
    def _weight(term: str) -> float:
        return 4.0 if any(c.isdigit() for c in term) and any(c.isalpha() for c in term) else 1.0

    def rerank(self, query: str, chunks: list[Chunk]) -> list[tuple[Chunk, float]]:
        terms = set(tokenize(query))
        total = sum(self._weight(t) for t in terms) or 1.0
        scored = []
        for chunk in chunks:
            have = set(tokenize(chunk.indexed_text))
            concepts = {_CONCEPT_OF[t] for t in have if t in _CONCEPT_OF}
            covered = 0.0
            for term in terms:
                if term in have:
                    covered += self._weight(term)
                elif _CONCEPT_OF.get(term) in concepts:
                    covered += 0.8
            in_heading = len(terms & set(tokenize(chunk.heading))) / len(terms) if terms else 0.0
            scored.append((chunk, min(1.0, covered / total + 0.1 * in_heading)))
        return sorted(scored, key=lambda pair: (-pair[1], pair[0].id))


class HttpReranker:
    """Hosted or self-hosted reranker that speaks the common ``/rerank`` request shape."""

    def __init__(
        self,
        url: str,
        model: str,
        api_key: str = "",
        *,
        min_score: float = 0.3,
        timeout_s: float = 1.5,
    ):
        self.name = model
        self.min_score = min_score
        self._url = url
        self._headers = {"Authorization": f"Bearer {api_key}"} if api_key else {}
        self._timeout = timeout_s  # short on purpose: a slow reranker is worse than none

    def rerank(self, query: str, chunks: list[Chunk]) -> list[tuple[Chunk, float]]:
        response = httpx.post(
            self._url,
            headers=self._headers,
            json={
                "model": self.name,
                "query": query,
                "documents": [c.indexed_text for c in chunks],
                "top_n": len(chunks),
            },
            timeout=self._timeout,
        )
        response.raise_for_status()
        rows = response.json()["results"]
        return [(chunks[r["index"]], float(r["relevance_score"])) for r in rows]


def default_reranker() -> Reranker:
    """Use RERANK_URL and RERANK_MODEL when set, otherwise stay offline."""
    url = os.getenv("RERANK_URL")
    if not url:
        return OfflineReranker()
    return HttpReranker(
        url,
        os.getenv("RERANK_MODEL", "rerank-v4.0-fast"),
        os.getenv("RERANK_API_KEY", ""),
        min_score=float(os.getenv("RERANK_MIN_SCORE", "0.3")),
    )
