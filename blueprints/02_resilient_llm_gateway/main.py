"""Resilient LLM gateway.

python main.py                   # offline drill: cache, brownout, outage, recovery, budget
python main.py bench             # overhead the gateway itself adds, in process
python main.py serve             # http://localhost:8080 with mock providers
GATEWAY_CONFIG=config/openai-with-ollama-fallback.json python main.py serve
"""

from __future__ import annotations

import argparse
import asyncio
import time
from pathlib import Path

import httpx
from gateway.config import load_config
from gateway.core import Gateway, GatewayError
from gateway.providers import ProviderError, build_providers
from gateway.resilience import TokenBucket
from gateway.schemas import ChatRequest

HERE = Path(__file__).parent


def ask(text: str, model: str = "smart") -> ChatRequest:
    return ChatRequest(model=model, messages=[{"role": "user", "content": text}])


async def drill() -> None:
    config = load_config(HERE / "config" / "mock.json").model_copy(
        update={"breaker_open_s": 0.3, "backoff_base_s": 0.01}
    )
    async with httpx.AsyncClient() as client:
        providers = build_providers(config.providers, client)
    gw = Gateway(config, providers)
    tenant = config.tenants["demo-key"]
    alpha = providers["alpha-smart"]

    def report(label: str, result) -> None:
        trail = f"  after: {'; '.join(result.failures)}" if result.failures else ""
        print(
            f"{label:<34}{result.provider:<13}{result.cache:<11}${result.cost_usd * 1000:.3f}/1K{trail}"
        )

    print(f"{'step':<34}{'served by':<13}{'cache':<11}cost")
    report("1. First request", await gw.complete(tenant, ask("What is our refund window?")))
    report("2. Same request again", await gw.complete(tenant, ask("What is our refund window?")))

    question = "How do I enable SSO for 50 users?"
    await gw.complete(tenant, ask(question), semantic=True)
    similar = await gw.complete(
        tenant, ask("How do I enable SSO for 50 users, please?"), semantic=True
    )
    report("3. Reworded (semantic cache)", similar)
    changed = await gw.complete(tenant, ask("How do I enable SSO for 500 users?"), semantic=True)
    report("4. Different number: no reuse", changed)

    before = alpha.calls
    burst = await asyncio.gather(*(gw.complete(tenant, ask("Burst")) for _ in range(50)))
    shared = sum(r.cache == "coalesced" for r in burst)
    print(
        f"5. 50 identical at once           {alpha.calls - before} provider call, {shared} shared"
    )

    alpha.script = [ProviderError("alpha-smart: HTTP 503", status=503, retryable=True)]
    report("6. One blip: retried", await gw.complete(tenant, ask("Blip")))

    alpha.down = True
    for i in range(12):
        result = await gw.complete(tenant, ask(f"Outage question {i}"))
        if i in (0, 11):
            report(f"7. Primary down, request {i + 1}", result)
    print(f"   breaker is now {gw.breakers['alpha-smart'].state}, so the primary is not called")

    alpha.down = False
    await asyncio.sleep(0.35)
    report("8. Primary recovered (probe)", await gw.complete(tenant, ask("Back yet?")))

    poor = tenant.model_copy(update={"monthly_budget_usd": gw.ledger.spent("demo")})
    try:
        await gw.complete(poor, ask("One more"))
    except GatewayError as exc:
        print(f"9. Budget exhausted               HTTP {exc.status} {exc.code}")


async def bench(requests: int = 5000) -> None:
    config = load_config(HERE / "config" / "mock.json")
    async with httpx.AsyncClient() as client:
        gw = Gateway(config, build_providers(config.providers, client))
    tenant = config.tenants["demo-key"].model_copy(
        update={"tokens_per_minute": 10**12, "monthly_budget_usd": 10**6}
    )
    gw._rpm["demo"] = gw._tpm["demo"] = TokenBucket(10**12)

    async def timed(label: str, prompts: list[ChatRequest]) -> None:
        samples = []
        for prompt in prompts:
            started = time.perf_counter()
            await gw.complete(tenant, prompt)
            samples.append((time.perf_counter() - started) * 1000)
        samples.sort()
        p50, p95 = (samples[int(len(samples) * q)] for q in (0.50, 0.95))
        print(f"{label:<28}{p50:>10.3f}{p95:>10.3f}")

    print(f"{'path':<28}{'p50 ms':>10}{'p95 ms':>10}   ({requests:,} requests, zero-latency mock)")
    unique = [ask(f"Question {i} about billing") for i in range(requests)]
    await timed("cache miss, full lifecycle", unique)
    await timed("exact cache hit", unique)


def main() -> None:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawTextHelpFormatter
    )
    parser.add_argument("command", nargs="?", choices=["drill", "bench", "serve"], default="drill")
    parser.add_argument("--port", type=int, default=8080)
    args = parser.parse_args()
    if args.command == "serve":
        import uvicorn
        from gateway.app import create_app

        uvicorn.run(create_app(), host="127.0.0.1", port=args.port)
    else:
        asyncio.run(bench() if args.command == "bench" else drill())


if __name__ == "__main__":
    main()
