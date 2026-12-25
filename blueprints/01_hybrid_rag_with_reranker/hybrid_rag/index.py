"""In-memory hybrid index: BM25 and dense vectors over the same chunks, fused by rank.

Replace this class with your search engine in production. Keep the contract: filters run
*before* ranking, deletes are visible immediately, and re-ingesting unchanged content is free.
"""

from __future__ import annotations

import math
from collections import Counter
from collections.abc import Sequence

import numpy as np

from .chunking import Chunk, Document, chunk_document
from .embed import Embedder
from .text import tokenize


def reciprocal_rank_fusion(rankings: Sequence[Sequence[str]], *, k: int = 60) -> list[str]:
    """Merge ranked lists using ranks only, so BM25 and cosine scores never need rescaling."""
    scores: dict[str, float] = {}
    for ranking in rankings:
        for rank, item in enumerate(ranking, start=1):
            scores[item] = scores.get(item, 0.0) + 1.0 / (k + rank)
    return sorted(scores, key=lambda item: (-scores[item], item))


class HybridIndex:
    K1 = 1.2
    B = 0.75

    def __init__(self, embedder: Embedder):
        self._embedder = embedder
        self._chunks: dict[str, Chunk] = {}
        self._vectors: dict[str, np.ndarray] = {}
        self._terms: dict[str, Counter[str]] = {}
        self._doc_hash: dict[str, str] = {}
        self._doc_chunks: dict[str, list[str]] = {}

    def __len__(self) -> int:
        return len(self._chunks)

    def upsert(self, doc: Document) -> bool:
        """Index a document. Returns False when nothing changed and no embedding was paid for."""
        if self._doc_hash.get(doc.id) == doc.content_hash:
            return False
        chunks = chunk_document(doc)
        vectors = self._embedder.embed([c.indexed_text for c in chunks])  # may raise: do it first
        self.delete(doc.id)  # drops chunks that no longer exist in the new version
        for chunk, vector in zip(chunks, vectors, strict=True):
            self._chunks[chunk.id] = chunk
            self._vectors[chunk.id] = vector
            self._terms[chunk.id] = Counter(tokenize(chunk.indexed_text))
        self._doc_chunks[doc.id] = [c.id for c in chunks]
        self._doc_hash[doc.id] = doc.content_hash
        return True

    def delete(self, doc_id: str) -> int:
        """Remove a document and every chunk derived from it."""
        ids = self._doc_chunks.pop(doc_id, [])
        for chunk_id in ids:
            del self._chunks[chunk_id], self._vectors[chunk_id], self._terms[chunk_id]
        self._doc_hash.pop(doc_id, None)
        return len(ids)

    def get(self, chunk_id: str) -> Chunk:
        return self._chunks[chunk_id]

    def _visible(self, groups: frozenset[str]) -> list[str]:
        """Access control and staleness are pre-filters.

        Filtering after top-k leaks through counts and scores, and silently returns fewer than k
        results to users with narrow access.
        """
        return [cid for cid, c in self._chunks.items() if c.acl & groups and not c.superseded]

    def search_bm25(self, query: str, groups: frozenset[str], limit: int = 20) -> list[str]:
        visible = self._visible(groups)
        if not visible:
            return []
        n = len(visible)
        average_length = sum(self._terms[c].total() for c in visible) / n
        scores: dict[str, float] = {}
        for term in set(tokenize(query)):
            containing = [c for c in visible if term in self._terms[c]]
            idf = math.log(1 + (n - len(containing) + 0.5) / (len(containing) + 0.5))
            for cid in containing:
                tf = self._terms[cid][term]
                norm = 1 - self.B + self.B * self._terms[cid].total() / average_length
                scores[cid] = scores.get(cid, 0.0) + idf * tf * (self.K1 + 1) / (
                    tf + self.K1 * norm
                )
        return sorted(scores, key=lambda c: (-scores[c], c))[:limit]

    def search_dense(self, query: str, groups: frozenset[str], limit: int = 20) -> list[str]:
        visible = self._visible(groups)
        if not visible:
            return []
        similarity = (
            np.stack([self._vectors[c] for c in visible]) @ self._embedder.embed([query])[0]
        )
        order = np.argsort(-similarity, kind="stable")[:limit]
        return [visible[i] for i in order]
