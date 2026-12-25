"""Exact cache plus an opt-in semantic cache with guards against confident wrong answers."""

from __future__ import annotations

import hashlib
import json
import math
import re
import time
from collections import Counter, OrderedDict
from dataclasses import dataclass

from .resilience import Clock
from .schemas import ChatRequest, Completion


def exact_key(tenant: str, tier: str, request: ChatRequest) -> str:
    """Everything that can change the answer, and the tenant, goes into the key."""
    payload = [
        tenant,
        tier,
        request.temperature,
        request.max_tokens,
        [(m.role, m.content) for m in request.messages],
    ]
    return hashlib.sha256(json.dumps(payload).encode()).hexdigest()


class ExactCache:
    def __init__(self, ttl_s: float, max_entries: int, clock: Clock = time.monotonic):
        self._ttl = ttl_s
        self._max = max_entries
        self._clock = clock
        self._items: OrderedDict[str, tuple[float, Completion]] = OrderedDict()

    def get(self, key: str) -> Completion | None:
        item = self._items.get(key)
        if item is None:
            return None
        if item[0] <= self._clock():
            del self._items[key]
            return None
        self._items.move_to_end(key)
        return item[1]

    def put(self, key: str, completion: Completion) -> None:
        self._items[key] = (self._clock() + self._ttl, completion)
        self._items.move_to_end(key)
        while len(self._items) > self._max:
            self._items.popitem(last=False)


_WORD = re.compile(r"[a-z0-9]+(?:\.[0-9]+)?")
_FILLER = frozenset("a an the is are do does can could please i you me my to of for in on".split())
_NEGATION = frozenset(
    "no not never without except cannot dont doesnt cant wont isnt arent disable".split()
)


def _words(text: str) -> list[str]:
    return _WORD.findall(text.lower().replace("'", "").replace("’", ""))


def embed(text: str) -> dict[str, float]:
    """Offline stand-in: a normalized bag of words. Swap in a real embedding model.

    The guards below matter more with a real model, not less: embeddings place "enable SSO" and
    "disable SSO" very close together.
    """
    counts = Counter(w for w in _words(text) if w not in _FILLER)
    norm = math.sqrt(sum(c * c for c in counts.values())) or 1.0
    return {word: c / norm for word, c in counts.items()}


def cosine(a: dict[str, float], b: dict[str, float]) -> float:
    return sum(weight * b.get(word, 0.0) for word, weight in a.items())


def guard_signature(text: str) -> tuple[tuple[str, ...], bool]:
    """Two prompts may share an answer only if their numbers and negation match exactly."""
    words = _words(text)
    numbers = tuple(sorted(w for w in words if any(c.isdigit() for c in w)))
    return numbers, bool(_NEGATION & set(words))


@dataclass
class _Entry:
    expires_at: float
    vector: dict[str, float]
    signature: tuple[tuple[str, ...], bool]
    completion: Completion


class SemanticCache:
    """Matches on meaning, but only within one namespace: tenant, tier and system prompt."""

    def __init__(
        self,
        threshold: float,
        ttl_s: float,
        max_per_namespace: int = 1000,
        clock: Clock = time.monotonic,
    ):
        self._threshold = threshold
        self._ttl = ttl_s
        self._max = max_per_namespace
        self._clock = clock
        self._spaces: dict[str, list[_Entry]] = {}

    @staticmethod
    def eligible(request: ChatRequest) -> bool:
        """Single-turn, deterministic requests only. "Yes, do that" means nothing on its own."""
        users = [m for m in request.messages if m.role == "user"]
        turns = [m for m in request.messages if m.role in ("user", "assistant")]
        return request.temperature == 0 and len(users) == 1 and len(turns) == 1

    @staticmethod
    def namespace(tenant: str, tier: str, request: ChatRequest) -> str:
        system = [m.content for m in request.messages if m.role in ("system", "developer")]
        payload = json.dumps([tenant, tier, request.max_tokens, system])
        return hashlib.sha256(payload.encode()).hexdigest()

    def get(self, namespace: str, prompt: str) -> tuple[Completion, float] | None:
        now = self._clock()
        live = [e for e in self._spaces.get(namespace, []) if e.expires_at > now]
        self._spaces[namespace] = live
        signature, vector = guard_signature(prompt), embed(prompt)
        scored = [(cosine(vector, e.vector), e) for e in live if e.signature == signature]
        if not scored:
            return None
        score, entry = max(scored, key=lambda pair: pair[0])
        return (entry.completion, score) if score >= self._threshold else None

    def put(self, namespace: str, prompt: str, completion: Completion) -> None:
        entries = self._spaces.setdefault(namespace, [])
        expires = self._clock() + self._ttl
        entries.append(_Entry(expires, embed(prompt), guard_signature(prompt), completion))
        del entries[: -self._max]
