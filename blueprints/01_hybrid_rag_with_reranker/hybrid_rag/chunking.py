"""Heading-aware chunking with a contextual header on every chunk."""

from __future__ import annotations

import hashlib
import json
import re
from dataclasses import dataclass, field
from pathlib import Path


@dataclass(frozen=True)
class Document:
    id: str
    title: str
    body: str
    updated_at: str  # ISO date of the source, not of the ingestion run
    acl: tuple[str, ...] = ("public",)
    superseded_by: str | None = None

    @property
    def content_hash(self) -> str:
        """Covers metadata too: an ACL change must re-index even when the text is identical."""
        payload = json.dumps([self.title, self.body, self.updated_at, self.acl, self.superseded_by])
        return hashlib.sha256(payload.encode()).hexdigest()


@dataclass(frozen=True)
class Chunk:
    id: str
    doc_id: str
    title: str
    heading: str
    text: str
    updated_at: str
    acl: frozenset[str] = field(default_factory=frozenset)
    superseded: bool = False

    @property
    def indexed_text(self) -> str:
        """What gets embedded and keyword-indexed.

        A chunk that says "After 14 days the charge is final" is unfindable on its own. The
        title and heading carry the subject.
        """
        return f"{self.title} > {self.heading}\n{self.text}"


def _slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")


def chunk_document(doc: Document, *, max_words: int = 180, overlap_words: int = 30) -> list[Chunk]:
    if overlap_words >= max_words:
        raise ValueError("overlap_words must be smaller than max_words")
    sections: list[tuple[str, str]] = []
    heading, lines = "Overview", []
    for line in doc.body.splitlines():
        if line.startswith("## "):
            if "".join(lines).strip():
                sections.append((heading, " ".join(lines).strip()))
            heading, lines = line[3:].strip(), []
        else:
            lines.append(line)
    if "".join(lines).strip():
        sections.append((heading, " ".join(lines).strip()))

    chunks: list[Chunk] = []
    for heading, text in sections:
        words = text.split()
        step = max_words - overlap_words
        starts = range(0, max(1, len(words) - overlap_words), step)
        for part, start in enumerate(starts):
            suffix = "" if part == 0 else f"-{part + 1}"
            chunks.append(
                Chunk(
                    id=f"{doc.id}#{_slug(heading)}{suffix}",
                    doc_id=doc.id,
                    title=doc.title,
                    heading=heading,
                    text=" ".join(words[start : start + max_words]),
                    updated_at=doc.updated_at,
                    acl=frozenset(doc.acl),
                    superseded=doc.superseded_by is not None,
                )
            )
    return chunks


def load_corpus(path: Path) -> list[Document]:
    docs = []
    for line in path.read_text(encoding="utf-8").splitlines():
        if line.strip():
            row = json.loads(line)
            docs.append(Document(**{**row, "acl": tuple(row["acl"])}))
    return docs
