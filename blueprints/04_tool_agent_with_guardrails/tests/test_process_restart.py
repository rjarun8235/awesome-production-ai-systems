"""A real restart: separate processes, one of them killed in the middle of a refund.

The other crash tests raise an exception and reuse one Python object as the payment system. Here
the only things that survive are two SQLite files: the agent's checkpoints and the mock ledger.
"""

from __future__ import annotations

import sqlite3
import subprocess
import sys
from pathlib import Path

import pytest

WORKER = Path(__file__).with_name("restart_worker.py")


def worker(folder: Path, *args: str) -> str:
    done = subprocess.run(  # noqa: S603 (this interpreter, a file in this folder)
        [sys.executable, str(WORKER), str(folder), *args],
        capture_output=True,
        text=True,
        timeout=60,
    )
    assert done.returncode == 0, done.stderr
    return done.stdout.strip()


@pytest.mark.parametrize("moment", ["before", "after"])
def test_a_killed_process_resumes_and_pays_once(tmp_path, moment):
    assert worker(tmp_path, "start") == "waiting_for_approval"

    command = [sys.executable, str(WORKER), str(tmp_path), "approve", "--hang-at", moment]
    with subprocess.Popen(command, stdout=subprocess.PIPE, text=True) as process:  # noqa: S603
        try:
            assert process.stdout.readline().strip() == f"hanging {moment}"
        finally:
            process.kill()
    assert process.returncode != 0

    def rows(sql: str) -> list[tuple]:
        db = sqlite3.connect(tmp_path / "ledger.db")
        try:
            return db.execute(sql).fetchall()
        finally:
            db.close()

    assert len(rows("SELECT * FROM refunds")) == (moment == "after"), "killed at the wrong moment"

    assert worker(tmp_path, "resume") == "done"
    assert rows("SELECT usd FROM refunds") == [(900.0,)]
    # The second process really asked again, with the same key. The ledger refused to pay twice.
    attempts = rows("SELECT key FROM attempts")
    assert len(attempts) == 2 and len(set(attempts)) == 1
    # And a later restart has nothing left to do.
    assert worker(tmp_path, "resume") == "done"
    assert len(rows("SELECT key FROM attempts")) == 2
