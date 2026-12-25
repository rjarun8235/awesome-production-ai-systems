"""Request lifecycle: admit, look in the caches, coalesce, route, settle."""

from __future__ import annotations

import asyncio
import re
import time
from collections.abc import AsyncIterator, Awaitable, Callable
from dataclasses import dataclass, field

from .cache import ExactCache, SemanticCache, exact_key
from .config import GatewayConfig, TenantConfig
from .providers import Provider, ProviderError
from .resilience import CircuitBreaker, Clock, RetryBudget, TokenBucket, backoff_s
from .schemas import ChatRequest, Completion, Usage, estimate_request_tokens, estimate_tokens
from .telemetry import Ledger, Metrics, cost_usd


class GatewayError(Exception):
    def __init__(self, status: int, code: str, message: str, retry_after: float | None = None):
        super().__init__(message)
        self.status = status
        self.code = code
        self.retry_after = retry_after


@dataclass
class Result:
    completion: Completion
    tier: str
    provider: str
    cache: str = "miss"  # miss, exact, semantic or coalesced
    cost_usd: float = 0.0
    failures: list[str] = field(default_factory=list)  # what went wrong on the way to success


@dataclass
class StreamHandle:
    """Returned only after the first token exists, so earlier failures are still HTTP errors."""

    tier: str
    provider: str
    cache: str
    chunks: AsyncIterator[str]


class StreamInterrupted(Exception):
    """The provider died after the caller had already seen text. Falling back would splice."""


@dataclass
class _Reservation:
    tenant: str
    tokens: float
    usd: float


_HARD = re.compile(
    r"\b(prove|derive|debug|refactor|architect|trade-?offs?|step by step|root cause|legal|contract)\b|```",
    re.IGNORECASE,
)


def choose_tier(request: ChatRequest) -> str:
    """A transparent baseline router. Replace it only when an eval shows the replacement wins."""
    if request.model in ("fast", "smart"):
        return request.model
    if request.model != "auto":
        raise GatewayError(400, "unknown_model", "model must be auto, fast or smart")
    text = "\n".join(m.content for m in request.messages if m.role == "user")
    return "smart" if len(text) > 6000 or _HARD.search(text) else "fast"


