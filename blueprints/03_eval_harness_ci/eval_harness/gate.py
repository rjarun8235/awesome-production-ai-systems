"""Turn two eval runs into one decision: ship, block, or inconclusive."""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass, field
from statistics import fmean

from .runner import CaseResult
from .stats import Agreement, Interval, paired_bootstrap


@dataclass(frozen=True)
class Policy:
    margin: float = 0.02  # the overall pass rate may not plausibly drop by more than this
    slice_drop: float = 0.15  # one slice may not lose more than this, whatever the average says
    max_usd_per_1k: float = 1.00  # an absolute budget: relative growth punishes cheap baselines
    input_usd_per_mtok: float = 1.00  # set both to your model's prices
    output_usd_per_mtok: float = 5.00
    max_error_rate: float = 0.05  # above this the run is inconclusive, not failed
    min_kappa: float = 0.6  # below this the judge is reported but cannot block a release


@dataclass
class Check:
    name: str
    status: str  # pass, fail or info
    detail: str


@dataclass
class Decision:
    verdict: str  # SHIP, BLOCK or INCONCLUSIVE
    checks: list[Check]
    overall: Interval | None = None
    slices: dict[str, tuple[int, float, float]] = field(default_factory=dict)
    regressions: list[tuple[CaseResult, CaseResult]] = field(default_factory=list)

    @property
    def exit_code(self) -> int:
        return {"SHIP": 0, "BLOCK": 1, "INCONCLUSIVE": 2}[self.verdict]


def decide(
    baseline: list[CaseResult],
    candidate: list[CaseResult],
    judge_quality: Agreement,
    policy: Policy | None = None,
) -> Decision:
    policy = policy or Policy()
    pairs = list(zip(baseline, candidate, strict=True))
    if any(b.case.id != c.case.id for b, c in pairs):
        raise ValueError("baseline and candidate must cover the same cases in the same order")

    checks: list[Check] = []

    def check(name: str, ok: bool, detail: str) -> None:
        checks.append(Check(name, "pass" if ok else "fail", detail))

    error_rate = sum(b.errored or c.errored for b, c in pairs) / len(pairs)
    if error_rate > policy.max_error_rate:
        # A provider outage must not look like a bad prompt, or people learn to re-run until green.
        detail = f"{error_rate:.0%} of cases hit provider errors"
        return Decision("INCONCLUSIVE", [Check("Provider errors", "fail", detail)])
    pairs = [(b, c) for b, c in pairs if not (b.errored or c.errored)]

    # 1. Critical cases are a list, not an average.
    lost = [c.case.id for b, c in pairs if c.case.critical and c.passed < b.passed]
    n_critical = sum(c.case.critical for _, c in pairs)
    detail = f"{len(lost)} of {n_critical} critical cases got worse"
    check("Critical cases", not lost, f"{detail}: {', '.join(lost)}" if lost else detail)

    # 2. Overall non-inferiority: judged on the interval, not on the point estimate.
    overall = paired_bootstrap([b.passed for b, _ in pairs], [c.passed for _, c in pairs])
    check(
        "Overall pass rate",
        overall.low >= -policy.margin,
        f"{overall.mean:+.1%} (95% CI {overall.low:+.1%} to {overall.high:+.1%})",
    )

    # 3. No slice may pay for the improvement elsewhere.
    grouped: dict[str, list[tuple[float, float]]] = defaultdict(list)
    for b, c in pairs:
        grouped[c.case.slice].append((b.passed, c.passed))
    slices = {
        name: (len(rows), fmean(r[0] for r in rows), fmean(r[1] for r in rows))
        for name, rows in grouped.items()
    }
    worst = min(slices, key=lambda s: slices[s][2] - slices[s][1])
    worst_delta = slices[worst][2] - slices[worst][1]
    check("Worst slice", worst_delta >= -policy.slice_drop, f"{worst} {worst_delta:+.0%}")

    # 4. Better answers that blow the budget are a product decision, not a green check.
    def usd_per_1k(results: list[CaseResult]) -> float:
        tokens_in = fmean(r.input_tokens for r in results)
        tokens_out = fmean(r.output_tokens for r in results)
        usd = tokens_in * policy.input_usd_per_mtok + tokens_out * policy.output_usd_per_mtok
        return usd / 1000

    before, after = usd_per_1k([b for b, _ in pairs]), usd_per_1k([c for _, c in pairs])
    check("Cost per 1K requests", after <= policy.max_usd_per_1k, f"${before:.2f} to ${after:.2f}")

    # 5. The judge blocks only after it has earned that right against human labels.
    quality = paired_bootstrap(
        [b.judge_passed for b, _ in pairs], [c.judge_passed for _, c in pairs]
    )
    detail = (
        f"{quality.mean:+.1%} (95% CI {quality.low:+.1%} to {quality.high:+.1%}), "
        f"judge kappa {judge_quality.kappa:.2f}"
    )
    if judge_quality.kappa >= policy.min_kappa:
        check("Judged reply quality", quality.low >= -policy.margin, detail)
    else:
        checks.append(Check("Judged reply quality", "info", f"{detail}, too low to block"))

    verdict = "BLOCK" if any(c.status == "fail" for c in checks) else "SHIP"
    regressions = [(b, c) for b, c in pairs if c.passed < b.passed]
    return Decision(verdict, checks, overall, slices, regressions)
