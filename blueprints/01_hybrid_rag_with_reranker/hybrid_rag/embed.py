"""Embedders. The API one is what you ship. The offline one keeps tests free and repeatable."""

from __future__ import annotations

import hashlib
import os
from typing import Protocol

import httpx
import numpy as np

from .text import tokenize


class Embedder(Protocol):
    name: str

    def embed(self, texts: list[str]) -> np.ndarray:
        """Return an L2-normalized array of shape (len(texts), dimensions)."""
        ...


# Stand-in for learned semantics. A real embedding model knows these relations and millions more.
_CONCEPTS = {
    "refund": "money back reimburs refund",
    "annual": "yearly year annual",
    "monthly": "month monthly",
    "subscription": "subscription plan",
    "store": "keep kept retention retain stor",
    "prompts": "conversation chat prompt completion",
    "login": "log login sso sign",
    "identity": "okta entra saml identity",
    "limit": "throttl limit quota ceiling",
    "cheap": "cheaper cheap half price cost",
    "bulk": "large offline job bulk backfill batch nightly",
    "notice": "warn notice",
    "retire": "switch old retir deprecation",
    "model": "llm model",
    "invoice": "receipt invoice",
}
_CONCEPT_OF = {word: concept for concept, words in _CONCEPTS.items() for word in words.split()}


class OfflineEmbedder:
    """Feature hashing over words, character trigrams and a tiny hand-written concept list.

    Good enough to exercise fusion, filters and fallbacks. Not a measure of retrieval quality.
    """

    name = "offline-hash-v1"

    def __init__(self, dimensions: int = 1024):
        self._dim = dimensions

    def _features(self, text: str) -> list[tuple[str, float]]:
        features: list[tuple[str, float]] = []
        for token in tokenize(text):
            features.append((f"w:{token}", 1.0))
            if token in _CONCEPT_OF:
                features.append((f"c:{_CONCEPT_OF[token]}", 2.0))
            padded = f"^{token}$"
            features.extend((f"g:{padded[i : i + 3]}", 0.2) for i in range(len(padded) - 2))
        return features

    def embed(self, texts: list[str]) -> np.ndarray:
        out = np.zeros((len(texts), self._dim), dtype=np.float32)
        for row, text in enumerate(texts):
            for feature, weight in self._features(text):
                digest = hashlib.blake2b(feature.encode(), digest_size=8).digest()
                value = int.from_bytes(digest, "big")
                out[row, value % self._dim] += weight if value >> 63 else -weight
        norms = np.linalg.norm(out, axis=1, keepdims=True)
        return out / np.maximum(norms, 1e-9)


class ApiEmbedder:
    """Any OpenAI-compatible ``/embeddings`` endpoint, including Ollama and vLLM."""

    def __init__(self, base_url: str, model: str, api_key: str = "", timeout_s: float = 30.0):
        self.name = model
        self._url = f"{base_url.rstrip('/')}/embeddings"
        self._headers = {"Authorization": f"Bearer {api_key}"} if api_key else {}
        self._timeout = timeout_s

    def embed(self, texts: list[str]) -> np.ndarray:
        response = httpx.post(
            self._url,
            headers=self._headers,
            json={"model": self.name, "input": texts},
            timeout=self._timeout,
        )
        response.raise_for_status()
        rows = sorted(response.json()["data"], key=lambda r: r["index"])
        vectors = np.asarray([r["embedding"] for r in rows], dtype=np.float32)
        return vectors / np.maximum(np.linalg.norm(vectors, axis=1, keepdims=True), 1e-9)


def default_embedder() -> Embedder:
    """Use EMBED_BASE_URL and EMBED_MODEL when set, otherwise stay offline."""
    base_url = os.getenv("EMBED_BASE_URL")
    if not base_url:
        return OfflineEmbedder()
    model = os.getenv("EMBED_MODEL", "text-embedding-3-small")
    key = os.getenv("EMBED_API_KEY") or os.getenv("OPENAI_API_KEY", "")
    return ApiEmbedder(base_url, model, key)
