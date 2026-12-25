"""Retrieval ablation and abstention check over the golden set."""

from __future__ import annotations

import json
from collections import defaultdict
from pathlib import Path

from .index import reciprocal_rank_fusion
from .pipeline import RagPipeline


def load_golden(path: Path) -> list[dict]:
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line]


def recall_ablation(
    pipeline: RagPipeline, golden: list[dict], k: int = 1
) -> dict[str, dict[str, float]]:
    """Recall@k for each retrieval stage, split by question kind.

    The split is the point. An average hides that keyword search fails on paraphrases and that
    dense search fails on identifiers.
    """
    index = pipeline.index
    hits: dict[str, dict[str, list[bool]]] = defaultdict(lambda: defaultdict(list))
    for case in golden:
        if not case["relevant"]:
            continue
        groups = frozenset(case["groups"])
        bm25 = index.search_bm25(case["question"], groups)
        dense = index.search_dense(case["question"], groups)
        stages = {
            "bm25": bm25,
            "dense": dense,
            "hybrid": reciprocal_rank_fusion([bm25, dense]),
            "hybrid+rerank": [c.id for c, _ in pipeline.retrieve(case["question"], groups)],
        }
        for stage, ids in stages.items():
            found = any(r in ids[:k] for r in case["relevant"])
            hits[stage][case["kind"]].append(found)
            hits[stage]["all"].append(found)
    return {
        stage: {kind: sum(v) / len(v) for kind, v in kinds.items()} for stage, kinds in hits.items()
    }


def abstention(pipeline: RagPipeline, golden: list[dict]) -> dict[str, float]:
    """How often we refuse when we should, and how often we refuse when we should not."""
    refused = {True: [], False: []}
    for case in golden:
        answer = pipeline.ask(case["question"], case["groups"])
        refused[not case["relevant"]].append(answer.abstained)
    return {
        "correct_abstention": sum(refused[True]) / len(refused[True]),
        "false_abstention": sum(refused[False]) / len(refused[False]),
    }
