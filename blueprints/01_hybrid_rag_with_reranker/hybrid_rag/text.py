"""Tokenization shared by BM25, the offline embedder and the citation check."""

from __future__ import annotations

import re

_TOKEN = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")
_STOPWORDS = frozenset(
    "a an and are as at be by can do does for from get has have how i if in is it its me my of on "
    "or our so that the their then there this to up was we what when where which who will with "
    "you your".split()
)


def stem(word: str) -> str:
    """Deliberately light: strip common English suffixes, never touch identifiers."""
    if any(c.isdigit() for c in word) or len(word) < 5:
        return word
    for suffix in ("ing", "ed", "es", "s"):
        if word.endswith(suffix) and len(word) - len(suffix) >= 3:
            return word[: -len(suffix)]
    return word


def tokenize(text: str) -> list[str]:
    """Keep identifiers such as ``err-4013`` whole, and also index their parts.

    Splitting identifiers is the most common reason keyword search misses an error code.
    """
    tokens: list[str] = []
    for raw in _TOKEN.findall(text.lower()):
        parts = [raw, *raw.split("-")] if "-" in raw else [raw]
        tokens.extend(stem(p) for p in parts if p not in _STOPWORDS)
    return tokens


def split_sentences(text: str) -> list[str]:
    return [s.strip() for s in re.split(r"(?<=[.!?])\s+|\n+", text) if s.strip()]