class Gateway:
    def __init__(
        self,
        config: GatewayConfig,
        providers: dict[str, Provider],
        *,
        clock: Clock = time.monotonic,
        sleep: Callable[[float], Awaitable[None]] = asyncio.sleep,
    ):
        self.config = config
        self.providers = providers
        self.metrics = Metrics()
        self.ledger = Ledger()
        self._clock = clock
        self._sleep = sleep
        self._exact = ExactCache(config.cache_ttl_s, config.cache_max_entries, clock)
        self._semantic = SemanticCache(config.semantic_threshold, config.cache_ttl_s, clock=clock)
        self._inflight: dict[str, asyncio.Task[Result]] = {}
        self._retry_budget = RetryBudget(config.retry_budget_ratio)
        self.breakers = {
            name: CircuitBreaker(
                window=config.breaker_window,
                min_calls=config.breaker_min_calls,
                failure_rate=config.breaker_failure_rate,
                open_s=config.breaker_open_s,
                clock=clock,
            )
            for name in providers
        }
        tenants = config.tenants.values()
        self._rpm = {t.name: TokenBucket(t.requests_per_minute, clock) for t in tenants}
        self._tpm = {t.name: TokenBucket(t.tokens_per_minute, clock) for t in tenants}

    # --- admission -----------------------------------------------------------------------------

    def _admit(self, tenant: TenantConfig) -> None:
        wait = self._rpm[tenant.name].try_take(1)
        if wait:
            self.metrics.inc("gateway_rejected_total", tenant=tenant.name, reason="rpm")
            raise GatewayError(429, "rate_limited", "requests per minute exceeded", wait)

    def _reserve(self, tenant: TenantConfig, tier: str, request: ChatRequest) -> _Reservation:
        tokens = estimate_request_tokens(request)
        if tokens > tenant.tokens_per_minute:
            raise GatewayError(413, "request_too_large", "request exceeds the per-minute limit")
        prompt = tokens - request.max_tokens
        worst = Usage(prompt_tokens=prompt, completion_tokens=request.max_tokens)
        chain = [self.providers[name].config for name in self.config.routes[tier]]
        usd = max(cost_usd(c, worst) for c in chain)

        wait = self._tpm[tenant.name].try_take(tokens)
        if wait:
            self.metrics.inc("gateway_rejected_total", tenant=tenant.name, reason="tpm")
            raise GatewayError(429, "rate_limited", "tokens per minute exceeded", wait)
        if not self.ledger.try_reserve(tenant, usd):
            self._tpm[tenant.name].give_back(tokens)
            self.metrics.inc("gateway_rejected_total", tenant=tenant.name, reason="budget")
            # 402, not 429: SDKs retry 429 automatically, and no retry will create budget.
            raise GatewayError(402, "budget_exceeded", "monthly budget exhausted")
        return _Reservation(tenant.name, tokens, usd)

    def _settle(self, held: _Reservation, provider: str | None, usage: Usage) -> float:
        actual = cost_usd(self.providers[provider].config, usage) if provider else 0.0
        self.ledger.settle(held.tenant, held.usd, actual)
        self._tpm[held.tenant].give_back(
            held.tokens - usage.prompt_tokens - usage.completion_tokens
        )
        if provider:
            labels = {"tenant": held.tenant, "provider": provider}
            self.metrics.inc("gateway_cost_usd_total", actual, **labels)
            self.metrics.inc(
                "gateway_tokens_total", usage.prompt_tokens, direction="input", **labels
            )
            self.metrics.inc(
                "gateway_tokens_total", usage.completion_tokens, direction="output", **labels
            )
        return actual

    # --- non-streaming -------------------------------------------------------------------------

    async def complete(
        self, tenant: TenantConfig, request: ChatRequest, *, semantic: bool = False
    ) -> Result:
        started = self._clock()
        tier = choose_tier(request)
        self._admit(tenant)
        cacheable = request.temperature == 0
        key = exact_key(tenant.name, tier, request)
        space = None
        if semantic and self._semantic.eligible(request):
            space = self._semantic.namespace(tenant.name, tier, request)

        if cacheable and (hit := self._exact.get(key)):
            return self._cache_result("exact", hit, tier, started)
        if space and (match := self._semantic.get(space, request.messages[-1].content)):
            return self._cache_result("semantic", match[0], tier, started)

        if cacheable and key in self._inflight:
            # Fifty identical requests in one second should cost one completion, not fifty.
            result = await asyncio.shield(self._inflight[key])
            return self._cache_result("coalesced", result.completion, tier, started)

        task = asyncio.create_task(self._execute(tenant, tier, request, key, space, cacheable))
        if cacheable:
            self._inflight[key] = task
            task.add_done_callback(lambda _: self._inflight.pop(key, None))
        # If every caller hangs up, nobody reads the exception. Read it here to avoid log noise.
        task.add_done_callback(lambda t: t.cancelled() or t.exception())
        # Shielded: the first caller disconnecting must not cancel the work others wait for.
        result = await asyncio.shield(task)
        self.metrics.inc("gateway_cache_total", result="miss")
        self.metrics.observe_latency(self._clock() - started, tier=tier)
        return result

    def _cache_result(self, kind: str, completion: Completion, tier: str, started: float) -> Result:
        self.metrics.inc("gateway_cache_total", result=kind)
        self.metrics.observe_latency(self._clock() - started, tier=tier)
        return Result(completion, tier, provider="cache", cache=kind)

    async def _execute(
        self,
        tenant: TenantConfig,
        tier: str,
        request: ChatRequest,
        key: str,
        space: str | None,
        cacheable: bool,
    ) -> Result:
        held = self._reserve(tenant, tier, request)
        try:
            name, completion, failures = await self._route(
                tier, request, lambda p: p.complete(request)
            )
        except BaseException:
            self._settle(held, None, Usage())
            raise
        self.breakers[name].record(True)
        cost = self._settle(held, name, completion.usage)
        if completion.finish_reason == "stop":  # never cache a truncated or filtered answer
            if cacheable:
                self._exact.put(key, completion)
            if space:
                self._semantic.put(space, request.messages[-1].content, completion)
        return Result(completion, tier, name, cost_usd=cost, failures=failures)

    # --- routing -------------------------------------------------------------------------------

    async def _route(
        self, tier: str, request: ChatRequest, call: Callable[[Provider], Awaitable]
    ) -> tuple[str, object, list[str]]:
        """Walk the fallback chain under one deadline. The caller records breaker success."""
        deadline = self._clock() + self.config.deadline_s
        self._retry_budget.on_request()
        failures: list[str] = []
        for position, name in enumerate(self.config.routes[tier]):
            breaker = self.breakers[name]
            for attempt in range(self.config.max_attempts_per_provider):
                remaining = deadline - self._clock()
                if remaining <= 0:
                    raise GatewayError(504, "deadline_exceeded", "; ".join(failures))
                if not breaker.allow():
                    failures.append(f"{name}: circuit {breaker.state}")
                    break
                try:
                    async with asyncio.timeout(remaining):
                        outcome = await call(self.providers[name])
                except TimeoutError:
                    breaker.record(False)
                    failures.append(f"{name}: request deadline reached")
                    raise GatewayError(504, "deadline_exceeded", "; ".join(failures)) from None
                except ProviderError as exc:
                    failures.append(str(exc))
                    self.metrics.inc(
                        "gateway_provider_errors_total",
                        provider=name,
                        status=str(exc.status or "network"),
                    )
                    if not exc.fallback:
                        breaker.release()  # the caller's fault says nothing about health
                        raise GatewayError(exc.status or 400, "invalid_request", str(exc)) from exc
                    breaker.record(False)
                    delay = backoff_s(
                        attempt,
                        base=self.config.backoff_base_s,
                        cap=self.config.backoff_cap_s,
                        retry_after=exc.retry_after,
                    )
                    last = attempt + 1 == self.config.max_attempts_per_provider
                    too_slow = delay > min(self.config.backoff_cap_s, deadline - self._clock())
                    if not exc.retryable or last or too_slow or not self._retry_budget.try_spend():
                        break
                    self.metrics.inc("gateway_retries_total", provider=name)
                    await self._sleep(delay)
                except BaseException:
                    breaker.release()
                    raise
                else:
                    if position:
                        self.metrics.inc("gateway_fallbacks_total", tier=tier, provider=name)
                    return name, outcome, failures
        raise GatewayError(503, "all_providers_failed", "; ".join(failures), retry_after=5)

    # --- streaming -----------------------------------------------------------------------------

    async def open_stream(self, tenant: TenantConfig, request: ChatRequest) -> StreamHandle:
        """Fall back freely until the first token arrives, then commit to that provider."""
        started = self._clock()
        tier = choose_tier(request)
        self._admit(tenant)
        cacheable = request.temperature == 0
        key = exact_key(tenant.name, tier, request)
        if cacheable and (hit := self._exact.get(key)):
            self._cache_result("exact", hit, tier, started)
            return StreamHandle(tier, "cache", "exact", _once(hit.text))

        held = self._reserve(tenant, tier, request)
        try:
            name, (first, rest), _ = await self._route(tier, request, lambda p: _open(p, request))
        except BaseException:
            self._settle(held, None, Usage())
            raise
        self.metrics.inc("gateway_cache_total", result="miss")
        self.metrics.observe_latency(self._clock() - started, tier=tier, phase="first_token")
        chunks = self._relay(name, first, rest, held, request, key if cacheable else None)
        return StreamHandle(tier, name, "miss", chunks)

    async def _relay(
        self,
        name: str,
        first: str | Usage,
        rest: AsyncIterator[str | Usage],
        held: _Reservation,
        request: ChatRequest,
        key: str | None,
    ) -> AsyncIterator[str]:
        parts: list[str] = []
        usage: Usage | None = None
        healthy: bool | None = None  # None: the client hung up, which is not the provider's fault
        try:
            if isinstance(first, Usage):
                usage = first
            else:
                parts.append(first)
                yield first
            async for item in rest:
                if isinstance(item, Usage):
                    usage = item
                else:
                    parts.append(item)
                    yield item
            healthy = True
        except ProviderError as exc:
            healthy = False
            self.metrics.inc("gateway_streams_interrupted_total", provider=name)
            raise StreamInterrupted(str(exc)) from exc
        finally:
            if healthy is None:
                self.breakers[name].release()
            else:
                self.breakers[name].record(healthy)
            text = "".join(parts)
            if usage is None:  # interrupted or cancelled: you are still billed for these tokens
                prompt = sum(estimate_tokens(m.content) for m in request.messages)
                usage = Usage(prompt_tokens=prompt, completion_tokens=estimate_tokens(text))
            self._settle(held, name, usage)
            if healthy and key and usage.completion_tokens < request.max_tokens:
                self._exact.put(key, Completion(text=text, usage=usage))
            await rest.aclose()  # closes the upstream connection, so the vendor stops generating

    def breaker_gauges(self) -> dict[str, dict[str, float]]:
        level = {"closed": 0, "half_open": 1, "open": 2}
        series = {f'{{provider="{n}"}}': level[b.state] for n, b in self.breakers.items()}
        return {"gateway_circuit_state": series}


async def _open(
    provider: Provider, request: ChatRequest
) -> tuple[str | Usage, AsyncIterator[str | Usage]]:
    stream = provider.stream(request)
    try:
        return await anext(stream), stream
    except StopAsyncIteration:
        raise ProviderError(f"{provider.name}: empty stream", retryable=True) from None


async def _once(text: str) -> AsyncIterator[str]:
    yield text
