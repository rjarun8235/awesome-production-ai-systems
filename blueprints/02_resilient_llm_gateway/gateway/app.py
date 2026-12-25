"""HTTP surface. OpenAI-compatible, so existing SDKs only need a new base_url."""

from __future__ import annotations

import json
import os
import time
import uuid
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path

import httpx
from fastapi import FastAPI, Header, Request
from fastapi.responses import JSONResponse, PlainTextResponse, Response, StreamingResponse

from .config import GatewayConfig, TenantConfig, load_config
from .core import Gateway, GatewayError, StreamHandle, StreamInterrupted
from .providers import build_providers
from .schemas import ChatRequest

CONFIG_DIR = Path(__file__).parents[1] / "config"


def _sse(payload: dict | str) -> str:
    return f"data: {payload if isinstance(payload, str) else json.dumps(payload)}\n\n"


async def _events(handle: StreamHandle) -> AsyncIterator[str]:
    base = {
        "id": f"chatcmpl-{uuid.uuid4().hex}",
        "object": "chat.completion.chunk",
        "created": int(time.time()),
        "model": handle.tier,
    }
    try:
        async for text in handle.chunks:
            delta = {"index": 0, "delta": {"content": text}, "finish_reason": None}
            yield _sse({**base, "choices": [delta]})
    except StreamInterrupted:
        # The 200 is already sent. Tell the client explicitly, and withhold [DONE].
        yield _sse({"error": {"code": "stream_interrupted", "message": "Provider disconnected"}})
        return
    yield _sse({**base, "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}]})
    yield _sse("[DONE]")


def create_app(config: GatewayConfig | None = None, gateway: Gateway | None = None) -> FastAPI:
    config = config or load_config(Path(os.getenv("GATEWAY_CONFIG", str(CONFIG_DIR / "mock.json"))))

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        limits = httpx.Limits(max_connections=500, max_keepalive_connections=100)
        async with httpx.AsyncClient(limits=limits) as client:
            app.state.gateway = gateway or Gateway(
                config, build_providers(config.providers, client)
            )
            yield

    app = FastAPI(title="Resilient LLM gateway", lifespan=lifespan)

    @app.exception_handler(GatewayError)
    async def on_gateway_error(_: Request, exc: GatewayError) -> JSONResponse:
        headers = {}
        if exc.retry_after is not None:
            headers["Retry-After"] = str(max(1, round(exc.retry_after)))
        # Upstream bodies can contain prompts or account ids, so 5xx details stay in our logs.
        message = str(exc) if exc.status < 500 else "No provider could serve this request"
        return JSONResponse(
            {"error": {"code": exc.code, "message": message}}, exc.status, headers=headers
        )

    def tenant_for(authorization: str) -> TenantConfig:
        key = authorization.removeprefix("Bearer ").strip()
        if key not in config.tenants:
            raise GatewayError(401, "invalid_api_key", "unknown virtual key")
        return config.tenants[key]

    @app.post("/v1/chat/completions")
    async def chat(
        body: ChatRequest,
        request: Request,
        authorization: str = Header(default=""),
        x_semantic_cache: str = Header(default="off"),
    ) -> Response:
        tenant = tenant_for(authorization)
        gw: Gateway = request.app.state.gateway
        if body.stream:
            handle = await gw.open_stream(tenant, body)
            headers = {
                "x-gateway-provider": handle.provider,
                "x-gateway-cache": handle.cache,
                "cache-control": "no-cache",
                "x-accel-buffering": "no",  # otherwise nginx buffers the whole stream
            }
            return StreamingResponse(
                _events(handle), media_type="text/event-stream", headers=headers
            )

        result = await gw.complete(tenant, body, semantic=x_semantic_cache == "on")
        usage = result.completion.usage
        choice = {
            "index": 0,
            "message": {"role": "assistant", "content": result.completion.text},
            "finish_reason": result.completion.finish_reason,
        }
        return JSONResponse(
            {
                "id": f"chatcmpl-{uuid.uuid4().hex}",
                "object": "chat.completion",
                "created": int(time.time()),
                "model": result.tier,
                "choices": [choice],
                "usage": {
                    "prompt_tokens": usage.prompt_tokens,
                    "completion_tokens": usage.completion_tokens,
                    "total_tokens": usage.prompt_tokens + usage.completion_tokens,
                },
            },
            headers={
                "x-gateway-provider": result.provider,
                "x-gateway-tier": result.tier,
                "x-gateway-cache": result.cache,
                "x-gateway-cost-usd": f"{result.cost_usd:.8f}",
            },
        )

    @app.get("/healthz")
    async def healthz() -> dict[str, str]:
        """Liveness only. Tying this to a provider makes Kubernetes restart you for their outage."""
        return {"status": "ok"}

    @app.get("/metrics")
    async def metrics(request: Request) -> PlainTextResponse:
        gw: Gateway = request.app.state.gateway
        return PlainTextResponse(gw.metrics.render(gw.breaker_gauges()))

    return app
