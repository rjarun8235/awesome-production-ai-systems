"""GPU memory math: will it fit, and how many conversations fit beside it?"""

from __future__ import annotations

from dataclasses import dataclass

GIB = 1024**3


@dataclass(frozen=True)
class ModelShape:
    """The five numbers from ``config.json`` that decide KV cache size."""

    name: str
    params_billion: float
    layers: int
    kv_heads: int  # num_key_value_heads, not num_attention_heads
    head_dim: int


MODEL_SHAPES = {
    "llama-3.1-8b": ModelShape("llama-3.1-8b", 8.03, 32, 8, 128),
    "llama-3.1-70b": ModelShape("llama-3.1-70b", 70.6, 80, 8, 128),
}


def kv_bytes_per_token(model: ModelShape, kv_bytes: float = 2.0) -> float:
    """2 (key and value) x layers x KV heads x head dimension x bytes per value."""
    return 2 * model.layers * model.kv_heads * model.head_dim * kv_bytes


@dataclass(frozen=True)
class GpuPlan:
    weights_gib: float
    kv_budget_gib: float
    kv_tokens: int
    max_full_context_sequences: int
    fits: bool


def plan_gpu(
    model: ModelShape,
    *,
    gpu_memory_gb: float,
    gpus: int = 1,
    weight_bytes: float = 2.0,
    context_tokens: int = 8192,
    kv_bytes: float = 2.0,
    memory_utilization: float = 0.90,
    overhead_gib: float = 2.0,
) -> GpuPlan:
    """Estimate how many worst-case sequences fit in GPU memory at once.

    ``memory_utilization`` mirrors vLLM's ``--gpu-memory-utilization``. ``overhead_gib`` covers
    activations, the CUDA context and fragmentation per GPU. GPU sizes are decimal GB on data
    sheets and are converted here, a 7% difference that has caused more than one OOM.
    """
    usable_gib = gpus * (gpu_memory_gb * 1e9 / GIB * memory_utilization - overhead_gib)
    weights_gib = model.params_billion * 1e9 * weight_bytes / GIB
    kv_budget_gib = max(0.0, usable_gib - weights_gib)
    kv_tokens = int(kv_budget_gib * GIB / kv_bytes_per_token(model, kv_bytes))
    sequences = kv_tokens // context_tokens
    return GpuPlan(
        weights_gib=weights_gib,
        kv_budget_gib=kv_budget_gib,
        kv_tokens=kv_tokens,
        max_full_context_sequences=sequences,
        fits=sequences >= 1,
    )


def usd_per_million_tokens(usd_per_hour: float, tokens_per_second: float) -> float:
    """Self-hosted unit cost at a sustained aggregate throughput."""
    if tokens_per_second <= 0:
        raise ValueError("tokens_per_second must be positive")
    return usd_per_hour / (tokens_per_second * 3600) * 1e6
