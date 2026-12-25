# 05. Cost and Latency Simulator

Answers four questions before you write the feature: what does it cost per 1,000 requests, which lever matters, where does p95 collapse under load, and does the model fit on that GPU. Standard library only. Pattern guides: [Latency and Cost Engineering](../../docs/09-latency-and-cost-engineering/README.md) and [Edge and Local Inference](../../docs/11-edge-and-local-inference/README.md).

## Run it

```bash
cd blueprints/05_cost_latency_simulator
pip install -r requirements.txt
python main.py          # every preset: cost per 1K requests, p50, p95
```

```bash
python main.py levers --preset rag      # what each optimization saves
python main.py levers --preset agent --steps 16
python main.py queue                    # what utilization does to p95
python main.py gpu --model llama-3.1-8b --gpu L4 --weight-bytes 1
python -m pytest
```

## What is calculated and what is assumed

| Input | Source |
|---|---|
| Token prices | Provider list prices in [`data/pricing.json`](data/pricing.json), each with its URL and the snapshot date. Some providers charge more for every token once a prompt passes a limit (272,000 tokens at OpenAI, 100,000 for Claude Haiku 5.5). The simulator applies that per model call |
| Token counts and steps per preset | Planning estimates in [`data/workloads.json`](data/workloads.json). Replace them with your traces |
| Time to first token, tokens per second, tool latency | Planning estimates in the same file. First-token time does not grow with prompt length, so very long prompts will be slower than shown |
| Cost arithmetic | Exact, covered by tests |
| p50 and p95 | Monte Carlo over log-normal distributions with a fixed seed |

Figures from this blueprint are labelled *Simulated* in the guides. No model was called to produce them, and the output is only as good as the token counts. Export a week of traces, take the median and the p95 of input, cached input, output and steps, and put those in.

## Ideas worth stealing

- **Agents re-send their history.** Step *n* pays for everything steps 1 to *n − 1* produced, so cost grows roughly with the square of step count until prompt caching flattens it.
- **Cost per request is not a constant.** Rerank calls and cache writes are priced separately from tokens.
- **Queueing is non-linear.** The `queue` command shows p95 wait staying near zero at moderate load and exploding near saturation.
- **KV cache, not weights, decides concurrency.** The `gpu` command shows how many full-length sequences are left after the weights load.

## Keeping it current

Prices change monthly. Edit `data/pricing.json`, update `snapshot_date`, run `pytest`. The [Pattern Explorer](../../site/) reads the same file, and `data/parity_fixtures.json` keeps its JavaScript cost model in agreement with this one.
