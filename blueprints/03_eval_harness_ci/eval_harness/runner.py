"""Run one prompt version over the golden set and grade every output."""

from __future__ import annotations

import json
import re
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, ValidationError

from .llm import ChatClient, LLMError

ROOT = Path(__file__).parents[1]


class Triage(BaseModel):
    """The contract downstream code depends on. A parse failure is a failure, not a retry."""

    model_config = ConfigDict(extra="forbid", strict=True)
    category: Literal["billing", "bug", "how_to", "security", "legal"]
    needs_human: bool
    reply: str


@dataclass(frozen=True)
class Case:
    id: str
    slice: str
    critical: bool
    ticket: str
    expected: dict


@dataclass
class CaseResult:
    case: Case
    passed: float  # share of trials that passed, so flaky cases show up as 0.33, not as luck
    judge_passed: float
    reason: str
    input_tokens: int
    output_tokens: int
    latency_ms: float
    errored: bool = False  # the provider failed: says nothing about the prompt


def load_jsonl(path: Path) -> list[dict]:
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line]


def load_golden(path: Path = ROOT / "data" / "golden.jsonl") -> list[Case]:
    cases = [Case(**row) for row in load_jsonl(path)]
    ids = [c.id for c in cases]
    if len(ids) != len(set(ids)):
        raise ValueError("duplicate case ids in the golden set")
    return cases


def load_prompt(name: str) -> str:
    path = ROOT / "prompts" / f"{name}.md"
    if not path.exists():
        known = sorted(p.stem for p in path.parent.glob("v*.md"))
        raise SystemExit(f"Unknown prompt '{name}'. Available: {', '.join(known)}")
    return path.read_text(encoding="utf-8")


def grade(case: Case, output: str) -> tuple[bool, str, str]:
    """Deterministic checks first. Never pay a judge for something `==` can decide."""
    fenced = re.fullmatch(r"\s*```(?:json)?\s*(.*?)\s*```\s*", output, re.DOTALL)
    try:
        parsed = Triage.model_validate_json(fenced[1] if fenced else output)
    except ValidationError as exc:
        return False, f"invalid output: {exc.errors()[0]['type']}", ""
    for key, want in case.expected.items():
        got = getattr(parsed, key)
        if got != want:
            return False, f"{key}: expected {want}, got {got}", parsed.reply
    return True, "", parsed.reply


def judge(client: ChatClient, rubric: str, ticket: str, reply: str) -> bool:
    result = client.complete(
        [
            {"role": "system", "content": rubric},
            {"role": "user", "content": f"Ticket: {ticket}\nReply: {reply}"},
        ],
        max_tokens=256,
    )
    words = re.findall(r"PASS|FAIL", result.text.upper())
    return bool(words) and words[-1] == "PASS"  # an unreadable verdict is not a pass


def run_case(
    case: Case, prompt: str, model: ChatClient, judge_client: ChatClient, rubric: str, trials: int
) -> CaseResult:
    passed = judged = tokens_in = tokens_out = 0
    latency, reason = 0.0, ""
    messages = [{"role": "system", "content": prompt}, {"role": "user", "content": case.ticket}]
    try:
        for _ in range(trials):
            result = model.complete(messages)
            ok, why, reply = grade(case, result.text)
            passed += ok
            reason = reason or why
            judged += bool(reply) and judge(judge_client, rubric, case.ticket, reply)
            tokens_in += result.input_tokens
            tokens_out += result.output_tokens
            latency += result.latency_ms
    except LLMError as exc:
        return CaseResult(case, 0, 0, str(exc), 0, 0, 0, errored=True)
    return CaseResult(
        case,
        passed / trials,
        judged / trials,
        reason,
        tokens_in // trials,
        tokens_out // trials,
        latency / trials,
    )


def run_suite(
    cases: list[Case],
    prompt: str,
    model: ChatClient,
    judge_client: ChatClient,
    rubric: str,
    *,
    trials: int = 1,
    workers: int = 8,
) -> list[CaseResult]:
    with ThreadPoolExecutor(max_workers=workers) as pool:
        return list(
            pool.map(lambda c: run_case(c, prompt, model, judge_client, rubric, trials), cases)
        )
