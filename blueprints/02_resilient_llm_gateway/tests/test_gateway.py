from __future__ import annotations

import asyncio
import json
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient
from gateway.app import create_app
from gateway.cache import guard_signature
from gateway.config import GatewayConfig, ProviderConfig, TenantConfig, load_config
from gateway.core import Gateway, GatewayError, StreamInterrupted, choose_tier
from gateway.providers import OpenAICompatibleProvider, ProviderError, build_providers
from gateway.resilience import CircuitBreaker, RetryBudget, TokenBucket, backoff_s
from gateway.schemas import ChatRequest, Usage
from gateway.telemetry import cost_usd
from pydantic import ValidationError

CONFIG = Path(__file__).parents[1] / "config"


class FakeClock:
    def __init__(self):
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now

    async def sleep(self, seconds: float) -> None:
        self.now += seconds


class Harness:
    def __init__(self, tenant: dict | None = None, **overrides):
        self.config = load_config(CONFIG / "mock.json").model_copy(update=overrides)
        self.clock = FakeClock()
        self.providers = build_providers(self.config.providers, client=None)
        self.gw = Gateway(self.config, self.providers, clock=self.clock, sleep=self.clock.sleep)
        self.tenant = self.config.tenants["demo-key"].model_copy(update=tenant or {})
        self.primary = self.providers["alpha-smart"]
        self.secondary = self.providers["beta-smart"]

    async def ask(self, text="hello", *, who=None, semantic=False, **fields):
        return await self.gw.complete(who or self.tenant, req(text, **fields), semantic=semantic)


def req(text="hello", **fields) -> ChatRequest:
    fields.setdefault("model", "smart")
    return ChatRequest(messages=[{"role": "user", "content": text}], **fields)


def http_error(status: int, **kw) -> ProviderError:
    return ProviderError(f"HTTP {status}", status=status, **kw)


# --- primitives ------------------------------------------------------------------------------


def test_token_bucket_reports_wait_and_refills():
    clock = FakeClock()
    bucket = TokenBucket(60, clock)
    assert bucket.try_take(60) == 0
    assert bucket.try_take(5) == pytest.approx(5.0)
    clock.now += 5
    assert bucket.try_take(5) == 0


def test_breaker_opens_on_rate_and_lets_one_probe_through():
    clock = FakeClock()
    breaker = CircuitBreaker(window=10, min_calls=4, failure_rate=0.5, open_s=30, clock=clock)
    for ok in (True, False, True, False):  # never two failures in a row, still a 50% brownout
        breaker.record(ok)
    assert breaker.state == "open" and not breaker.allow()
    clock.now += 30
    assert breaker.allow() and not breaker.allow()
    breaker.record(False)
    assert breaker.state == "open"
    clock.now += 30
    assert breaker.allow()
    breaker.record(True)
    assert breaker.state == "closed"


def test_retry_budget_limits_retries_to_a_share_of_traffic():
    budget = RetryBudget(0.1, floor=1)
    assert budget.try_spend() and not budget.try_spend()
    for _ in range(11):
        budget.on_request()
    assert budget.try_spend() and not budget.try_spend()


def test_backoff_never_undercuts_retry_after():
    assert all(backoff_s(3, base=0.2, cap=5, retry_after=2.0) >= 2.0 for _ in range(100))
    assert all(backoff_s(20, base=0.2, cap=5) <= 5 for _ in range(100))


def test_cached_tokens_are_billed_at_the_cached_price():
    config = ProviderConfig(
        kind="mock", model="m", input_per_mtok=1.0, cached_input_per_mtok=0.1, output_per_mtok=5.0
    )
    usage = Usage(prompt_tokens=1_000_000, cached_tokens=900_000, completion_tokens=100_000)
    assert cost_usd(config, usage) == pytest.approx(0.1 + 0.09 + 0.5)


def test_long_prompts_are_billed_at_the_long_context_price():
    config = load_config(CONFIG / "openai-with-ollama-fallback.json").providers["openai-smart"]
    long = Usage(prompt_tokens=300_000, cached_tokens=100_000, completion_tokens=1_000)
    assert cost_usd(config, long) == pytest.approx(0.2 * 2 + 0.1 * 0.1 + 0.0075)
    edge = Usage(prompt_tokens=272_000, completion_tokens=1_000)
    assert cost_usd(config, edge) == pytest.approx(0.272 + 0.005)


