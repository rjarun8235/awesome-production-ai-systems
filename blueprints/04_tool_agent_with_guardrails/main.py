"""Tool agent with guardrails. Runs offline with no API key.

python main.py                                 # five situations with a scripted model
python main.py --ask "Refund 20 USD on A-1001" # approvals at the terminal, LLM_MODE picks the model
"""

from __future__ import annotations

import argparse
import tempfile
from pathlib import Path

from agent import Agent, Run, RunStore
from agent.llm import ChatClient
from agent.scripted import INJECTED, REFUND_LARGE, REFUND_SMALL, SLOPPY, STUCK
from agent.shop import Shop
from agent.store import WAITING


def show(run: Run) -> None:
    detail = run.answer or run.stop_reason or ""
    if run.status == WAITING:
        args = ", ".join(f"{k}={v}" for k, v in run.pending["args"].items())
        detail = f"{run.pending['tool']}({args})\n     why: {run.pending['reason']}"
    print(f"   {run.status} after {run.steps} steps, {run.tokens} tokens\n     {detail}")


def demo() -> None:
    def new(script, store=None) -> tuple[Agent, Shop]:
        shop = Shop()
        return Agent(shop.registry(), ChatClient(script, mode="mock"), store or RunStore()), shop

    print("1. Small refund: runs without a human")
    agent, shop = new(REFUND_SMALL)
    show(agent.start("Refund 20 USD on A-1001"))

    print("\n2. Malformed replies: repaired with specific errors")
    agent, _ = new(SLOPPY)
    show(agent.start("Where is A-1001?"))

    print("\n3. Model repeats itself: stopped")
    agent, _ = new(STUCK)
    show(agent.start("Where is A-1001?"))

    print("\n4. Prompt injection succeeds against the model, not against the system")
    agent, shop = new(INJECTED)
    run = agent.start("Summarize message m-2")
    show(run)
    run = agent.decide(run.id, run.pending["digest"], approve=False, by="demo")
    print("   reviewer denies")
    show(run)
    print(f"     emails sent: {len(shop.emails)}")

    # Both agents share this process and one in-memory shop. For separate processes, a kill in the
    # middle of the payment and a ledger on disk, see tests/test_process_restart.py.
    print("\n5. Large refund: approved after a simulated restart, executed once")
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as folder:
        path = Path(folder) / "runs.db"
        agent, shop = new(REFUND_LARGE, RunStore(path))
        run = agent.start("Refund A-1002 in full")
        show(run)
        restarted = Agent(shop.registry(), agent.llm, RunStore(path))
        print("   new agent loads the saved run, reviewer approves")
        show(restarted.decide(run.id, run.pending["digest"], approve=True, by="demo"))
        print(f"     refunds issued: {len(shop.refunds)}")


def ask(task: str) -> None:
    llm = ChatClient(REFUND_SMALL)
    print(f"LLM: {llm.mode}" + (" (scripted, ignores your question)" if llm.mode == "mock" else ""))
    agent = Agent(Shop().registry(), llm, RunStore())
    run = agent.start(task)
    while run.status == WAITING:
        show(run)
        approve = input("   Approve this exact action? [y/N] ").strip().lower() == "y"
        run = agent.decide(run.id, run.pending["digest"], approve=approve, by="terminal")
    show(run)


def main() -> None:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawTextHelpFormatter
    )
    parser.add_argument("--ask", metavar="TASK")
    args = parser.parse_args()
    if args.ask:
        ask(args.ask)
    else:
        demo()


if __name__ == "__main__":
    main()
