"""Persist processed output and serve the canonical live dashboard state."""

import asyncio
import json
import math
import os
import sys
import time
from collections import defaultdict, deque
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
from api.storage import Store, normalize_received_telemetry, timestamp_seconds
from api.decisions import build_brief, LOOKBACK_SECONDS
from condense.context import CONTEXT_SOURCE

load_dotenv()

PREFIX = os.getenv("TEAM_PREFIX", "git-configure_")
TRAIL_LIMIT = 64
TRAIL_WINDOW_SECONDS = 900
TRAIL_GAP_SECONDS = 120
MAX_TRAIL_JUMP_DEGREES = 0.5
HISTORY_LIMIT = 120
AUDIT_LIMIT = 2000
STALE_AFTER_SECONDS = 45

# Accept every nonempty vehicle identity; freshness is enforced by event time,
# not a fixed fleet list or simulator-specific ID format.

subscribers: set[asyncio.Queue] = set()
runtime_lock = RLock()
state_lock = RLock()
runtime = {"kafka_status": "waiting", "last_received_at": None, "last_error": None}
store = None

# Map state derived from observed GPS only. No fleet, planned route, stop or
# depot is invented, and stale points are discarded by event time.
trail_records: dict[str, deque] = defaultdict(lambda: deque(maxlen=TRAIL_LIMIT))
run_ids: dict[str, str | None] = {}


def safe_seconds(value) -> float:
    try:
        return timestamp_seconds(value)
    except (TypeError, ValueError, KeyError):
        return float("-inf")


def fresh(value) -> bool:
    seconds = safe_seconds(value)
    return (
        math.isfinite(seconds)
        and -5 <= time.time() - seconds <= STALE_AFTER_SECONDS
    )


def stream_status():
    with runtime_lock:
        result = dict(runtime)
    values = store.received_vehicles() if store else []
    result["last_event_time"] = max(
        (v.get("last_updated") for v in values), key=safe_seconds, default=None
    )
    if result["last_event_time"] is None:
        result["last_event_time"] = None
    result["stale_after_seconds"] = STALE_AFTER_SECONDS
    result["telemetry_live"] = (
        result["kafka_status"] == "receiving"
        and fresh(result["last_received_at"])
        and fresh(result["last_event_time"])
    )
    return result


def valid_position(lat, lon) -> bool:
    try:
        lat = float(lat)
        lon = float(lon)
    except (TypeError, ValueError):
        return False
    return (
        math.isfinite(lat)
        and math.isfinite(lon)
        and -85 <= lat <= 85
        and -180 <= lon <= 180
        and not (abs(lat) < 1e-9 and abs(lon) < 1e-9)
    )


def trail_jump_ok(lat1, lon1, lat2, lon2) -> bool:
    """Reject a breadcrumb that would relocate the vehicle implausibly far."""
    lon_delta = abs(lon1 - lon2)
    lon_delta = min(lon_delta, 360 - lon_delta)
    return (
        abs(lat1 - lat2) <= MAX_TRAIL_JUMP_DEGREES
        and lon_delta <= MAX_TRAIL_JUMP_DEGREES
    )


def valid_vehicle_payload(data) -> bool:
    vid = data.get("vehicle_id")
    return (isinstance(vid, str) and bool(vid.strip())) or (isinstance(vid, int) and not isinstance(vid, bool))