def test_bad_route_fails_at_startup():
    raw = json.loads((CONFIG / "mock.json").read_text())
    raw["routes"]["smart"] = ["typo"]
    with pytest.raises(ValidationError, match="unknown providers"):
        GatewayConfig(**raw)


def test_every_shipped_config_is_valid():
    for path in CONFIG.glob("*.json"):
        load_config(path)


# --- routing ---------------------------------------------------------------------------------


def test_transient_error_is_retried_on_the_same_provider():
    h = Harness()
    h.primary.script = [http_error(503, retryable=True)]
    result = asyncio.run(h.ask())
    assert result.provider == "alpha-smart"
    assert h.primary.calls == 2 and h.secondary.calls == 0


def test_outage_falls_back_then_the_breaker_stops_calling_the_primary():
    async def run():
        h = Harness()
        h.primary.down = True
        for i in range(20):
            assert (await h.ask(f"q{i}")).provider == "beta-smart"
        return h

    h = asyncio.run(run())
    assert h.primary.calls <= 6  # without a breaker this would be 40
    assert h.gw.breakers["alpha-smart"].state == "open"


def test_long_retry_after_skips_straight_to_the_fallback():
    h = Harness()
    h.primary.script = [http_error(429, retryable=True, retry_after=60)]
    started = h.clock.now
    assert asyncio.run(h.ask()).provider == "beta-smart"
    assert h.clock.now == started and h.primary.calls == 1


def test_callers_mistake_is_not_retried_or_sent_to_other_vendors():
    h = Harness()
    h.primary.script = [http_error(400, fallback=False)]
    with pytest.raises(GatewayError) as err:
        asyncio.run(h.ask())
    assert err.value.status == 400
    assert h.primary.calls == 1 and h.secondary.calls == 0
    assert h.gw.ledger.reserved("demo") == 0


def test_deadline_covers_the_whole_chain():
    h = Harness(deadline_s=0.05)
    h.primary.latency_s = 5
    with pytest.raises(GatewayError) as err:
        asyncio.run(h.ask())
    assert err.value.status == 504


def test_total_outage_returns_503_and_releases_the_reservation():
    h = Harness()
    for provider in h.providers.values():
        provider.down = True
    with pytest.raises(GatewayError) as err:
        asyncio.run(h.ask())
    assert err.value.status == 503 and err.value.retry_after
    assert h.gw.ledger.reserved("demo") == 0 and h.gw.ledger.spent("demo") == 0


@pytest.mark.parametrize(
    ("text", "model", "tier"),
    [
        ("What time is it in Chennai?", "auto", "fast"),
        ("Find the root cause of this deadlock", "auto", "smart"),
        ("x" * 7000, "auto", "smart"),
        ("Find the root cause", "fast", "fast"),
    ],
)
def test_tiering(text, model, tier):
    assert choose_tier(req(text, model=model)) == tier


# --- caching ---------------------------------------------------------------------------------


def test_exact_cache_is_isolated_per_tenant_and_expires():
    async def run():
        h = Harness()
        other = h.config.tenants["other-key"]
        assert (await h.ask()).cache == "miss"
        assert (await h.ask()).cache == "exact"
        assert (await h.ask(who=other)).cache == "miss"
        assert (await h.ask(temperature=0.7)).cache == "miss"
        h.clock.now += h.config.cache_ttl_s + 1
        assert (await h.ask()).cache == "miss"

    asyncio.run(run())


@pytest.mark.parametrize(
    "other",
    [
        "How do I enable SSO for 500 users",
        "How do I disable SSO for 50 users",
        "How do I not enable SSO for 50 users",
    ],
)
def test_semantic_cache_guards_reject_lookalikes(other):
    async def run():
        h = Harness(semantic_threshold=0.5)  # loose on purpose: only the guards can save us
        base = "How do I enable SSO for 50 users"
        await h.ask(base, semantic=True)
        assert (await h.ask(f"{base}, please?", semantic=True)).cache == "semantic"
        assert (await h.ask(other, semantic=True)).cache == "miss"

    asyncio.run(run())


def test_semantic_cache_is_opt_in_and_single_turn_only():
    async def run():
        h = Harness()
        await h.ask("How do I enable SSO", semantic=True)
        assert (await h.ask("How do I enable SSO please")).cache == "miss"
        turns = [("user", "hi"), ("assistant", "hello"), ("user", "How do I enable SSO")]
        chat = ChatRequest(model="smart", messages=[{"role": r, "content": c} for r, c in turns])
        assert (await h.gw.complete(h.tenant, chat, semantic=True)).cache == "miss"

    asyncio.run(run())
    assert guard_signature("It's 5 GB") != guard_signature("It's 6 GB")


