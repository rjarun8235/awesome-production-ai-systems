"""Blueprints are self-contained, so three of them carry a copy of llm.py. Keep the copies equal."""

from __future__ import annotations

import hashlib
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def main() -> int:
    copies = sorted((ROOT / "blueprints").glob("*/*/llm.py"))
    digests = {
        p: hashlib.sha256(p.read_bytes().replace(b"\r\n", b"\n")).hexdigest() for p in copies
    }
    for path, digest in digests.items():
        print(f"{digest[:12]}  {path.relative_to(ROOT).as_posix()}")
    if len(copies) < 3 or len(set(digests.values())) != 1:
        print("llm.py copies differ or are missing. Copy one version into every blueprint.")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
