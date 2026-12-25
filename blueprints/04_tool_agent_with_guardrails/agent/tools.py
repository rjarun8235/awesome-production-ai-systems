"""Tool contracts. Each tool declares what it can touch, so policy can be decided in code."""

from __future__ import annotations

import hashlib
import json
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from pydantic import BaseModel, ConfigDict


class Args(BaseModel):
    """Base for tool arguments. Unknown fields are rejected, so typos surface as errors."""

    model_config = ConfigDict(extra="forbid")


@dataclass(frozen=True)
class Tool:
    name: str
    description: str
    args_model: type[Args]
    # Side-effecting tools also receive `idempotency_key`; pass it on to the downstream API.
    run: Callable[..., Any]
    returns_untrusted: bool = False  # output contains text that an outsider could have written
    sensitive: bool = False  # reads private data or touches a system such as payments
    side_effect: bool = False  # changes state or sends data out
    downstream_dedupes: bool = False  # the API behind it honours idempotency keys, so retry is safe
    needs_approval: Callable[[Any], str | None] = lambda _: None  # returns a reason, or None
    timeout_s: float = 10.0


class ToolRegistry:
    def __init__(self, tools: list[Tool]):
        self._tools = {t.name: t for t in tools}

    def __contains__(self, name: str) -> bool:
        return name in self._tools

    def __getitem__(self, name: str) -> Tool:
        return self._tools[name]

    @property
    def names(self) -> list[str]:
        return sorted(self._tools)

    def describe(self) -> str:
        lines = []
        for name in self.names:  # sorted, so the prompt prefix is stable and cacheable
            tool = self._tools[name]
            schema = json.dumps(tool.args_model.model_json_schema()["properties"], sort_keys=True)
            lines.append(f"- {name}: {tool.description} Arguments: {schema}")
        return "\n".join(lines)


def action_digest(tool: str, args: dict[str, Any]) -> str:
    """Identity of an action. Approvals, loop detection and idempotency all use it."""
    canonical = json.dumps([tool, args], sort_keys=True, default=str)
    return hashlib.sha256(canonical.encode()).hexdigest()[:16]
