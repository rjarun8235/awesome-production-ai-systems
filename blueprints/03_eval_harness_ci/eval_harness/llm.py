"""Provider-agnostic chat client: any OpenAI-compatible API, local Ollama, or an offline mock.

This file is intentionally identical in blueprints 01, 03 and 04 (CI enforces it) so that each
blueprint can be copied out of the repo on its own.

    LLM_MODE=mock    no network, deterministic (default)
    LLM_MODE=ollama  OLLAMA_BASE_URL, OLLAMA_MODEL
    LLM_MODE=openai  OPENAI_API_KEY, OPENAI_BASE_URL, OPENAI_MODEL
    LLM_MODE=auto    use OPENAI_API_KEY if set, else a running Ollama, else the mock

An API key alone never starts a paid call. You have to ask for it with LLM_MODE.
"""

from __future__ import annotations

import os
import time
from collections.abc import Callable
from dataclasses import dataclass

import httpx

Message = dict[str, str]
MockFn = Callable[[list[Message]], str]


@dataclass(frozen=True)
class ChatResult:
    text: str
    model: str
    input_tokens: int
    output_tokens: int
    latency_ms: float


class LLMError(RuntimeError):
    """The provider failed or returned something that is not a chat completion."""


def estimate_tokens(text: str) -> int:
    """Rough count for mock mode only. Bill from the provider's usage field, never from this."""
    return max(1, len(text) // 4)


def _ollama_is_up(base_url: str) -> bool:
    try:
        return httpx.get(f"{base_url}/api/version", timeout=0.3).status_code == 200
    except httpx.HTTPError:
        return False


class ChatClient:
    def __init__(self, mock_fn: MockFn, *, mode: str | None = None, timeout_s: float = 60.0):
        self._mock_fn = mock_fn
        self._timeout = timeout_s
        ollama_url = os.getenv("OLLAMA_BASE_URL", "http://localhost:11434").rstrip("/")
        mode = (mode or os.getenv("LLM_MODE") or "mock").lower()
        if mode == "auto":
            if os.getenv("OPENAI_API_KEY"):
                mode = "openai"
            else:
                mode = "ollama" if _ollama_is_up(ollama_url) else "mock"
        self.mode = mode

        if mode == "openai":
            self.model = os.getenv("OPENAI_MODEL", "gpt-6-luna")
            self._base_url = os.getenv("OPENAI_BASE_URL", "https://api.openai.com/v1").rstrip("/")
            self._api_key = os.getenv("OPENAI_API_KEY", "")
        elif mode == "ollama":
            self.model = os.getenv("OLLAMA_MODEL", "llama3.2")
            self._base_url = f"{ollama_url}/v1"
            self._api_key = "ollama"  # required by the protocol, ignored by the server
        elif mode == "mock":
            self.model = "mock"
        else:
            raise ValueError(f"Unknown LLM_MODE '{mode}'. Use mock, ollama, openai or auto.")

    def complete(self, messages: list[Message], *, max_tokens: int = 512) -> ChatResult:
        started = time.perf_counter()
        if self.mode == "mock":
            text = self._mock_fn(messages)
            prompt = "".join(m["content"] for m in messages)
            usage = {
                "prompt_tokens": estimate_tokens(prompt),
                "completion_tokens": estimate_tokens(text),
            }
        else:
            text, usage = self._call(messages, max_tokens)
        return ChatResult(
            text=text,
            model=self.model,
            input_tokens=usage.get("prompt_tokens", 0),
            output_tokens=usage.get("completion_tokens", 0),
            latency_ms=(time.perf_counter() - started) * 1000,
        )

    def _call(self, messages: list[Message], max_tokens: int) -> tuple[str, dict[str, int]]:
        # OpenAI's own API renamed this parameter. Most compatible servers still use the old name.
        is_openai = httpx.URL(self._base_url).host == "api.openai.com"
        limit = "max_completion_tokens" if is_openai else "max_tokens"
        try:
            response = httpx.post(
                f"{self._base_url}/chat/completions",
                headers={"Authorization": f"Bearer {self._api_key}"},
                json={"model": self.model, "messages": messages, limit: max_tokens},
                timeout=self._timeout,
            )
            response.raise_for_status()
            body = response.json()
            return body["choices"][0]["message"]["content"] or "", body.get("usage") or {}
        except httpx.HTTPStatusError as exc:
            detail = exc.response.text[:300]
            raise LLMError(f"{self.model}: HTTP {exc.response.status_code}: {detail}") from exc
        except (httpx.HTTPError, KeyError, IndexError, ValueError) as exc:
            raise LLMError(f"{self.model}: {type(exc).__name__}: {exc}") from exc