def enrich_telemetry(data: dict) -> dict:
    """Add an observed GPS trail while rejecting implausible and stale points."""
    vid = data["vehicle_id"]
    run_id = data.get("run_id")
    lat = data.get("latitude")
    lon = data.get("longitude")
    event_seconds = safe_seconds(data.get("timestamp"))
    if not math.isfinite(event_seconds):
        event_seconds = time.time()

    with state_lock:
        records = trail_records[vid]
        if records and event_seconds < records[-1][0]:
            # Late samples may be archived, but must not reset the current run's trail.
            return {**data, "trail": [[r[1], r[2]] for r in records], "route": [], "stops": []}
        # A new simulator run generates new coordinates. Discard the previous
        # run's breadcrumbs so the trail cannot mix two runs.
        if vid in run_ids and run_ids[vid] != run_id:
            trail_records[vid].clear()
        run_ids[vid] = run_id

        records = trail_records[vid]
        point = None
        if valid_position(lat, lon):
            point = [round(float(lat), 6), round(float(lon), 6)]
            if records and event_seconds - records[-1][0] > TRAIL_GAP_SECONDS:
                records.clear()
            if records and not trail_jump_ok(
                records[-1][1], records[-1][2], point[0], point[1]
            ):
                records.clear()
            if records and list(records[-1][1:]) == point:
                records[-1] = (event_seconds, point[0], point[1])
            else:
                records.append((event_seconds, point[0], point[1]))
            while (
                len(records) > 1
                and event_seconds - records[0][0] > TRAIL_WINDOW_SECONDS
            ):
                records.popleft()

        if data.get("fleet_ids"):
            active_ids = set(data["fleet_ids"])
            for stale in set(trail_records) - active_ids:
                trail_records.pop(stale, None)
                run_ids.pop(stale, None)

        enriched = dict(data)
        enriched["latitude"] = point[0] if point else None
        enriched["longitude"] = point[1] if point else None
        # Explicitly clear planned geometry so old persisted records cannot
        # resurrect routes, stops or destinations on the dashboard.
        enriched["route"] = []
        enriched["stops"] = []
        enriched["trail"] = [
            [record[1], record[2]] for record in trail_records[vid]
        ]
        enriched["run_id"] = run_id
        return enriched


def current_network() -> dict:
    """Compatibility response: no planned routes, stops or depots are published."""
    return {"depots": [], "stops": [], "route_source": "gps_trail"}


def prune_stale_vehicles() -> list[str]:
    if not store:
        return []
    try:
        removed = store.prune_vehicles(time.time() - STALE_AFTER_SECONDS)
    except Exception as exc:
        print(f"[api] Stale vehicle cleanup failed: {exc}")
        return []
    if removed:
        print(f"[api] Marked {len(removed)} vehicles stale (history retained)")
    return removed


async def retention_loop():
    while True:
        await asyncio.sleep(STALE_AFTER_SECONDS)
        removed = prune_stale_vehicles()
        if removed:
            await broadcast(
                {"type": "vehicles_stale", "data": {"vehicle_ids": removed}}
            )


async def broadcast(event):
    for queue in list(subscribers):
        if queue.full():
            # End a slow stream; EventSource reconnects and gets a durable snapshot.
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
        "sasl.mechanism": "SCRAM-SHA-512",
        "sasl.username": os.getenv("KAFKA_USERNAME", "git-configure"),
        "sasl.password": os.getenv("KAFKA_PASSWORD", ""),
        # Stable group resumes saved offsets, including outputs produced during downtime.
        "group.id": os.getenv("API_GROUP_ID", f"{PREFIX}api-server"),
        "auto.offset.reset": os.getenv("API_AUTO_OFFSET_RESET", "earliest"),
        "enable.auto.commit": False,
        "error_cb": kafka_error,
    }
    consumer = None
    try:
        consumer = Consumer(config)
        consumer.subscribe(
            [f"{PREFIX}cold-chain.{suffix}" for suffix in ("temperature", "alerts")]
        )
        print(f"[api] Subscribed to {PREFIX}cold-chain.{{temperature,alerts}}")

        while not stopping.is_set():
            message = consumer.poll(1.0)
            if message is None:
                continue
            if message.error():
                kafka_error(message.error())
                continue

            try:
                payload = json.loads(message.value().decode())
                if not isinstance(payload, dict):
                    raise ValueError("Expected JSON object")

                tag = message.topic().rsplit(".", 1)[-1]
                if tag == "temperature":
                    normalized = normalize_received_telemetry(payload)
                    if normalized is None:
                        consumer.commit(message=message, asynchronous=False)
                        continue
                    payload = enrich_telemetry(normalized)
                    if not valid_vehicle_payload(payload):
                        raise ValueError(f"Rejected stale vehicle ID: {payload.get('vehicle_id')}")
                    received_at = datetime.now(timezone.utc).isoformat()
                    events = store.ingest_received_telemetry(payload, received_at)
                elif (
                    tag == "alerts"
                    and payload.get("source") == CONTEXT_SOURCE
                    and payload.get("context_kind")
                ):
                    if not valid_vehicle_payload(payload):
                        raise ValueError("Missing context vehicle ID")
                    payload["vehicle_id"] = str(payload["vehicle_id"]).strip()
                    received_at = datetime.now(timezone.utc).isoformat()
                    events = store.ingest("context", payload, received_at)
                else:
                    # Legacy processor telemetry, temperature alerts and
                    # compliance documents contain invented cargo values.
                    consumer.commit(message=message, asynchronous=False)
                    continue
            except (ValueError, UnicodeDecodeError, KeyError, TypeError) as exc:
                print(f"[api] Rejected record at offset {message.offset()}: {exc}")
                consumer.commit(message=message, asynchronous=False)
                continue

            # SQLite transaction completed before committing the Kafka offset.
            consumer.commit(message=message, asynchronous=False)
            with runtime_lock:
                runtime.update(
                    kafka_status="receiving", last_received_at=received_at, last_error=None
                )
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
    prune_stale_vehicles()
    store.clear_vehicle_trails()
    with runtime_lock:
        runtime.update(kafka_status="waiting", last_received_at=None, last_error=None)
    stopping = Event()
    thread = Thread(target=kafka_thread, args=(asyncio.get_running_loop(), stopping), daemon=True)
    thread.start()
    retention = asyncio.create_task(retention_loop())
    try:
        yield
    finally:
        retention.cancel()
        try:
            await retention
        except asyncio.CancelledError:
            pass
        stopping.set()
        await asyncio.to_thread(thread.join, 10)
        if not thread.is_alive():
            store.close()


