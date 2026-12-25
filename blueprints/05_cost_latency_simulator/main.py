"""Cost and latency simulator CLI. Runs offline with no API key.

python main.py                     # every preset, cost and latency
python main.py levers --preset agent
python main.py queue               # what utilization does to p95
python main.py gpu --model llama-3.1-8b --gpu L4 --weight-bytes 1
"""

from __future__ import annotations

import argparse
import json
from dataclasses import asdict

from cost_sim import (
    Workload,
    cost_per_1k,
    load_pricing,
    load_workloads,
    plan_gpu,
    simulate_latency,
    simulate_queue,
)
from cost_sim.cost import DATA_DIR, levers
from cost_sim.gpu import MODEL_SHAPES, kv_bytes_per_token, usd_per_million_tokens


def cmd_presets(_: argparse.Namespace) -> None:
    pricing = load_pricing()
    print(
        f"Prices: list prices, snapshot {pricing['snapshot_date']}. Latency: planning estimates.\n"
    )
    print(
        f"{'preset':<16}{'model':<16}{'in tok':>9}{'out tok':>9}{'$/1K req':>10}{'p50':>9}{'p95':>9}"
    )
    for name, preset in load_workloads()["presets"].items():
        workload = Workload.from_preset(preset)
        cost = cost_per_1k(workload, pricing)
        latency = simulate_latency(workload)
        print(
            f"{name:<16}{workload.model:<16}{cost.input_tokens_per_request:>9,.0f}"
            f"{cost.output_tokens_per_request:>9,.0f}{cost.total_usd:>10.2f}"
            f"{latency.p50_ms / 1000:>8.1f}s{latency.p95_ms / 1000:>8.1f}s"
        )


def cmd_levers(args: argparse.Namespace) -> None:
    overrides = {"steps": args.steps} if args.steps else {}
    workload = Workload.from_preset(load_workloads()["presets"][args.preset], **overrides)
    rows = levers(workload)
    baseline = rows[0][1]
    print(
        f"Preset '{args.preset}' on {workload.model}, {workload.steps} model call(s) per request\n"
    )
    print(f"{'lever':<44}{'$/1K req':>10}{'change':>9}")
    for name, usd in rows:
        print(f"{name:<44}{usd:>10.2f}{(usd / baseline - 1) * 100:>+8.0f}%")


def cmd_queue(args: argparse.Namespace) -> None:
    print(
        f"{args.slots} concurrent slots, service time p50 {args.p50:.0f} ms, p95 {args.p95:.0f} ms\n"
    )
    print(f"{'req/s':>7}{'utilization':>13}{'wait p50':>11}{'wait p95':>11}{'total p95':>12}")
    for rps in args.rps:
        r = simulate_queue(
            requests_per_second=rps,
            slots=args.slots,
            service_p50_ms=args.p50,
            service_p95_ms=args.p95,
        )
        print(
            f"{rps:>7.1f}{r.utilization:>12.0%}{r.wait_p50_ms:>9,.0f}ms"
            f"{r.wait_p95_ms:>9,.0f}ms{r.total_p95_ms:>10,.0f}ms"
        )


def cmd_gpu(args: argparse.Namespace) -> None:
    model = MODEL_SHAPES[args.model]
    gpu = load_pricing()["gpus"][args.gpu]
    plan = plan_gpu(
        model,
        gpu_memory_gb=gpu["memory_gb"],
        gpus=args.gpus,
        weight_bytes=args.weight_bytes,
        context_tokens=args.context,
    )
    print(f"{model.name} on {args.gpus} x {args.gpu} ({gpu['memory_gb']} GB each)")
    print(
        f"  Weights                    {plan.weights_gib:7.1f} GiB at {args.weight_bytes} bytes/param"
    )
    print(f"  KV cache per token         {kv_bytes_per_token(model) / 1024:7.0f} KiB")
    print(f"  KV budget                  {plan.kv_budget_gib:7.1f} GiB = {plan.kv_tokens:,} tokens")
    print(f"  Full {args.context}-token sequences  {plan.max_full_context_sequences:5d}")
    if not plan.fits:
        print("  Does not fit. Quantize, shorten the context, or add a GPU.")
    if args.throughput:
        unit = usd_per_million_tokens(gpu["usd_per_hour"] * args.gpus, args.throughput)
        print(f"  Unit cost at {args.throughput:.0f} tok/s   ${unit:.2f} per 1M output tokens")


def cmd_fixtures(_: argparse.Namespace) -> None:
    """Regenerate the fixtures that keep the web calculator in step with this model."""
    presets = load_workloads()["presets"]
    cases = {name: Workload.from_preset(p) for name, p in presets.items()}
    cases["rag_semantic_cache"] = Workload.from_preset(presets["rag"], semantic_cache_hit_rate=0.3)
    cases["agent_no_prompt_cache"] = Workload.from_preset(
        presets["agent"], prompt_cache_hit_rate=0.0
    )
    cases["chat_cascade"] = Workload.from_preset(
        presets["chat"], model="gpt-6.2-sol", cascade_model="gpt-6-luna", escalation_rate=0.25
    )
    # One call above the long-context limit, and an agent run that crosses it on the way.
    cases["long_context_call"] = Workload(
        model="gpt-6.1-terra", prefix_tokens=0, fresh_tokens=300_000, output_tokens=1_000
    )
    cases["long_context_agent"] = Workload.from_preset(
        presets["agent"], prefix_tokens=200_000, growth_tokens=12_000
    )
    out = {
        name: {
            "workload": asdict(w),
            "cost": asdict(cost_per_1k(w)),
            "latency": asdict(simulate_latency(w, samples=500, seed=7)),
        }
        for name, w in cases.items()
    }
    path = DATA_DIR / "parity_fixtures.json"
    path.write_text(json.dumps(out, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote {len(out)} cases to {path.name}")


def main() -> None:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawTextHelpFormatter
    )
    parser.set_defaults(func=cmd_presets)
    sub = parser.add_subparsers()

    p = sub.add_parser("levers", help="cost after each optimization on its own")
    p.add_argument("--preset", default="rag", choices=sorted(load_workloads()["presets"]))
    p.add_argument("--steps", type=int, help="override the number of model calls per request")
    p.set_defaults(func=cmd_levers)

    p = sub.add_parser("queue", help="utilization against tail latency")
    p.add_argument("--slots", type=int, default=16)
    p.add_argument("--p50", type=float, default=3000)
    p.add_argument("--p95", type=float, default=8000)
    p.add_argument("--rps", type=float, nargs="+", default=[2, 3, 3.5, 4, 4.3])
    p.set_defaults(func=cmd_queue)

    p = sub.add_parser("gpu", help="memory fit and unit cost")
    p.add_argument("--model", default="llama-3.1-8b", choices=sorted(MODEL_SHAPES))
    p.add_argument("--gpu", default="L4", choices=sorted(load_pricing()["gpus"]))
    p.add_argument("--gpus", type=int, default=1)
    p.add_argument("--weight-bytes", type=float, default=2.0, help="2 = FP16, 1 = INT8, 0.5 = INT4")
    p.add_argument("--context", type=int, default=8192)
    p.add_argument("--throughput", type=float, default=0, help="measured aggregate tokens/s")
    p.set_defaults(func=cmd_gpu)

    p = sub.add_parser("fixtures", help="regenerate parity fixtures for the web calculator")
    p.set_defaults(func=cmd_fixtures)

    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
