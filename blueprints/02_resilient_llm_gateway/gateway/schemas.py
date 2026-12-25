"""The slice of the OpenAI chat API that this gateway accepts."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class ChatMessage(BaseModel):
    role: Literal["system", "developer", "user", "assistant"]
    content: str


class ChatRequest(BaseModel):
    # Reject unknown fields. Silently dropping `tools` or `response_format` is worse than a 422.
    model_config = ConfigDict(extra="forbid")

    model: str = "auto"  # a tier (auto, fast, smart), not a vendor model name
    messages: list[ChatMessage] = Field(min_length=1)
    max_tokens: int = Field(default=512, ge=1, le=16_384)
    temperature: float = Field(default=0.0, ge=0.0, le=2.0)
    stream: bool = False


class Usage(BaseModel):
    prompt_tokens: int = 0
    completion_tokens: int = 0
    cached_tokens: int = 0


class Completion(BaseModel):
    text: str
    usage: Usage
    finish_reason: str = "stop"


def estimate_tokens(text: str) -> int:
    """About four characters per token in English. For admission control only, never billing."""
    return max(1, len(text) // 4)


def estimate_request_tokens(request: ChatRequest) -> int:
    """Worst case: the prompt plus everything the caller allowed the model to write."""
    return sum(estimate_tokens(m.content) for m in request.messages) + request.max_tokens
