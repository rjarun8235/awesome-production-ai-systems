"""Offline tests. The arithmetic is checked against numbers worked out by hand."""

import json
import math
from copy import deepcopy
from dataclasses import replace

import pytest
from cost_sim import (
    Workload,
    cost_per_1k,
    kv_bytes_per_token,
    load_pricing,
    load_workloads,
    plan_gpu,
    simulate_latency,
    simulate_queue,
)
from cost_sim.cost import DATA_DIR
from cost_sim.gpu import MODEL_SHAPES, usd_per_million_tokens
from cost_sim.latency import lognormal, mulberry32, percentile

PRICING = {
    "models": {
        "big": {
            "input": 1.0,
            "output": 5.0,
            "cached_input": 0.1,
            "cache_write_multiplier": 1.25,
            "tier": "mid",
        },
        "small": {
            "input": 0.1,
            "output": 0.5,
            "cached_input": 0.01,
            "cache_write_multiplier": 1.25,
            "tier": "small",
        },
    },
    "extras": {"rerank_per_1k_searches": {"usd": 2.0}},
}


def workload(**kw) -> Workload:
    return Workload(
        **{"model": "big", "prefix_tokens": 1000, "fresh_tokens": 500, "output_tokens": 200, **kw}
    )


def test_single_call_without_caching():
    # 1,500 x $1/M + 200 x $5/M = $0.0025 per request
    assert cost_per_1k(workload(), PRICING).total_usd == pytest.approx(2.5)


def test_prompt_cache_reads_are_discounted_and_misses_pay_the_write_premium():
    hit = cost_per_1k(workload(prompt_cache_hit_rate=1.0), PRICING)
    assert hit.input_usd == pytest.approx(1000 * 0.1 / 1000 + 0.5)
    rare = cost_per_1k(workload(prompt_cache_hit_rate=0.05), PRICING)
    off = cost_per_1k(workload(), PRICING)
    assert rare.input_usd > off.input_usd, "a cache that rarely hits must cost more than no cache"


def test_agent_input_grows_quadratically_with_steps():
    short = cost_per_1k(workload(steps=10, growth_tokens=1000), PRICING)
    long = cost_per_1k(workload(steps=20, growth_tokens=1000), PRICING)
    # 10 steps: 15,000 + 45,000. 20 steps: 30,000 + 190,000. Twice the steps, 3.7x the tokens.
    assert short.input_tokens_per_request == 60_000
    assert long.input_tokens_per_request == 220_000


def test_semantic_cache_scales_everything_including_rerank():
    base = cost_per_1k(workload(rerank=True), PRICING)
    cached = cost_per_1k(workload(rerank=True, semantic_cache_hit_rate=0.4), PRICING)
    assert cached.total_usd == pytest.approx(base.total_usd * 0.6)


def test_cascade_pays_for_both_models_on_escalation():
    cost = cost_per_1k(workload(cascade_model="small", escalation_rate=0.25), PRICING)
    assert cost.total_usd == pytest.approx(0.25 + 0.25 * 2.5)
    always = cost_per_1k(workload(cascade_model="small", escalation_rate=1.0), PRICING)
    assert always.total_usd > cost_per_1k(workload(), PRICING).total_usd


def test_long_prompts_pay_the_long_context_price_for_the_whole_call():
    long = Workload(
        model="gpt-6.1-terra", prefix_tokens=0, fresh_tokens=300_000, output_tokens=1_000
    )
    # 300,000 x $2/M + 1,000 x $7.50/M = $0.6075 per request
    assert cost_per_1k(long).total_usd == pytest.approx(607.50)
    # The limit itself is still the normal price: 272,000 x $1/M + 1,000 x $5/M.
    edge = replace(long, fresh_tokens=272_000)
    assert cost_per_1k(edge).total_usd == pytest.approx(277.00)
    # Cached tokens count towards the limit and are read at the long price: 0.10, not 0.05.
    cached = replace(long, prefix_tokens=290_000, fresh_tokens=10_000, prompt_cache_hit_rate=1.0)
    assert cost_per_1k(cached).input_usd == pytest.approx(29.0 + 20.0)