def test_identical_concurrent_requests_make_one_provider_call():
    async def run():
        h = Harness()
        h.primary.latency_s = 0.02
        results = await asyncio.gather(*(h.ask() for _ in range(50)))
        assert h.primary.calls == 1
        assert sum(r.cache == "coalesced" for r in results) == 49

    asyncio.run(run())


def test_first_caller_hanging_up_does_not_cancel_the_others():
    async def run():
        h = Harness()
        h.primary.latency_s = 0.03
        first = asyncio.create_task(h.ask())
        await asyncio.sleep(0.005)
        second = asyncio.create_task(h.ask())
        await asyncio.sleep(0.005)
        first.cancel()
        assert (await second).completion.text
        assert h.primary.calls == 1

    asyncio.run(run())


# --- limits and budgets ----------------------------------------------------------------------


def test_rate_limit_returns_retry_after():
    async def run():
        h = Harness()
        h.gw._rpm["demo"] = TokenBucket(2, h.clock)
        await h.ask("a")
        await h.ask("b")
        with pytest.raises(GatewayError) as err:
            await h.ask("c")
        assert err.value.status == 429 and err.value.retry_after == pytest.approx(30)

    asyncio.run(run())


def test_concurrent_requests_cannot_overspend_the_budget():
    async def run():
        # Worst case is about $0.0061 per request, so a $0.02 budget admits three at a time.
        h = Harness(tenant={"monthly_budget_usd": 0.02})
        h.primary.latency_s = 0.01
        results = await asyncio.gather(*(h.ask(f"q{i}") for i in range(20)), return_exceptions=True)
        rejected = [r for r in results if isinstance(r, GatewayError)]
        assert len(rejected) == 17 and all(r.status == 402 for r in rejected)
        assert h.gw.ledger.spent("demo") <= 0.02
        assert h.gw.ledger.reserved("demo") == pytest.approx(0)

    asyncio.run(run())


# --- streaming -------------------------------------------------------------------------------


async def collect(handle) -> str:
    return "".join([chunk async for chunk in handle.chunks])


def test_stream_falls_back_before_the_first_token_and_fills_the_cache():
    async def run():
        h = Harness()
        h.primary.down = True
        handle = await h.gw.open_stream(h.tenant, req(stream=True))
        text = await collect(handle)
        assert handle.provider == "beta-smart" and text.startswith("[beta-large]")
        again = await h.gw.open_stream(h.tenant, req(stream=True))
        assert again.cache == "exact" and await collect(again) == text

    asyncio.run(run())


def test_stream_that_breaks_midway_is_reported_billed_and_not_cached():
    async def run():
        h = Harness()
        h.primary.break_stream_after = 2
        handle = await h.gw.open_stream(h.tenant, req(stream=True))
        with pytest.raises(StreamInterrupted):
            await collect(handle)
        assert h.secondary.calls == 0  # never splice two models into one answer
        assert h.gw.ledger.spent("demo") > 0 and h.gw.ledger.reserved("demo") == 0
        h.primary.break_stream_after = None
        assert (await h.gw.open_stream(h.tenant, req(stream=True))).cache == "miss"

    asyncio.run(run())


def test_client_disconnect_settles_the_reservation_without_blaming_the_provider():
    async def run():
        h = Harness()
        handle = await h.gw.open_stream(h.tenant, req(stream=True))
        await anext(handle.chunks)
        await handle.chunks.aclose()
        assert h.gw.ledger.reserved("demo") == 0 and h.gw.ledger.spent("demo") > 0
        assert h.gw.breakers["alpha-smart"]._results.count(False) == 0

    asyncio.run(run())


# --- real adapter, against a fake server -----------------------------------------------------


def adapter(handler) -> OpenAICompatibleProvider:
    config = ProviderConfig(
        kind="openai", model="m", base_url="http://x/v1", input_per_mtok=1, output_per_mtok=1
    )
    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    return OpenAICompatibleProvider("x", config, client)


