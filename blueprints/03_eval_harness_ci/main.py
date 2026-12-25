"""Eval harness and release gate. Runs offline with no API key.

python main.py                              # prompt v2 against baseline v1: SHIP, exit 0
python main.py --candidate v3               # higher average, broken critical slice: BLOCK, exit 1
python main.py --candidate v2 --report report.md
python main.py --calibrate                  # is the judge good enough to block a release?
python main.py --power                      # how many golden cases do you need?
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from eval_harness.gate import decide
from eval_harness.llm import ChatClient
from eval_harness.mock_model import judge_model, triage_model
from eval_harness.report import render
from eval_harness.runner import ROOT, judge, load_golden, load_jsonl, load_prompt, run_suite
from eval_harness.stats import Agreement, agreement, cases_needed


def calibrate(client: ChatClient, rubric_name: str) -> Agreement:
    rows = load_jsonl(ROOT / "data" / "judge_calibration.jsonl")
    rubric = load_prompt(rubric_name)
    human = [r["human"] == "PASS" for r in rows]
    machine = [judge(client, rubric, r["ticket"], r["reply"]) for r in rows]
    return agreement(human, machine)


def show_calibration(client: ChatClient) -> None:
    print(
        f"{'judge prompt':<16}{'n':>4}{'raw':>8}{'kappa':>8}{'keeps good':>12}{'catches bad':>13}"
    )
    for name in ("judge_naive", "judge_rubric"):
        a = calibrate(client, name)
        print(
            f"{name:<16}{a.n:>4}{a.raw:>8.0%}{a.kappa:>8.2f}"
            f"{a.true_pass_rate:>12.0%}{a.true_fail_rate:>13.0%}"
        )


def show_power() -> None:
    print("Cases needed to detect a drop (paired, 80% power, alpha 0.05)\n")
    print(f"{'true drop':<12}{'10% of cases flip':>20}{'20% flip':>12}")
    for drop in (0.10, 0.05, 0.03, 0.02, 0.01):
        print(f"{drop:<12.0%}{cases_needed(drop, 0.10):>20,}{cases_needed(drop, 0.20):>12,}")


def main() -> int:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawTextHelpFormatter
    )
    parser.add_argument("--candidate", default="v2")
    parser.add_argument("--baseline", default="v1")
    parser.add_argument(
        "--trials", type=int, default=1, help="runs per case; use 3+ on real models"
    )
    parser.add_argument("--report", type=Path)
    parser.add_argument("--calibrate", action="store_true")
    parser.add_argument("--power", action="store_true")
    args = parser.parse_args()

    if args.power:
        show_power()
        return 0
    judge_client = ChatClient(judge_model)
    if args.calibrate:
        show_calibration(judge_client)
        return 0

    model = ChatClient(triage_model)
    cases, rubric = load_golden(), load_prompt("judge_rubric")
    runs = [
        run_suite(cases, load_prompt(name), model, judge_client, rubric, trials=args.trials)
        for name in (args.baseline, args.candidate)
    ]
    decision = decide(*runs, calibrate(judge_client, "judge_rubric"))
    report = render(decision, baseline=args.baseline, candidate=args.candidate, mode=model.mode)
    print(report)
    if args.report:
        args.report.write_text(report, encoding="utf-8")
    return decision.exit_code


if __name__ == "__main__":
    sys.exit(main())
