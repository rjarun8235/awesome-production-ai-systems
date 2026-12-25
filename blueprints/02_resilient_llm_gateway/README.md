# 02. Resilient LLM Gateway

An OpenAI-compatible gateway that keeps answering when a provider does not. FastAPI, about 1,300 lines with the drill, no database. Pattern guide: [LLM Gateway and Routing](../../docs/04-llm-gateway-and-routing/README.md).

## Run it

```bash
cd blueprints/02_resilient_llm_gateway
pip install -r requirements.txt
python main.py          # offline outage drill, no API key
```

The drill walks through nine situations and prints who served each one:

```text
step                              served by    cache      cost
2. Same request again             cache        exact      $0.000/1K
4. Different number: no reuse     alpha-smart  miss       $0.156/1K
5. 50 identical at once           1 provider call, 49 shared
7. Primary down, request 1        beta-smart   miss       $0.130/1K  after: alpha-smart: HTTP 503; alpha-smart: HTTP 503
7. Primary down, request 12       beta-smart   miss       $0.130/1K  after: alpha-smart: circuit open
8. Primary recovered (probe)      alpha-smart  miss       $0.084/1K
9. Budget exhausted               HTTP 402 budget_exceeded
```

Serve it and point any OpenAI SDK at `http://localhost:8080/v1`:

```bash
python main.py serve
curl -s localhost:8080/v1/chat/completions -H "Authorization: Bearer demo-key" \
  -H "Content-Type: application/json" \
  -d '{"model": "auto", "messages": [{"role": "user", "content": "ping"}]}'
python main.py bench    # overhead added by the gateway itself
python -m pytest
```

## Use real providers

```bash
export OPENAI_API_KEY=...
GATEWAY_CONFIG=config/openai-with-ollama-fallback.json python main.py serve
```

Providers, routes, tenants and prices live in one JSON file. Any OpenAI-compatible endpoint works. Keys are referenced by environment variable name and never stored in the file.

## Decisions worth copying

| Decision | Why | Where |
|---|---|---|
| The breaker opens on failure rate | A 60% brownout never produces five failures in a row | `resilience.py` |
| Retries are capped at 10% of traffic | Otherwise every outage is multiplied by your retry count | `resilience.py`, `RetryBudget` |
| A long `Retry-After` goes straight to the fallback | Waiting 60 s to be polite is still an outage for your user | `core.py`, `_route` |
| HTTP 400 is never retried or sent to another vendor | It fails everywhere and costs three times as much | `providers.py` |
| Budget is reserved before the call and settled after | "spent < limit" lets 500 concurrent requests through | `telemetry.py`, `Ledger` |
| Budget exhaustion returns 402, not 429 | SDKs retry 429 automatically | `core.py`, `_reserve` |
| Streams fall back only before the first token | Splicing two models into one answer is worse than an error | `core.py`, `open_stream` |
| The semantic cache is opt-in and checks numbers and negation | "50 users" and "500 users" are nearly identical vectors | `cache.py`, `guard_signature` |
| The tenant is part of every cache key | A shared cache is a data leak with a good hit rate | `cache.py` |
| `/healthz` ignores provider health | Otherwise Kubernetes restarts you during someone else's outage | `app.py` |

## What this leaves out

- **Shared state.** Buckets, breakers, cache, single-flight and budgets are per process. With *N* replicas every limit is *N* times looser. Move them to Redis, and give reservations a TTL so a crashed replica cannot hold budget forever.
- **Real embeddings.** The semantic cache uses a bag of words so it runs offline. Replace `embed` in `cache.py`, then recalibrate `semantic_threshold` on labelled pairs from your traffic.
- **Tools and structured output.** Unknown request fields return 422 on purpose, because silently dropping `tools` is worse. Add the fields to `schemas.py` and to the cache key together.
- **Virtual key storage.** Tenant keys sit in the config file for the demo. Store hashes in a secret store.
