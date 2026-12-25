"""Monte Carlo latency model and a small queueing simulation.

Stage latencies are lognormal, fitted from the p50 and p95 you read off a trace. The random
generator is mulberry32 because it is ten lines in both Python and JavaScript, which lets the
site reproduce these results bit for bit.
"""

from __future__ import annotations

import heapq
import math
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from .cost import Workload, load_pricing, load_workloads

Z95 = 1.6448536269514722  # 95th percentile of the standard normal
SEMANTIC_HIT_P50_MS = 25.0
SEMANTIC_HIT_P95_MS = 60.0


def mulberry32(seed: int) -> Callable[[], float]:
    """Deterministic uniform generator on [0, 1)."""
    state = seed & 0xFFFFFFFF

    def imul(a: int, b: int) -> int:
        return (a * b) & 0xFFFFFFFF

    def next_float() -> float:
        nonlocal state
        state = (state + 0x6D2B79F5) & 0xFFFFFFFF
        t = state
        t = imul(t ^ (t >> 15), t | 1)
        t ^= (t + imul(t ^ (t >> 7), t | 61)) & 0xFFFFFFFF
        return ((t ^ (t >> 14)) & 0xFFFFFFFF) / 4294967296

    return next_float


def lognormal(rand: Callable[[], float], p50: float, p95: float) -> float:
    """Sample a lognormal with the given median and 95th percentile."""
    if p50 <= 0:
        return 0.0
    u1, u2 = 1.0 - rand(), rand()  # 1 - u keeps log() away from zero
    z = math.sqrt(-2.0 * math.log(u1)) * math.cos(2.0 * math.pi * u2)
    sigma = math.log(p95 / p50) / Z95 if p95 > p50 else 0.0
    return p50 * math.exp(sigma * z)


def percentile(sorted_values: list[float], q: float) -> float:
    """Nearest-rank percentile. Simple, and never reports a value that was not observed."""
    if not sorted_values:
        raise ValueError("no samples")
    rank = max(1, math.ceil(q * len(sorted_values)))
    return sorted_values[rank - 1]


@dataclass(frozen=True)
class LatencyResult:
    p50_ms: float
    p95_ms: float
    p99_ms: float
    first_token_p50_ms: float
    first_token_p95_ms: float


def _sample_request(
    workload: Workload, tier_of: dict[str, str], tiers: dict[str, Any], rand: Callable[[], float]
) -> tuple[float, float]:
    """Return (first visible token, complete answer) in milliseconds for one request."""
    if rand() < workload.semantic_cache_hit_rate:
        hit = lognormal(rand, SEMANTIC_HIT_P50_MS, SEMANTIC_HIT_P95_MS)
        return hit, hit

    elapsed = lognormal(rand, workload.pre_p50_ms, workload.pre_p95_ms)
    models = [workload.model]
    if workload.cascade_model:
        models = [workload.cascade_model]
        if rand() < workload.escalation_rate:
            models.append(workload.model)

    # Slow agent runs are slow mostly because they take more steps, not because steps are slow.
    steps = workload.steps
    if workload.steps_p95 > workload.steps:
        steps = max(1, math.floor(lognormal(rand, workload.steps, workload.steps_p95) + 0.5))

    first_token = 0.0
    for model in models:
        tier = tiers[tier_of[model]]
        for step in range(steps):
            if step > 0:
                elapsed += lognormal(rand, workload.tool_p50_ms, workload.tool_p95_ms)
            attempts = 2 if rand() < workload.retry_rate else 1
            for _ in range(attempts):
                ttft = lognormal(rand, tier["ttft_p50_ms"], tier["ttft_p95_ms"])
                first_token = elapsed + ttft  # users only see the final step's tokens
                elapsed = first_token + workload.output_tokens / tier["tokens_per_second"] * 1000
    return first_token, elapsed


def simulate_latency(workload: Workload, *, samples: int = 4000, seed: int = 7) -> LatencyResult:
    tier_of = {name: m["tier"] for name, m in load_pricing()["models"].items()}
    tiers = load_workloads()["latency_by_tier"]
    rand = mulberry32(seed)
    pairs = [_sample_request(workload, tier_of, tiers, rand) for _ in range(samples)]
    first = sorted(p[0] for p in pairs)
    total = sorted(p[1] for p in pairs)
    return LatencyResult(
        p50_ms=percentile(total, 0.50),
        p95_ms=percentile(total, 0.95),
        p99_ms=percentile(total, 0.99),
        first_token_p50_ms=percentile(first, 0.50),
        first_token_p95_ms=percentile(first, 0.95),
    )


@dataclass(frozen=True)
class QueueResult:
    utilization: float
    wait_p50_ms: float
    wait_p95_ms: float
    total_p95_ms: float


def simulate_queue(
    *,
    requests_per_second: float,
    slots: int,
    service_p50_ms: float,
    service_p95_ms: float,
    samples: int = 20000,
    seed: int = 7,
) -> QueueResult:
    """FIFO queue in front of ``slots`` concurrent generations with Poisson arrivals.

    Run this at 50%, 80% and 95% utilization once and you will never again size a GPU pool on
    average throughput.
    """
    rand = mulberry32(seed)
    now = busy_ms = 0.0
    free_at = [0.0] * slots
    heapq.heapify(free_at)
    waits: list[float] = []
    totals: list[float] = []
    for _ in range(samples):
        now += -math.log(1.0 - rand()) / requests_per_second * 1000
        service = lognormal(rand, service_p50_ms, service_p95_ms)
        start = max(now, heapq.heappop(free_at))
        heapq.heappush(free_at, start + service)
        busy_ms += service
        waits.append(start - now)
        totals.append(start - now + service)
    waits.sort()
    totals.sort()
    return QueueResult(
        utilization=min(1.0, busy_ms / (max(free_at) * slots)),
        wait_p50_ms=percentile(waits, 0.50),
        wait_p95_ms=percentile(waits, 0.95),
        total_p95_ms=percentile(totals, 0.95),
    )
