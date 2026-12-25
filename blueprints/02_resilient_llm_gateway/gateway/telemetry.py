"""Prometheus-style metrics and per-tenant spend. In-process; back both with shared storage."""

from __future__ import annotations

import time
from collections import defaultdict

from .config import ProviderConfig, TenantConfig
from .schemas import Usage

LATENCY_BUCKETS_S = (0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60)


def _labels(labels: dict[str, str]) -> str:
    inner = ",".join(f'{k}="{v}"' for k, v in sorted(labels.items()))
    return f"{{{inner}}}" if inner else ""


class Metrics:
    """Keep label values bounded. A user id or prompt hash as a label will take down Prometheus."""

    def __init__(self):
        self._counters: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))

    def inc(self, name: str, amount: float = 1.0, **labels: str) -> None:
        self._counters[name][_labels(labels)] += amount

    def value(self, name: str, **labels: str) -> float:
        return self._counters[name][_labels(labels)]

    def observe_latency(self, seconds: float, **labels: str) -> None:
        for bound in LATENCY_BUCKETS_S:
            if seconds <= bound:
                self.inc("gateway_latency_seconds_bucket", le=str(bound), **labels)
        self.inc("gateway_latency_seconds_bucket", le="+Inf", **labels)
        self.inc("gateway_latency_seconds_sum", seconds, **labels)
        self.inc("gateway_latency_seconds_count", **labels)

    def render(self, gauges: dict[str, dict[str, float]]) -> str:
        lines = []
        for name, series in sorted(self._counters.items()):
            if name.startswith("gateway_latency_seconds"):
                if name.endswith("_bucket"):
                    lines.append("# TYPE gateway_latency_seconds histogram")
            else:
                lines.append(f"# TYPE {name} counter")
            lines.extend(f"{name}{labels} {value:g}" for labels, value in series.items())
        for name, series in gauges.items():
            lines.append(f"# TYPE {name} gauge")
            lines.extend(f"{name}{labels} {value:g}" for labels, value in series.items())
        return "\n".join(lines) + "\n"


def cost_usd(config: ProviderConfig, usage: Usage) -> float:
    long = config.long_context
    price = long if long and usage.prompt_tokens > long.above_input_tokens else config
    cached_price = (
        price.input_per_mtok if price.cached_input_per_mtok is None else price.cached_input_per_mtok
    )
    fresh = usage.prompt_tokens - usage.cached_tokens
    total = (
        fresh * price.input_per_mtok
        + usage.cached_tokens * cached_price
        + usage.completion_tokens * price.output_per_mtok
    )
    return total / 1_000_000


class Ledger:
    """Reserve the worst case before the call and settle the real cost after it.

    Checking "spent < budget" without a reservation lets 500 concurrent requests all pass.
    """

    def __init__(self):
        self._spent: dict[tuple[str, str], float] = defaultdict(float)
        self._reserved: dict[str, float] = defaultdict(float)

    @staticmethod
    def _month() -> str:
        return time.strftime("%Y-%m", time.gmtime())

    def spent(self, tenant: str) -> float:
        return self._spent[(tenant, self._month())]

    def reserved(self, tenant: str) -> float:
        return self._reserved[tenant]

    def try_reserve(self, tenant: TenantConfig, amount: float) -> bool:
        committed = self.spent(tenant.name) + self._reserved[tenant.name]
        if committed + amount > tenant.monthly_budget_usd:
            return False
        self._reserved[tenant.name] += amount
        return True

    def settle(self, tenant: str, reserved: float, actual: float) -> None:
        self._reserved[tenant] = max(0.0, self._reserved[tenant] - reserved)
        self._spent[(tenant, self._month())] += actual
