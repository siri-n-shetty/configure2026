"""Persist processed output and serve canonical live dashboard state."""

import asyncio
import json
import os
import sys
import time
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from threading import Event, RLock, Thread

from confluent_kafka import Consumer
from dotenv import load_dotenv
from fastapi import FastAPI, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from api.storage import Store, timestamp_seconds

load_dotenv()
PREFIX = os.getenv("TEAM_PREFIX", "git-configure_")
subscribers: set[asyncio.Queue] = set()
runtime_lock = RLock()
runtime = {"kafka_status": "waiting", "last_received_at": None, "last_error": None}
store = None


def stream_status():
    with runtime_lock:
        result = dict(runtime)
    values = store.records("vehicles") if store else []
    result["last_event_time"] = max((v["last_updated"] for v in values), key=timestamp_seconds, default=None)
    result["stale_after_seconds"] = 45
    def fresh(value):
        return value is not None and -5 <= time.time() - timestamp_seconds(value) <= 45
    result["telemetry_live"] = (result["kafka_status"] == "receiving"
                                and fresh(result["last_received_at"]) and fresh(result["last_event_time"]))
    return result


async def broadcast(event):
    for queue in list(subscribers):
        if queue.full():
            # End a slow stream; EventSource reconnects and gets durable snapshot.
            subscribers.discard(queue)
            while not queue.empty():
                queue.get_nowait()
            queue.put_nowait(None)
        else:
            queue.put_nowait(event)


def kafka_thread(loop, stopping):
    def kafka_error(error):
        with runtime_lock:
            runtime.update(kafka_status="error", last_error=str(error))

    config = {
        "bootstrap.servers": os.getenv("KAFKA_BOOTSTRAP_SERVERS", "20.219.168.118:9093"),
        "security.protocol": os.getenv("KAFKA_SECURITY_PROTOCOL", "SASL_PLAINTEXT"),
        "sasl.mechanism": "SCRAM-SHA-512", "sasl.username": os.getenv("KAFKA_USERNAME", "git-configure"),
        "sasl.password": os.getenv("KAFKA_PASSWORD", ""),
        "group.id": f"{PREFIX}api-server", "auto.offset.reset": "latest",
        "enable.auto.commit": False, "error_cb": kafka_error,
    }
    consumer = None
    try:
        consumer = Consumer(config)
        consumer.subscribe([f"{PREFIX}cold-chain.{suffix}" for suffix in ("telemetry", "alerts", "compliance")])
        while not stopping.is_set():
            message = consumer.poll(1)
            if message is None:
                continue
            if message.error():
                kafka_error(message.error())
                continue
            try:
                payload = json.loads(message.value().decode())
                received_at = datetime.now(timezone.utc).isoformat()
                events = store.ingest(message.topic().rsplit(".", 1)[-1], payload, received_at)
            except (ValueError, UnicodeDecodeError, KeyError, TypeError) as exc:
                print(f"[api] Rejected record at offset {message.offset()}: {exc}")
                consumer.commit(message=message, asynchronous=False)
                continue
            # SQLite transaction completed before committing the Kafka offset.
            consumer.commit(message=message, asynchronous=False)
            with runtime_lock:
                runtime.update(kafka_status="receiving", last_received_at=received_at, last_error=None)
            for event in events:
                asyncio.run_coroutine_threadsafe(broadcast(event), loop)
    except Exception as exc:
        kafka_error(exc)
        print(f"[api] Kafka consumer stopped: {exc}")
    finally:
        if consumer:
            consumer.close()


@asynccontextmanager
async def lifespan(_app):
    global store
    store = Store(os.getenv("API_STATE_DB", str(Path(__file__).with_name("coldchain_api.sqlite3"))))
    with runtime_lock:
        runtime.update(kafka_status="waiting", last_received_at=None, last_error=None)
    stopping = Event()
    thread = Thread(target=kafka_thread, args=(asyncio.get_running_loop(), stopping), daemon=True)
    thread.start()
    try:
        yield
    finally:
        stopping.set()
        await asyncio.to_thread(thread.join, 10)
        # Do not close SQLite underneath a consumer still returning from network I/O.
        if not thread.is_alive():
            store.close()


app = FastAPI(title="ColdChain Intelligence API", version="2.0", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])


@app.get("/health")
def health():
    status = stream_status()
    return {"status": "ok" if status["telemetry_live"] else "degraded", **status,
            "vehicles": len(store.records("vehicles"))}


@app.get("/api/vehicles")
def get_vehicles():
    return store.records("vehicles")


@app.get("/api/incidents")
def get_incidents():
    return store.records("incidents")


@app.get("/api/alerts")
def get_alerts(limit: int = Query(100, ge=1, le=1000)):
    return store.records("alerts", limit)


@app.get("/api/compliance")
def get_compliance(limit: int = Query(100, ge=1, le=1000)):
    return store.records("compliance", limit)


@app.get("/events")
async def sse():
    queue = asyncio.Queue(maxsize=200)
    subscribers.add(queue)

    async def stream():
        try:
            yield f"data: {json.dumps({'type': 'snapshot', 'data': {**store.snapshot(), 'stream_status': stream_status()}})}\n\n"
            last_status = time.monotonic()
            while True:
                try:
                    event = await asyncio.wait_for(queue.get(), timeout=5)
                    if event is None:
                        return
                    yield f"data: {json.dumps(event)}\n\n"
                except asyncio.TimeoutError:
                    pass
                if time.monotonic() - last_status >= 5:
                    yield f"data: {json.dumps({'type': 'stream_status', 'data': stream_status()})}\n\n"
                    last_status = time.monotonic()
        finally:
            subscribers.discard(queue)

    return StreamingResponse(stream(), media_type="text/event-stream", headers={
        "Cache-Control": "no-cache", "X-Accel-Buffering": "no", "Connection": "keep-alive",
    })


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=int(os.getenv("PORT", "8000")))
