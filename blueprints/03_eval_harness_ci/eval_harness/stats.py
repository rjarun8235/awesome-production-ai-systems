"""The few statistics a release gate needs. Standard library only."""

from __future__ import annotations

import math
import random
from dataclasses import dataclass
from statistics import NormalDist, fmean


@dataclass(frozen=True)
class Interval:
    mean: float
    low: float
    high: float


def paired_bootstrap(
    baseline: list[float], candidate: list[float], *, rounds: int = 5000, seed: int = 7
) -> Interval:
    """95% interval for the mean per-case change.

    Pairing removes the variation between easy and hard cases. Comparing two independent pass
    rates on the same golden set throws that information away and needs several times more cases.
    """
    if len(baseline) != len(candidate) or not baseline:
        raise ValueError("paired comparison needs the same non-empty set of cases")
    deltas = [c - b for b, c in zip(baseline, candidate, strict=True)]
    rng = random.Random(seed)
    means = sorted(fmean(rng.choices(deltas, k=len(deltas))) for _ in range(rounds))
    return Interval(fmean(deltas), means[int(0.025 * rounds)], means[int(0.975 * rounds) - 1])


@dataclass(frozen=True)
class Agreement:
    n: int
    raw: float
    kappa: float
    true_pass_rate: float  # share of human PASS that the judge passes
    true_fail_rate: float  # share of human FAIL that the judge catches. Usually the weak one


def agreement(human: list[bool], judge: list[bool]) -> Agreement:
    """Cohen's kappa next to raw agreement, because raw agreement rewards always saying PASS."""
    n = len(human)
    raw = sum(h == j for h, j in zip(human, judge, strict=True)) / n
    p_human, p_judge = sum(human) / n, sum(judge) / n
    chance = p_human * p_judge + (1 - p_human) * (1 - p_judge)
    kappa = 1.0 if chance == 1 else (raw - chance) / (1 - chance)
    passes = [j for h, j in zip(human, judge, strict=True) if h]
    fails = [not j for h, j in zip(human, judge, strict=True) if not h]
    return Agreement(
        n,
        raw,
        kappa,
        fmean(passes) if passes else math.nan,
        fmean(fails) if fails else math.nan,
    )


def cases_needed(
    drop: float, discordant: float = 0.15, *, alpha: float = 0.05, power: float = 0.8
) -> int:
    """Golden-set size to detect a true pass-rate drop with a paired two-sided test.

    `discordant` is the share of cases whose result differs between the two versions.
    """
    if not 0 < drop <= discordant:
        raise ValueError("drop must be positive and cannot exceed the discordant share")
    z_alpha = NormalDist().inv_cdf(1 - alpha / 2)
    z_power = NormalDist().inv_cdf(power)
    root = z_alpha * math.sqrt(discordant) + z_power * math.sqrt(discordant - drop**2)
    return math.ceil((root / drop) ** 2)
