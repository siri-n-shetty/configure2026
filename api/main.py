"""
ColdChain Intelligence API
Consumes Condense output topics and streams real-time data to the dashboard
via Server-Sent Events (SSE) and REST endpoints.
"""

import asyncio
import json
import os
from collections import deque
from threading import Thread

from confluent_kafka import Consumer
from dotenv import load_dotenv
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse

load_dotenv()

BOOTSTRAP = os.getenv("KAFKA_BOOTSTRAP_SERVERS", "20.219.168.118:9093")
USERNAME  = os.getenv("KAFKA_USERNAME", "git-configure")
PASSWORD  = os.getenv("KAFKA_PASSWORD", "")
PREFIX    = os.getenv("TEAM_PREFIX", "git-configure_")

OUT_ALERTS     = f"{PREFIX}cold-chain.alerts"
OUT_COMPLIANCE = f"{PREFIX}cold-chain.compliance"
OUT_TELEMETRY  = f"{PREFIX}cold-chain.telemetry"

KAFKA_CFG = {
    "bootstrap.servers": BOOTSTRAP,
    "security.protocol": "SASL_PLAINTEXT",
    "sasl.mechanism": "SCRAM-SHA-512",
    "sasl.username": USERNAME,
    "sasl.password": PASSWORD,
    "group.id": f"{PREFIX}api-server",
    "auto.offset.reset": "latest",
    "enable.auto.commit": True,
}

# ── In-memory state ────────────────────────────────────────────────────────────

vehicles: dict[str, dict] = {}
alerts: deque = deque(maxlen=100)
compliance_docs: deque = deque(maxlen=50)

# SSE broadcast — each connected client gets its own queue
subscribers: set[asyncio.Queue] = set()
_loop: asyncio.AbstractEventLoop | None = None


async def _broadcast(event: dict):
    dead = set()
    for q in subscribers:
        try:
            q.put_nowait(event)
        except asyncio.QueueFull:
            dead.add(q)
    subscribers.difference_update(dead)


# ── Kafka consumer thread ──────────────────────────────────────────────────────

def kafka_thread():
    consumer = Consumer(KAFKA_CFG)
    consumer.subscribe([OUT_ALERTS, OUT_COMPLIANCE, OUT_TELEMETRY])
    print(f"[api] Subscribed to {PREFIX}cold-chain.{{telemetry,alerts,compliance}}")

    while True:
        msg = consumer.poll(1.0)
        if msg is None or msg.error():
            continue
        try:
            data  = json.loads(msg.value().decode())
            tag   = msg.topic().rsplit(".", 1)[-1]   # "alerts" | "compliance" | "telemetry"

            if tag == "telemetry":
                vid = data.get("vehicle_id")
                if vid and data.get("temperature_celsius") is not None:
                    vehicles[vid] = {
                        "vehicle_id":            vid,
                        "vehicle_name":          data.get("vehicle_name"),
                        "cargo_type":            data.get("cargo_type"),
                        "latitude":              data.get("latitude"),
                        "longitude":             data.get("longitude"),
                        "temperature_celsius":   data.get("temperature_celsius"),
                        "setpoint_celsius":      data.get("setpoint_celsius"),
                        "min_allowed_celsius":   data.get("min_allowed_celsius"),
                        "max_allowed_celsius":   data.get("max_allowed_celsius"),
                        "deviation":             data.get("deviation"),
                        "severity":              data.get("severity", "normal"),
                        "cause":                 data.get("cause", "normal_operation"),
                        "rate_of_change_per_min": data.get("rate_of_change_per_min", 0),
                        "last_updated":          data.get("timestamp"),
                    }
            elif tag == "alerts":
                alerts.appendleft(data)
            elif tag == "compliance":
                compliance_docs.appendleft(data)

            asyncio.run_coroutine_threadsafe(
                _broadcast({"type": tag, "data": data}),
                _loop,
            )
        except Exception as exc:
            print(f"[api] Processing error: {exc}")


# ── FastAPI app ────────────────────────────────────────────────────────────────

app = FastAPI(title="ColdChain Intelligence API", version="1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("startup")
async def startup():
    global _loop
    _loop = asyncio.get_event_loop()
    Thread(target=kafka_thread, daemon=True).start()


@app.get("/health")
def health():
    return {"status": "ok", "vehicles": len(vehicles), "alerts": len(alerts)}


@app.get("/api/vehicles")
def get_vehicles():
    return list(vehicles.values())


@app.get("/api/alerts")
def get_alerts(limit: int = 20):
    return list(alerts)[:limit]


@app.get("/api/compliance")
def get_compliance(limit: int = 10):
    return list(compliance_docs)[:limit]


@app.get("/events")
async def sse():
    """Server-Sent Events stream — delivers snapshot then live events."""
    q: asyncio.Queue = asyncio.Queue(maxsize=200)
    subscribers.add(q)

    async def stream():
        # Initial state snapshot so the UI loads immediately
        snapshot = {
            "type": "snapshot",
            "data": {
                "vehicles":   list(vehicles.values()),
                "alerts":     list(alerts)[:20],
                "compliance": list(compliance_docs)[:10],
            },
        }
        yield f"data: {json.dumps(snapshot)}\n\n"

        try:
            while True:
                try:
                    event = await asyncio.wait_for(q.get(), timeout=25)
                    yield f"data: {json.dumps(event)}\n\n"
                except asyncio.TimeoutError:
                    yield ": keepalive\n\n"
        finally:
            subscribers.discard(q)

    return StreamingResponse(
        stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control":    "no-cache",
            "X-Accel-Buffering": "no",
            "Connection":       "keep-alive",
        },
    )


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=int(os.getenv("PORT", "8000")))