app = FastAPI(title="ColdChain Intelligence API", version="2.0", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])


@app.get("/health")
def health():
    status = stream_status()
    return {
        "status": "ok" if status["telemetry_live"] else "degraded",
        **status,
        "vehicles": len(store.received_vehicles()) if store else 0,
    }


@app.get("/api/vehicles")
def get_vehicles():
    return store.received_vehicles() if store else []


@app.get("/api/brief")
def get_brief():
    now = time.time()
    inputs = store.brief_inputs(now - LOOKBACK_SECONDS, now + 5) if store else {"vehicles": [], "zone_observations": [], "context_events": []}
    return build_brief(**inputs, now=now, stream_status=stream_status())


@app.get("/api/incidents")
def get_incidents():
    return []  # no cargo incidents are inferred from the received streams


@app.get("/api/alerts")
def get_alerts(limit: int = Query(100, ge=1, le=1000)):
    return store.context_alerts(limit) if store else []


@app.get("/api/compliance")
def get_compliance(limit: int = Query(100, ge=1, le=1000)):
    return []  # no certified compliance evidence is derived from received fields


@app.get("/api/context")
def get_context():
    return store.context_state() if store else {}


@app.get("/api/network")
def get_network():
    return current_network()


@app.get("/api/history")
def get_history(limit: int = Query(60, ge=1, le=HISTORY_LIMIT)):
    return store.temp_history(limit=limit) if store else {}


@app.get("/api/audit")
def get_audit(
    vehicle_id: str | None = Query(None),
    limit: int = Query(500, ge=1, le=AUDIT_LIMIT),
):
    """Durable event trail for the History tab; separate from live Alerts."""
    return store.audit_trail(vehicle_id=vehicle_id, limit=limit, received_only=True) if store else []


@app.get("/events")
async def sse():
    queue: asyncio.Queue = asyncio.Queue(maxsize=200)
    subscribers.add(queue)

    async def stream():
        try:
            snapshot = {
                "type": "snapshot",
                "data": {
                    **(store.snapshot() if store else {}),
                    "network": current_network(),
                    "stream_status": stream_status(),
                },
            }
            yield f"data: {json.dumps(snapshot)}\n\n"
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

    return StreamingResponse(
        stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
            "Connection": "keep-alive",
        },
    )


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=int(os.getenv("PORT", "8000")))
