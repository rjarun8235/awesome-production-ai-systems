"""Markdown report for the pull request. The reader should not need to open the CI log."""

from __future__ import annotations

from .gate import Decision

_MARK = {"pass": "PASS", "fail": "FAIL", "info": "info"}


def render(decision: Decision, *, baseline: str, candidate: str, mode: str) -> str:
    lines = [f"## Eval gate: {decision.verdict}", ""]
    lines.append(f"Candidate `{candidate}` against baseline `{baseline}`, model mode `{mode}`.")
    if mode == "mock":
        lines.append("Mock mode checks the gate, not a real model.")
    lines += ["", "| Check | Result | Detail |", "|---|---|---|"]
    lines += [f"| {c.name} | {_MARK[c.status]} | {c.detail} |" for c in decision.checks]
    if decision.slices:
        lines += ["", "| Slice | Cases | Baseline | Candidate | Change |", "|---|---|---|---|---|"]
        lines += [
            f"| {name} | {n} | {before:.0%} | {after:.0%} | {after - before:+.0%} |"
            for name, (n, before, after) in decision.slices.items()
        ]
    if decision.regressions:
        lines += ["", "### Cases that got worse", ""]
        for _, result in decision.regressions[:10]:
            flag = " **critical**" if result.case.critical else ""
            lines.append(
                f"- `{result.case.id}`{flag}: {result.reason}. Ticket: {result.case.ticket}"
            )
        hidden = len(decision.regressions) - 10
        if hidden > 0:
            lines.append(f"- and {hidden} more")
    return "\n".join(lines) + "\n"
