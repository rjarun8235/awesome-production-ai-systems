# 11. Edge and Local Inference

Run models on your own GPUs, laptops or devices, and know before you buy whether they will fit, keep up and pay off. The usual mistake is sizing for the weights and forgetting the KV cache.

## 1. Bottom Line (30-Second Summary)

**Use it when**

- Data may not leave your network, device or country.
- You have steady load that keeps a GPU above roughly 40–50% utilization all day.
- The network is unreliable, or the round trip alone breaks the latency budget.

**Do not use it when**

- Traffic is bursty or small. An idle H100 at $4.40 per hour costs about $3,200 per month.
- You need frontier quality on open-ended tasks.
- Nobody on the team can debug a CUDA out-of-memory error at 3 AM.

**The one thing to remember:** weights decide whether the model loads. KV cache decides how many users it serves.

## 2. Reference Architecture

```mermaid
flowchart TD
    C[Clients] --> GW[Gateway]
    GW --> ADM{KV budget available?}
    ADM -->|no| Q[[Short bounded queue]]
    Q -.->|wait over limit| API[Hosted API fallback]
    ADM -->|yes| LB[Prefix-aware load balancer]
    Q --> LB
    LB --> V1[vLLM replica 1]
    LB --> V2[vLLM replica 2]
    subgraph Inside each replica
        SCH[Continuous batching scheduler] --> PRE[Prefill]
        PRE --> DEC[Decode]
        DEC --> KV[(Paged KV cache)]
        KV -->|full: preempt newest| SCH
    end
    V1 --> SCH
    V2 --> MET[(Queue depth, KV use, tokens/s)]
    V1 --> MET
    MET --> SCALE[Autoscaler on queue depth and KV use]
    SCALE -.->|cold start 3–10 min| V2
    REG[(Model registry: pinned hash)] --> V1
    REG --> V2
    DEV[Laptop or edge device: Ollama or llama.cpp] -.->|online and allowed| GW
```

**The memory formula**

```text
weights   = parameters × bytes per parameter
KV/token  = 2 × layers × KV heads × head dimension × bytes
capacity  = (GPU memory × 0.9 − weights − overhead) ÷ KV/token
```

For Llama 3.1 8B: `2 × 32 × 8 × 128 × 2 bytes = 128 KiB` per token, so one full 8K sequence needs 1 GiB. For 70B it is 320 KiB per token.

**Decisions the diagram encodes**

1. **Admission on KV memory, not on request count.** Ten long documents and a hundred short chats are different loads.
2. **Send the same prefix to the same replica.** Round robin destroys prefix-cache hits.
3. **Scale on queue depth and KV use.** GPU utilization reads near 100% with one user.
4. **Keep an API fallback, if your data rules allow it.** A cold replica takes minutes.

