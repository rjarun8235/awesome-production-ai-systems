"""Closed-form cost model.

The same formulas are implemented in ``site/src/lib/costModel.js``. The file
``data/parity_fixtures.json`` is generated here and checked by the site's tests, so the
web calculator and this blueprint cannot drift apart.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Any

DATA_DIR = Path(__file__).resolve().parent.parent / "data"


def load_pricing() -> dict[str, Any]:
    return json.loads((DATA_DIR / "pricing.json").read_text(encoding="utf-8"))


def load_workloads() -> dict[str, Any]:
    return json.loads((DATA_DIR / "workloads.json").read_text(encoding="utf-8"))


@dataclass(frozen=True)
class Workload:
    """The token shape of one user-visible request.

    prefix_tokens  Stable tokens at the start of every prompt: system prompt, tool schemas.
    fresh_tokens   Tokens unique to this request: question, retrieved chunks.
    growth_tokens  Tokens each agent step adds to the context: tool call plus tool result.
    steps_p95      Step count of a slow run. Used for latency only: cost is quoted for ``steps``,
                   so price the tail separately by passing a larger ``steps``.
    """

    model: str
    prefix_tokens: int
    fresh_tokens: int
    output_tokens: int
    steps: int = 1
    steps_p95: int = 1
    growth_tokens: int = 0
    prompt_cache_hit_rate: float = 0.0
    semantic_cache_hit_rate: float = 0.0
    retry_rate: float = 0.0
    rerank: bool = False
    pre_p50_ms: float = 0.0
    pre_p95_ms: float = 0.0
    tool_p50_ms: float = 0.0
    tool_p95_ms: float = 0.0
    cascade_model: str | None = None
    escalation_rate: float = 0.0

    def __post_init__(self) -> None:
        if self.steps < 1:
            raise ValueError("steps must be at least 1")
        for name in (
            "prompt_cache_hit_rate",
            "semantic_cache_hit_rate",
            "retry_rate",
            "escalation_rate",
        ):
            if not 0.0 <= getattr(self, name) <= 1.0:
                raise ValueError(f"{name} must be between 0 and 1")

    @classmethod
    def from_preset(cls, preset: dict[str, Any], **overrides: Any) -> Workload:
        fields = {k: v for k, v in preset.items() if k != "label"}
        return cls(**{**fields, **overrides})


@dataclass(frozen=True)
class CostBreakdown:
    """All values are USD per 1,000 user-visible requests."""

    input_usd: float
    output_usd: float
    rerank_usd: float
    total_usd: float
    input_tokens_per_request: float
    output_tokens_per_request: float


def call_price(price: dict[str, Any], input_tokens: int) -> dict[str, Any]:
    """The price row for one call. A long prompt moves the whole call to the higher prices."""
    long = price.get("long_context")
    if long and input_tokens > long["above_input_tokens"]:
        return {**price, **long}
    return price


def _model_cost(workload: Workload, price: dict[str, Any]) -> tuple[float, float]:
    """Return (input, output) USD per single request on one model, before retries."""
    hit = workload.prompt_cache_hit_rate

    input_micro_usd = 0.0  # tokens x (USD per 1M tokens) = millionths of a dollar
    output_micro_usd = 0.0
    for step in range(workload.steps):
        if step == 0:
            reusable, new = workload.prefix_tokens, workload.fresh_tokens
        else:
            reusable = (
                workload.prefix_tokens + workload.fresh_tokens + workload.growth_tokens * (step - 1)
            )
            new = workload.growth_tokens
        # Priced per call: an agent can start at the normal price and cross the limit at step 30.
        row = call_price(price, reusable + new)
        base, read = row["input"], row["cached_input"]
        write = base * row["cache_write_multiplier"]
        output_micro_usd += workload.output_tokens * row["output"]
        if hit == 0:  # prompt caching switched off
            input_micro_usd += (reusable + new) * base
            continue
        # A miss pays the write premium, which is why a cache that rarely hits costs extra.
        input_micro_usd += reusable * (hit * read + (1 - hit) * write)
        # New tokens are only worth writing if a later step will read them back.
        input_micro_usd += new * (write if workload.steps > 1 else base)

    return input_micro_usd / 1e6, output_micro_usd / 1e6


def total_input_tokens(workload: Workload) -> int:
    n = workload.steps
    return n * (workload.prefix_tokens + workload.fresh_tokens) + (
        workload.growth_tokens * n * (n - 1) // 2
    )


def cost_per_1k(workload: Workload, pricing: dict[str, Any] | None = None) -> CostBreakdown:
    pricing = pricing or load_pricing()
    models = pricing["models"]

    if workload.cascade_model:
        # Cascade: everything goes to the cheap model first, a share is redone on the big one.
        cheap_in, cheap_out = _model_cost(workload, models[workload.cascade_model])
        big_in, big_out = _model_cost(workload, models[workload.model])
        input_usd = cheap_in + workload.escalation_rate * big_in
        output_usd = cheap_out + workload.escalation_rate * big_out
        call_multiplier = 1 + workload.escalation_rate
    else:
        input_usd, output_usd = _model_cost(workload, models[workload.model])
        call_multiplier = 1.0

    misses = 1 - workload.semantic_cache_hit_rate
    scale = 1000 * misses * (1 + workload.retry_rate)
    rerank_usd = (
        pricing["extras"]["rerank_per_1k_searches"]["usd"] * misses if workload.rerank else 0.0
    )
    input_usd *= scale
    output_usd *= scale
    return CostBreakdown(
        input_usd=input_usd,
        output_usd=output_usd,
        rerank_usd=rerank_usd,
        total_usd=input_usd + output_usd + rerank_usd,
        input_tokens_per_request=total_input_tokens(workload) * call_multiplier * misses,
        output_tokens_per_request=workload.steps
        * workload.output_tokens
        * call_multiplier
        * misses,
    )


def levers(workload: Workload, pricing: dict[str, Any] | None = None) -> list[tuple[str, float]]:
    """Cost per 1K requests after switching each lever on its own."""
    pricing = pricing or load_pricing()
    rows = [("As configured", workload)]
    rows.append(("Prompt caching off", replace(workload, prompt_cache_hit_rate=0.0)))
    rows.append(("Semantic cache, 30% hits", replace(workload, semantic_cache_hit_rate=0.30)))
    rows.append(
        (
            "Cascade: gpt-6-luna first, 25% escalate",
            replace(workload, cascade_model="gpt-6-luna", escalation_rate=0.25),
        )
    )
    rows.append(
        ("Output capped at half", replace(workload, output_tokens=workload.output_tokens // 2))
    )
    return [(name, cost_per_1k(w, pricing).total_usd) for name, w in rows]
