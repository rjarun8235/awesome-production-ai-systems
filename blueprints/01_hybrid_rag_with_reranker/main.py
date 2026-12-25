"""Hybrid RAG demo. Runs offline with no API key.

python main.py                       # five questions that exercise each production behaviour
python main.py --eval                # retrieval ablation and abstention on the golden set
python main.py "Your question here"
"""

from __future__ import annotations

import argparse
from pathlib import Path

from hybrid_rag import HybridIndex, RagPipeline, default_embedder, default_reranker, load_corpus
from hybrid_rag.evaluate import abstention, load_golden, recall_ablation

DATA = Path(__file__).parent / "data"

DEMO = [
    ("Exact identifier", "What does ERR-4013 mean?", ("public",)),
    (
        "Paraphrase, superseded policy hidden",
        "Can I get my money back on a yearly plan?",
        ("public",),
    ),
    ("Unanswerable", "Do you support on-premise deployment on mainframes?", ("public",)),
    ("No access", "When is the E6 base range reviewed?", ("public",)),
    ("Same question with access", "When is the E6 base range reviewed?", ("public", "hr")),
]


def build_pipeline() -> RagPipeline:
    index = HybridIndex(default_embedder())
    for doc in load_corpus(DATA / "corpus.jsonl"):
        index.upsert(doc)
    return RagPipeline(index, default_reranker())


def show(pipeline: RagPipeline, label: str, question: str, groups: tuple[str, ...]) -> None:
    answer = pipeline.ask(question, groups)
    print(f"\n[{label}]  groups={','.join(groups)}\nQ: {question}\nA: {answer.text}")
    for c in answer.citations:
        print(f"   [{c.number}] {c.chunk_id} (updated {c.updated_at})")
    for warning in answer.warnings:
        print(f"   ! {warning}")


def main() -> None:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawTextHelpFormatter
    )
    parser.add_argument("question", nargs="?")
    parser.add_argument("--eval", action="store_true")
    parser.add_argument("--k", type=int, default=1, help="cutoff for recall@k")
    args = parser.parse_args()
    pipeline = build_pipeline()
    print(
        f"LLM: {pipeline.llm.mode}   Reranker: {pipeline.reranker.name}   Chunks: {len(pipeline.index)}"
    )

    if args.eval:
        golden = load_golden(DATA / "golden.jsonl")
        table = recall_ablation(pipeline, golden, k=args.k)
        kinds = ["identifier", "paraphrase", "mixed", "all"]
        print(f"\nRecall@{args.k:<12}" + "".join(f"{k:>12}" for k in kinds))
        for stage, row in table.items():
            print(f"{stage:<20}" + "".join(f"{row[k]:>12.0%}" for k in kinds))
        print()
        for name, value in abstention(pipeline, golden).items():
            print(f"{name:<20}{value:>12.0%}")
        return

    if args.question:
        show(pipeline, "Ask", args.question, ("public",))
        return
    for label, question, groups in DEMO:
        show(pipeline, label, question, groups)


if __name__ == "__main__":
    main()
