"""Provider adapters. Each one turns vendor behaviour into one error type the router can read."""

from __future__ import annotations

import asyncio
import contextlib
import json
import os
from collections.abc import AsyncIterator
from typing import Protocol

import httpx

from .config import ProviderConfig
from .schemas import ChatRequest, Completion, Usage, estimate_tokens

RETRYABLE_STATUS = frozenset({408, 409, 429, 500, 502, 503, 504, 529})


class ProviderError(Exception):
    """`retryable`: try the same provider again. `fallback`: another provider might succeed."""

    def __init__(
        self,
        message: str,
        *,
        status: int | None = None,
        retryable: bool = False,
        fallback: bool = True,
        retry_after: float | None = None,
    ):
        super().__init__(message)
        self.status = status
        self.retryable = retryable
        self.fallback = fallback
        self.retry_after = retry_after


def error_from_status(name: str, status: int, headers: httpx.Headers, body: str) -> ProviderError:
    retry_after = None
    with contextlib.suppress(KeyError, ValueError):  # absent, or an HTTP date
        retry_after = float(headers["retry-after"])
    # A malformed request is malformed everywhere. Sending it to three vendors triples the bill.
    caller_fault = status in (400, 413, 422)
    return ProviderError(
        f"{name}: HTTP {status}: {body[:200]}",
        status=status,
        retryable=status in RETRYABLE_STATUS,
        fallback=not caller_fault,
        retry_after=retry_after,
    )


class Provider(Protocol):
    name: str
    config: ProviderConfig

    async def complete(self, request: ChatRequest) -> Completion: ...

    def stream(self, request: ChatRequest) -> AsyncIterator[str | Usage]:
        """Yield text deltas, then exactly one Usage."""
        ...


class OpenAICompatibleProvider:
    """OpenAI, Ollama, vLLM and most vendors' compatibility endpoints."""

    def __init__(self, name: str, config: ProviderConfig, client: httpx.AsyncClient):
        self.name = name
        self.config = config
        self._client = client
        self._url = f"{config.base_url.rstrip('/')}/chat/completions"

    def _payload(self, request: ChatRequest, *, stream: bool) -> dict:
        is_openai = httpx.URL(self._url).host == "api.openai.com"
        limit = "max_completion_tokens" if is_openai else "max_tokens"
        payload = {
            "model": self.config.model,
            "messages": [m.model_dump() for m in request.messages],
            limit: request.max_tokens,
        }
        if request.temperature:
            payload["temperature"] = request.temperature  # several reasoning models reject it
        if stream:
            payload |= {"stream": True, "stream_options": {"include_usage": True}}
        return payload

    def _headers(self) -> dict[str, str]:
        key = os.getenv(self.config.api_key_env, "") if self.config.api_key_env else ""
        return {"Authorization": f"Bearer {key}"} if key else {}

    @staticmethod
    def _usage(raw: dict | None) -> Usage:
        raw = raw or {}
        details = raw.get("prompt_tokens_details") or {}
        return Usage(
            prompt_tokens=raw.get("prompt_tokens", 0),
            completion_tokens=raw.get("completion_tokens", 0),
            cached_tokens=details.get("cached_tokens") or 0,
        )

    async def complete(self, request: ChatRequest) -> Completion:
        try:
            response = await self._client.post(
                self._url,
                json=self._payload(request, stream=False),
                headers=self._headers(),
                timeout=self.config.timeout_s,
            )
        except httpx.HTTPError as exc:
            raise ProviderError(f"{self.name}: {type(exc).__name__}", retryable=True) from exc
        if response.status_code != 200:
            raise error_from_status(
                self.name, response.status_code, response.headers, response.text
            )
        try:
            body = response.json()
            choice = body["choices"][0]
            return Completion(
                text=choice["message"]["content"] or "",
                usage=self._usage(body.get("usage")),
                finish_reason=choice.get("finish_reason") or "stop",
            )
        except (ValueError, KeyError, IndexError) as exc:
            raise ProviderError(f"{self.name}: malformed 200 response", retryable=True) from exc

    async def stream(self, request: ChatRequest) -> AsyncIterator[str | Usage]:
        usage, sent = None, 0
        try:
            async with self._client.stream(
                "POST",
                self._url,
                json=self._payload(request, stream=True),
                headers=self._headers(),
                timeout=self.config.timeout_s,
            ) as response:
                if response.status_code != 200:
                    body = (await response.aread()).decode(errors="replace")
                    raise error_from_status(self.name, response.status_code, response.headers, body)
                async for line in response.aiter_lines():
                    if not line.startswith("data:"):
                        continue
                    data = line[5:].strip()
                    if data == "[DONE]":
                        break
                    event = json.loads(data)
                    if event.get("usage"):
                        usage = self._usage(event["usage"])
                    for choice in event.get("choices", []):
                        delta = choice.get("delta", {}).get("content")
                        if delta:
                            sent += estimate_tokens(delta)
                            yield delta
        except (httpx.HTTPError, ValueError) as exc:
            raise ProviderError(f"{self.name}: {type(exc).__name__}", retryable=True) from exc
        prompt = sum(estimate_tokens(m.content) for m in request.messages)
        yield usage or Usage(prompt_tokens=prompt, completion_tokens=sent)


class MockProvider:
    """Deterministic provider whose failures are scripted by tests and by the demo."""

    def __init__(self, name: str, config: ProviderConfig, latency_s: float = 0.0):
        self.name = name
        self.config = config
        self.latency_s = latency_s
        self.calls = 0
        self.down = False
        self.script: list[ProviderError | None] = []  # consumed one per call; None succeeds
        self.break_stream_after: int | None = None

    async def _begin(self) -> None:
        self.calls += 1
        await asyncio.sleep(self.latency_s)
        scripted = self.script.pop(0) if self.script else None
        if scripted:
            raise scripted
        if self.down:
            raise ProviderError(f"{self.name}: HTTP 503", status=503, retryable=True)

    def _reply(self, request: ChatRequest) -> Completion:
        text = f"[{self.config.model}] You asked: {request.messages[-1].content[:80]}"
        prompt = sum(estimate_tokens(m.content) for m in request.messages)
        usage = Usage(prompt_tokens=prompt, completion_tokens=estimate_tokens(text))
        return Completion(text=text, usage=usage)

    async def complete(self, request: ChatRequest) -> Completion:
        await self._begin()
        return self._reply(request)

    async def stream(self, request: ChatRequest) -> AsyncIterator[str | Usage]:
        await self._begin()
        reply = self._reply(request)
        for i, word in enumerate(reply.text.split(" ")):
            if self.break_stream_after is not None and i >= self.break_stream_after:
                raise ProviderError(f"{self.name}: connection reset", retryable=True)
            yield word if i == 0 else f" {word}"
        yield reply.usage


def build_providers(
    configs: dict[str, ProviderConfig], client: httpx.AsyncClient
) -> dict[str, Provider]:
    return {
        name: MockProvider(name, c)
        if c.kind == "mock"
        else OpenAICompatibleProvider(name, c, client)
        for name, c in configs.items()
    }
