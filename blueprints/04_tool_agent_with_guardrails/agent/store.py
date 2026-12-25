"""SQLite checkpoints and an effects table. A killed process resumes without repeating work."""

from __future__ import annotations

import json
import sqlite3
import threading
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any

from .llm import Message

ACTIVE = "running"
WAITING = "waiting_for_approval"


@dataclass
class Run:
    id: str
    status: str = ACTIVE  # running, waiting_for_approval, done or stopped
    messages: list[Message] = field(default_factory=list)
    steps: int = 0
    tokens: int = 0
    active_seconds: float = 0.0  # time spent working, not time spent waiting for a human
    repairs: int = 0
    untrusted: bool = False
    sensitive: bool = False
    call_counts: dict[str, int] = field(default_factory=dict)
    pending: dict[str, Any] | None = None  # the exact action that runs next
    answer: str | None = None
    stop_reason: str | None = None


class RunStore:
    def __init__(self, path: Path | str = ":memory:"):
        self._db = sqlite3.connect(path, check_same_thread=False, isolation_level=None)
        self._lock = threading.Lock()
        with self._lock:
            self._db.execute("PRAGMA journal_mode=WAL")
            self._db.execute("CREATE TABLE IF NOT EXISTS runs (id TEXT PRIMARY KEY, state TEXT)")
            self._db.execute(
                "CREATE TABLE IF NOT EXISTS effects "
                "(key TEXT PRIMARY KEY, status TEXT NOT NULL, result TEXT)"
            )
            self._db.execute(
                "CREATE TABLE IF NOT EXISTS audit "
                "(at TEXT DEFAULT CURRENT_TIMESTAMP, run_id TEXT, event TEXT, detail TEXT)"
            )

    def save(self, run: Run) -> None:
        with self._lock:
            self._db.execute(
                "INSERT INTO runs VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET state=excluded.state",
                (run.id, json.dumps(asdict(run))),
            )

    def load(self, run_id: str) -> Run:
        with self._lock:
            row = self._db.execute("SELECT state FROM runs WHERE id=?", (run_id,)).fetchone()
        if row is None:
            raise KeyError(f"unknown run {run_id}")
        return Run(**json.loads(row[0]))

    def claim_effect(self, key: str) -> tuple[str, str | None]:
        """Atomically claim a side effect. Returns (status, stored result).

        new: this caller owns it. done: it already happened. started: someone began and never
        finished, so nobody knows whether the refund went out.
        """
        with self._lock:
            inserted = self._db.execute(
                "INSERT OR IGNORE INTO effects VALUES (?, 'started', NULL)", (key,)
            ).rowcount
            if inserted:
                return "new", None
            return self._db.execute(
                "SELECT status, result FROM effects WHERE key=?", (key,)
            ).fetchone()

    def finish_effect(self, key: str, result: str) -> None:
        with self._lock:
            self._db.execute(
                "UPDATE effects SET status='done', result=? WHERE key=?", (result, key)
            )

    def release_effect(self, key: str) -> None:
        """Only for failures where the tool is certain that nothing happened."""
        with self._lock:
            self._db.execute("DELETE FROM effects WHERE key=? AND status='started'", (key,))

    def audit(self, run_id: str, event: str, detail: str = "") -> None:
        with self._lock:
            self._db.execute(
                "INSERT INTO audit (run_id, event, detail) VALUES (?, ?, ?)",
                (run_id, event, detail),
            )

    def audit_trail(self, run_id: str) -> list[tuple[str, str]]:
        with self._lock:
            return self._db.execute(
                "SELECT event, detail FROM audit WHERE run_id=? ORDER BY rowid", (run_id,)
            ).fetchall()