def test_an_agent_changes_price_at_the_call_that_crosses_the_limit():
    pricing = deepcopy(PRICING)
    pricing["models"]["big"]["long_context"] = {
        "above_input_tokens": 2_500,
        "input": 2.0,
        "output": 7.5,
        "cached_input": 0.2,
    }
    # Calls of 1,500, 2,500 and 3,500 tokens. Only the last one is above the limit.
    cost = cost_per_1k(workload(steps=3, growth_tokens=1000), pricing)
    assert cost.input_usd == pytest.approx(1.5 + 2.5 + 3.5 * 2)
    assert cost.output_usd == pytest.approx(1.0 + 1.0 + 1.5)


@pytest.mark.parametrize(
    "bad", [{"steps": 0}, {"retry_rate": 1.5}, {"prompt_cache_hit_rate": -0.1}]
)
def test_invalid_workloads_are_rejected(bad):
    with pytest.raises(ValueError):
        workload(**bad)


def test_lognormal_reproduces_the_percentiles_it_was_fitted_from():
    rand = mulberry32(1)
    values = sorted(lognormal(rand, 800, 2000) for _ in range(40_000))
    assert percentile(values, 0.50) == pytest.approx(800, rel=0.03)
    assert percentile(values, 0.95) == pytest.approx(2000, rel=0.03)


def test_simulation_is_deterministic_and_ordered():
    w = Workload.from_preset(load_workloads()["presets"]["rag"])
    a, b = simulate_latency(w, samples=800), simulate_latency(w, samples=800)
    assert a == b
    assert a.p50_ms < a.p95_ms < a.p99_ms
    assert a.first_token_p50_ms < a.p50_ms


def test_queue_wait_explodes_near_saturation():
    args = {"slots": 16, "service_p50_ms": 3000, "service_p95_ms": 8000}
    calm = simulate_queue(requests_per_second=2.0, **args)
    busy = simulate_queue(requests_per_second=4.3, **args)
    assert calm.utilization < 0.5 and calm.wait_p95_ms < 50
    assert busy.utilization > 0.9 and busy.wait_p95_ms > 2000


def test_kv_cache_math_for_llama_shapes():
    assert kv_bytes_per_token(MODEL_SHAPES["llama-3.1-8b"]) == 128 * 1024
    assert kv_bytes_per_token(MODEL_SHAPES["llama-3.1-70b"]) == 320 * 1024


def test_gpu_plan_flags_models_that_do_not_fit():
    big = MODEL_SHAPES["llama-3.1-70b"]
    assert not plan_gpu(big, gpu_memory_gb=80, weight_bytes=2.0).fits
    assert plan_gpu(big, gpu_memory_gb=80, gpus=2, weight_bytes=1.0).fits
    fp16 = plan_gpu(MODEL_SHAPES["llama-3.1-8b"], gpu_memory_gb=24)
    int8 = plan_gpu(MODEL_SHAPES["llama-3.1-8b"], gpu_memory_gb=24, weight_bytes=1.0)
    assert int8.max_full_context_sequences > 2 * fp16.max_full_context_sequences


def test_unit_cost_of_self_hosting():
    assert usd_per_million_tokens(3.6, 1000) == pytest.approx(1.0)
    with pytest.raises(ValueError):
        usd_per_million_tokens(3.6, 0)


def test_every_price_has_a_source_and_every_preset_runs():
    pricing = load_pricing()
    for group in ("models", "gpus", "extras"):
        for name, row in pricing[group].items():
            assert row["source"].startswith("https://"), name
    for preset in load_workloads()["presets"].values():
        assert math.isfinite(cost_per_1k(Workload.from_preset(preset)).total_usd)


def test_parity_fixtures_are_current():
    """Fails when someone changes a price or a formula without running `main.py fixtures`."""
    fixtures = json.loads((DATA_DIR / "parity_fixtures.json").read_text(encoding="utf-8"))
    for name, case in fixtures.items():
        w = Workload(**case["workload"])
        assert cost_per_1k(w).total_usd == pytest.approx(case["cost"]["total_usd"]), name
        got = simulate_latency(w, samples=500, seed=7)
        assert got.p95_ms == pytest.approx(case["latency"]["p95_ms"]), name
