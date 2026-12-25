"""Deterministic authorization, evaluated outside the model.

Prompt-injection detectors are probabilistic and adaptive attacks get past them. This policy
assumes the model *will* be fooled, and limits what a fooled model can do.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from .tools import Tool


@dataclass
class Exposure:
    """What this run has touched so far. It only grows: context cannot be un-read."""

    untrusted: bool = False
    sensitive: bool = False

    def after(self, tool: Tool) -> Exposure:
        return Exposure(
            untrusted=self.untrusted or tool.returns_untrusted,
            sensitive=self.sensitive or tool.sensitive,
        )


def approval_reason(tool: Tool, args: Any, exposure: Exposure) -> str | None:
    """Why a human must approve this call, or None if it may run on its own."""
    if reason := tool.needs_approval(args):
        return reason
    after = exposure.after(tool)
    if tool.side_effect and after.untrusted and after.sensitive:
        # Meta's "Rule of Two": untrusted input, sensitive access, side effect. Any two may run
        # alone. All three together is how data leaves the building.
        return "combines untrusted content, sensitive access and a side effect"
    return None
