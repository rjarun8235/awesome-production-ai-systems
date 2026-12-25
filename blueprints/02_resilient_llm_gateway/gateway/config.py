"""Typed configuration. A typo in a route should fail at startup, not at 3 AM."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class LongContextPrices(Strict):
    """Some providers bill every token at a higher price once a prompt passes a limit."""

    above_input_tokens: int = Field(gt=0)
    input_per_mtok: float = Field(ge=0)
    output_per_mtok: float = Field(ge=0)
    cached_input_per_mtok: float | None = None


class ProviderConfig(Strict):
    kind: Literal["openai", "mock"]
    model: str
    input_per_mtok: float = Field(ge=0)
    output_per_mtok: float = Field(ge=0)
    cached_input_per_mtok: float | None = None  # None means the provider gives no discount
    long_context: LongContextPrices | None = None
    base_url: str = ""
    api_key_env: str = ""  # the name of the variable, never the key itself
    timeout_s: float = Field(default=30.0, gt=0)


class TenantConfig(Strict):
    name: str
    requests_per_minute: int = Field(gt=0)
    tokens_per_minute: int = Field(gt=0)
    monthly_budget_usd: float = Field(gt=0)


class GatewayConfig(Strict):
    providers: dict[str, ProviderConfig]
    routes: dict[str, list[str]]
    tenants: dict[str, TenantConfig]  # keyed by virtual API key; move to a secret store in prod

    deadline_s: float = 60.0  # for the whole request, across every retry and fallback
    max_attempts_per_provider: int = Field(default=2, ge=1)
    backoff_base_s: float = 0.2
    backoff_cap_s: float = 5.0
    retry_budget_ratio: float = 0.1  # retries may add at most 10% to normal traffic
    breaker_window: int = 20
    breaker_min_calls: int = 5
    breaker_failure_rate: float = 0.5
    breaker_open_s: float = 30.0
    cache_ttl_s: float = 3600.0
    cache_max_entries: int = 10_000
    semantic_threshold: float = 0.92

    @model_validator(mode="after")
    def _routes_exist(self) -> GatewayConfig:
        for tier in ("fast", "smart"):
            if not self.routes.get(tier):
                raise ValueError(f"route '{tier}' is required and cannot be empty")
        for tier, chain in self.routes.items():
            unknown = set(chain) - set(self.providers)
            if unknown:
                raise ValueError(f"route '{tier}' references unknown providers: {sorted(unknown)}")
        return self


def load_config(path: Path) -> GatewayConfig:
    return GatewayConfig(**json.loads(path.read_text(encoding="utf-8")))