**Choosing the server.** Use vLLM or a similar engine for shared traffic: paged KV memory ([PagedAttention](https://arxiv.org/abs/2309.06180)) and continuous batching, which gave up to 23 times the throughput of static batching in one benchmark ([Anyscale](https://www.anyscale.com/blog/continuous-batching-llm-inference)). Use Ollama or llama.cpp for one user, laptops and edge devices.

**Quantization.** An ACL 2025 study found FP8 close to lossless, INT8 with 1–3% loss, and INT4 competitive, with a cost per query 2–3 times lower for 8B and 70B models ([Kurtic et al.](https://aclanthology.org/2025.acl-long.1304.pdf)). Test on your own task: averages hide losses in long context, rare languages and exact formats.

## 3. Production Numbers & Budget Table

**How many full 8K sequences fit** (simulated with `python main.py gpu` in [blueprint 05](../../blueprints/05_cost_latency_simulator/README.md); real requests are shorter, so real concurrency is higher):

| Model | GPU | Precision | Full 8K sequences |
|---|---|---|---|
| Llama 3.1 8B | L4, 24 GB | FP16 | 3 |
| Llama 3.1 8B | L4, 24 GB | INT8 | 10 |
| Llama 3.1 8B | L4, 24 GB | INT4 | 14 |
| Llama 3.1 8B | H100, 80 GB | FP16 | 50 |
| Llama 3.1 70B | 1 × H100 | INT4 | 12 |
| Llama 3.1 70B | 2 × H100 | INT8 | 25 |

| Metric | p50 | p95 | Basis |
|---|---|---|---|
| First token, 8B on H100, 2K prompt | 80 ms | 300 ms | Planning estimate: under 70% load |
| Decode speed per user, 8B on H100, 32 users | 60 tokens/s | 35 tokens/s | Planning estimate: p95 is the slower tail. Benchmark before you commit |
| Decode speed, 8B INT4 on a recent laptop | 30 tokens/s | 15 tokens/s | Planning estimate: falls when the device heats up |
| Cold start | 3 min | 10 min | Planning estimate: image pull and weights dominate |

| Budget item | Value | Basis |
|---|---|---|
| GPU per hour | H100 $4.40, H200 $4.85, A100 $2.07, L40S $1.49, L4 $0.79 | Cited: [GPU price index](https://gpurentalprices.com/gpu-price-index/2026-12), 24 December 2026, SXM cards where they exist. The cheapest H100 listing was $2.99 |
| Cost per 1M output tokens, H100 | $0.49 at 2,500 tokens/s, $4.89 at 250 tokens/s | Derived: price ÷ tokens per hour. Throughput decides, not the GPU |
| Cost per 1K chat requests at 300 tokens out | $0.15 at 2,500 tokens/s, against $0.27 on a small hosted model | Planning estimate: hosted price includes 1,000 fresh and 1,500 cached input tokens. The GPU figure ignores prefill time, redundancy and people |
| Minimum production footprint | 2 replicas in 2 zones: about $6,400 per month on H100 | Derived: 2 × $4.40 × 730 hours |
| Failure budget | 99.5% without an API fallback, 99.9% with one | Planning estimate |
| First bottleneck | KV cache memory, then prefill compute for long prompts | Simulated: see the table above |

## 4. Top 5 Production Failure Modes & Mitigations

| Failure Mode | Symptom | Root Cause | Concrete Fix |
|---|---|---|---|
| Out of memory only under load | Works in tests, crashes at 20 users | Sized for weights, no KV budget, maximum context left at the default | Set `--max-model-len` and `--max-num-seqs` from the formula, `--gpu-memory-utilization 0.9`, load test at the p99 prompt length |
| Preemption thrashing | Throughput drops while the GPU is busy, p95 triples | KV cache full, so requests are evicted and recomputed | Admission control on KV use above 90%, alert on the preemption counter, shorter output caps |
| Long prompts freeze everyone | Streams stutter when one user uploads a document | Prefill of a long prompt blocks decode for the whole batch | Chunked prefill, a separate pool for long prompts, disaggregated prefill at larger scale ([DistServe](https://arxiv.org/pdf/2401.09670)) |
| Quantized model fails quietly | Average score unchanged, one language or JSON format breaks | Tested on public benchmarks and not on the task | Run the eval gate per slice against the FP16 version, keep sensitive layers in higher precision |
| Wrong chat template | Rambling, ignored system prompt, never-ending output | The server applies a different template or stop token than the model was trained with | Pin the tokenizer with the weights by hash, golden test that compares the rendered prompt byte for byte |

## 5. Implementation Checklist

- [ ] KV memory calculated for the p99 context length, not for the average
- [ ] Load test with your real prompt and output lengths, at 1.5 times peak
- [ ] First token, inter-token latency, queue depth, KV use and preemptions on one dashboard
- [ ] Quantized version passed the same eval slices as the original
- [ ] Weights, tokenizer and chat template pinned by hash and stored in your own registry
- [ ] Model licence reviewed for your use, including size limits and naming rules
- [ ] Two replicas, and a tested procedure for losing one at peak
- [ ] Cold start measured, with a warm spare or an API fallback covering that time
- [ ] Cost per successful request compared with the hosted price at real utilization
- [ ] For devices: update channel, rollback, thermal test of 15 minutes, and behaviour when offline

## 6. Staff / Principal Interview Traps

### Trap 1: "Will a 70B model fit on one 80 GB H100?"

**Sounds right:** "In INT8 it is 70 GB, so yes."

**High-bar answer:** The weights alone take 66 GiB. With 10% of the card held back and runtime overhead, nothing is left for KV cache, and one full 8K sequence needs 2.5 GiB. Our calculator returns zero sequences. Even if you squeeze it in, it serves almost nobody. The real question is how many concurrent tokens I need. INT4 leaves room for about 12 full sequences. INT8 on two GPUs gives about 25. Then I would ask for the real distribution of prompt lengths, because most requests are far shorter. And I would ask whether we need 70B at all, or whether a tuned 8B passes the same eval.

### Trap 2: "Self-hosting is cheaper than the API at our volume. Agree?"

**Sounds right:** Comparing GPU price per hour with token price at maximum throughput.

**High-bar answer:** Benchmark throughput is the best case. I use average utilization over 24 hours, and most business traffic is at 20–30%. Then I add the second replica, the staging environment, idle capacity for peaks, and at least part of an engineer with on-call duty. I compare with the right alternative too: not the frontier model, but the small hosted model that has the same quality as our open one. At $0.10 per million input tokens that is hard to beat on price. My reasons to self-host are usually data residency, latency control or a fine-tuned model. If cost is the reason, I want to see steady load, or batch work filling the nights.

### Trap 3: "Speculative decoding gives 2–3 times the speed. Turn it on?"

**Sounds right:** "Yes, output is identical and it is faster."

**High-bar answer:** It depends on load. A draft model proposes tokens and the large model verifies several in one pass, which uses compute that is idle at low batch sizes. The vLLM team reports 2–3 times lower latency in favourable settings ([vLLM](https://docs.vllm.ai/en/latest/features/speculative_decoding/speculators/)). At high batch sizes the GPU is already busy, and rejected drafts become waste, so throughput can fall. The gain also depends on the acceptance rate: high for code and structured text, lower for creative text. I would turn it on for low-concurrency, latency-sensitive routes, watch acceptance rate, and measure at peak load before making it the default.

## 7. Runnable Blueprint Link

[`blueprints/05_cost_latency_simulator`](../../blueprints/05_cost_latency_simulator/README.md) includes the GPU memory and unit cost calculator: `python main.py gpu --model llama-3.1-8b --gpu L4 --weight-bytes 1`. The other blueprints also run against a local model: start Ollama and set `LLM_MODE=ollama`. The gateway reads its providers from a config file instead.

## Further Reading

- [vLLM](https://github.com/vllm-project/vllm): the reference open-source serving engine.
- [Efficient Memory Management for LLM Serving with PagedAttention](https://arxiv.org/abs/2309.06180): why KV memory is the constraint.
- [Demystifying LLM inference memory](https://billionars.substack.com/p/demystifying-llm-inference-memory): the same arithmetic, step by step.
- [vllm-fit](https://github.com/jranaraki/vllm-fit) and [llm-infra-planner](https://github.com/kkpkishan/llm-infra-planner): sizing tools to cross-check our calculator.
- [Ollama on GKE with GPU sharing, Google Cloud](https://cloud.google.com/blog/topics/developers-practitioners/cost-effective-ai-with-ollama-gke-gpu-sharing-and-vcluster): isolated teams sharing the same GPU nodes.
- [TurboQuant, Google Research](https://research.google/blog/turboquant-redefining-ai-efficiency-with-extreme-compression): where KV cache compression is heading.
