"""One agent process for test_process_restart.py. The test kills it in the middle of a refund.

The payment ledger is a mock, but it is a SQLite file, so it outlives the process the way a real
payment API would. Nothing is shared between two workers except the files in FOLDER.

    python restart_worker.py FOLDER start
    python restart_worker.py FOLDER approve [--hang-at before|after]
    python restart_worker.py FOLDER resume
"""

from __future__ import annotations

import argparse
import sqlite3
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parents[1]))

from agent import Agent, RunStore
from agent.llm import ChatClient
from agent.scripted import REFUND_LARGE
from agent.shop import Shop

RUN_ID = "refund-1"


class DurableShop(Shop):
    def __init__(self, path: Path, hang_at: str | None):
        super().__init__()
        self._hang_at = hang_at
        self._path = path
        with sqlite3.connect(path) as db:
            db.execute("CREATE TABLE IF NOT EXISTS attempts (key TEXT)")
            db.execute("CREATE TABLE IF NOT EXISTS refunds (key TEXT PRIMARY KEY, usd REAL)")

    def _hang(self, where: str) -> None:
        if self._hang_at == where:
            print(f"hanging {where}", flush=True)  # the test kills this process now
            time.sleep(60)

    def issue_refund(self, args, *, idempotency_key: str) -> dict:
        with sqlite3.connect(self._path) as db:
            db.execute("INSERT INTO attempts VALUES (?)", (idempotency_key,))
        self._hang("before")
        with sqlite3.connect(self._path) as db:
            db.execute(
                "INSERT OR IGNORE INTO refunds VALUES (?, ?)", (idempotency_key, args.amount_usd)
            )
        self._hang("after")
        return {"refunded_usd": args.amount_usd, "order_id": args.order_id}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("folder", type=Path)
    parser.add_argument("action", choices=["start", "approve", "resume"])
    parser.add_argument("--hang-at", choices=["before", "after"])
    args = parser.parse_args()

    shop = DurableShop(args.folder / "ledger.db", args.hang_at)
    store = RunStore(args.folder / "runs.db")
    agent = Agent(shop.registry(), ChatClient(REFUND_LARGE, mode="mock"), store)
    if args.action == "start":
        run = agent.start("Refund A-1002 in full", run_id=RUN_ID)
    elif args.action == "approve":
        digest = store.load(RUN_ID).pending["digest"]
        run = agent.decide(RUN_ID, digest, approve=True, by="test")
    else:
        run = agent.resume(RUN_ID)
    print(run.status, flush=True)


if __name__ == "__main__":
    main()