@pytest.mark.parametrize(
    ("base_url", "limit"),
    [
        ("https://api.openai.com/v1", "max_completion_tokens"),
        ("https://proxy.example/api.openai.com/v1", "max_tokens"),
        ("http://localhost:11434/v1", "max_tokens"),
    ],
)
def test_only_openai_gets_the_renamed_token_limit(base_url, limit):
    config = ProviderConfig(
        kind="openai", model="m", base_url=base_url, input_per_mtok=1, output_per_mtok=1
    )
    provider = OpenAICompatibleProvider("x", config, httpx.AsyncClient())
    payload = provider._payload(req(), stream=False)
    assert {"max_tokens", "max_completion_tokens"} & payload.keys() == {limit}


def test_adapter_reads_usage_and_streams():
    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        usage = {
            "prompt_tokens": 9,
            "completion_tokens": 2,
            "prompt_tokens_details": {"cached_tokens": 4},
        }
        if not body.get("stream"):
            choice = {"message": {"content": "hi"}, "finish_reason": "length"}
            return httpx.Response(200, json={"choices": [choice], "usage": usage})
        events = [
            {"choices": [{"delta": {"role": "assistant"}}]},
            {"choices": [{"delta": {"content": "h"}}]},
            {"choices": [{"delta": {"content": "i"}}]},
            {"choices": [], "usage": usage},
        ]
        lines = [f"data: {json.dumps(e)}\n\n" for e in events] + ["data: [DONE]\n\n"]
        return httpx.Response(200, text="".join(lines))

    async def run():
        provider = adapter(handler)
        done = await provider.complete(req())
        assert (done.text, done.finish_reason, done.usage.cached_tokens) == ("hi", "length", 4)
        items = [i async for i in provider.stream(req(stream=True))]
        assert items[:2] == ["h", "i"] and items[2].prompt_tokens == 9

    asyncio.run(run())


@pytest.mark.parametrize(
    ("status", "retryable", "fallback"),
    [(429, True, True), (503, True, True), (401, False, True), (400, False, False)],
)
def test_adapter_classifies_errors(status, retryable, fallback):
    provider = adapter(lambda _: httpx.Response(status, headers={"retry-after": "7"}))
    with pytest.raises(ProviderError) as err:
        asyncio.run(provider.complete(req()))
    assert (err.value.retryable, err.value.fallback) == (retryable, fallback)
    assert err.value.retry_after == 7


# --- HTTP surface ----------------------------------------------------------------------------


def test_http_api_end_to_end():
    body = {"model": "fast", "messages": [{"role": "user", "content": "ping"}]}
    auth = {"Authorization": "Bearer demo-key"}
    with TestClient(create_app(load_config(CONFIG / "mock.json"))) as client:
        assert client.post("/v1/chat/completions", json=body).status_code == 401
        first = client.post("/v1/chat/completions", json=body, headers=auth)
        assert first.status_code == 200
        assert first.json()["choices"][0]["message"]["content"].endswith("ping")
        assert first.headers["x-gateway-provider"] == "alpha-fast"
        second = client.post("/v1/chat/completions", json=body, headers=auth)
        assert second.headers["x-gateway-cache"] == "exact"

        stream = client.post(
            "/v1/chat/completions",
            json={**body, "messages": [{"role": "user", "content": "s"}], "stream": True},
            headers=auth,
        )
        assert stream.text.rstrip().endswith("data: [DONE]")

        unsupported = client.post("/v1/chat/completions", json={**body, "tools": []}, headers=auth)
        assert unsupported.status_code == 422
        metrics = client.get("/metrics").text
        assert 'gateway_cache_total{result="exact"} 1' in metrics
        assert 'gateway_circuit_state{provider="alpha-fast"} 0' in metrics
        assert client.get("/healthz").json() == {"status": "ok"}


def test_http_stream_interruption_is_visible_to_the_client():
    config = load_config(CONFIG / "mock.json")
    providers = build_providers(config.providers, client=None)
    providers["alpha-fast"].break_stream_after = 2
    app = create_app(config, Gateway(config, providers))
    with TestClient(app) as client:
        reply = client.post(
            "/v1/chat/completions",
            json={"model": "fast", "stream": True, "messages": [{"role": "user", "content": "x"}]},
            headers={"Authorization": "Bearer demo-key"},
        )
    assert "stream_interrupted" in reply.text and "[DONE]" not in reply.text


def test_tenant_config_rejects_unknown_fields():
    with pytest.raises(ValidationError):
        TenantConfig(
            name="x", requests_per_minute=1, tokens_per_minute=1, monthly_budget_usd=1, rpm=2
        )
