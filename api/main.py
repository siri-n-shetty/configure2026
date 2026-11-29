"""Persist processed output and serve the canonical live dashboard state."""

import asyncio
import json
import math
import os
import re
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
from api.storage import Store, timestamp_seconds

load_dotenv()

PREFIX = os.getenv("TEAM_PREFIX", "git-configure_")
TRAIL_LIMIT = 64
ROUTE_LIMIT = 400
HISTORY_LIMIT = 120

# Accept both local simulator IDs (V003) and the official telematics numeric
# IDs (for example 20101092). Freshness is enforced by event time, not ID shape.
VALID_VEHICLE_ID = re.compile(r"^(?:V\d{3,}|\d{4,})$")

subscribers: set[asyncio.Queue] = set()
runtime_lock = RLock()
state_lock = RLock()
runtime = {"kafka_status": "waiting", "last_received_at": None, "last_error": None}
store = None

# Map state derived from telemetry only. No fleet, stop or depot is invented.
trails: dict[str, deque] = defaultdict(lambda: deque(maxlen=TRAIL_LIMIT))
stops_by_vehicle: dict[str, list] = {}
run_ids: dict[str, str] = {}
network_state = {"depots": [], "route_source": "dynamic"}


def safe_seconds(value) -> float:
    try:
        return timestamp_seconds(value)
    except (TypeError, ValueError, KeyError):
        return float("-inf")


def fresh(value) -> bool:
    seconds = safe_seconds(value)
    return math.isfinite(seconds) and -5 <= time.time() - seconds <= 45


def stream_status():
    with runtime_lock:
        result = dict(runtime)
    values = store.records("vehicles") if store else []
    result["last_event_time"] = max(
        (v.get("last_updated") for v in values), key=safe_seconds, default=None
    )
    if result["last_event_time"] is None:
        result["last_event_time"] = None
    result["stale_after_seconds"] = 45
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


def clean_points(value, limit: int) -> list:
    if not isinstance(value, list):
        return []
    cleaned = []
    for point in value:
        if not isinstance(point, (list, tuple)) or len(point) < 2:
            continue
        if not valid_position(point[0], point[1]):
            continue
        item = [round(float(point[0]), 6), round(float(point[1]), 6)]
        if len(point) > 2 and point[2] is not None:
            item.append(str(point[2]))
        cleaned.append(item)
        if len(cleaned) >= limit:
            break
    return cleaned


def clean_depots(value) -> list:
    if not isinstance(value, list):
        return []
    depots = []
    for depot in value:
        if not isinstance(depot, dict):
            continue
        if not valid_position(depot.get("latitude"), depot.get("longitude")):
            continue
        depots.append(
            {
                "depot_id": depot.get("depot_id"),
                "name": depot.get("name"),
                "latitude": round(float(depot["latitude"]), 6),
                "longitude": round(float(depot["longitude"]), 6),
                "capacity_pallets": depot.get("capacity_pallets"),
            }
        )
    return depots


def valid_vehicle_payload(data) -> bool:
    vid = data.get("vehicle_id")
    return isinstance(vid, str) and bool(VALID_VEHICLE_ID.match(vid))


def enrich_telemetry(data: dict) -> dict:
    """Add map geometry from telemetry while rejecting implausible GPS."""
    vid = data["vehicle_id"]
    run_id = data.get("run_id")
    lat = data.get("latitude")
    lon = data.get("longitude")

    with state_lock:
        # A new simulator run generates new road geometry. Discard GPS points
        # from the previous run so the trail cannot jump kilometres.
        if run_id and run_ids.get(vid) != run_id:
            trails[vid].clear()
            stops_by_vehicle.pop(vid, None)
            network_state["depots"] = clean_depots(data.get("depots"))
            run_ids[vid] = run_id

        point = None
        if valid_position(lat, lon):
            point = [round(float(lat), 6), round(float(lon), 6)]
            trail = trails[vid]
            if not trail or list(trail[-1]) != point:
                trail.append(point)

        route = clean_points(data.get("route"), ROUTE_LIMIT)
        stops = clean_points(data.get("stops"), 32)
        if stops:
            stops_by_vehicle[vid] = stops
        if data.get("depots") is not None:
            network_state["depots"] = clean_depots(data.get("depots"))
        if data.get("route_source"):
            network_state["route_source"] = data["route_source"]

        if data.get("fleet_ids"):
            active_ids = set(data["fleet_ids"])
            for stale in set(trails) - active_ids:
                trails.pop(stale, None)
                stops_by_vehicle.pop(stale, None)
                run_ids.pop(stale, None)

        enriched = dict(data)
        enriched["latitude"] = point[0] if point else None
        enriched["longitude"] = point[1] if point else None
        enriched["route"] = route
        enriched["stops"] = stops
        enriched["trail"] = list(trails[vid])
        enriched["run_id"] = run_id
        return enriched


def current_network() -> dict:
    with state_lock:
        stops = []
        for vid, vehicle_stops in stops_by_vehicle.items():
            for index, point in enumerate(vehicle_stops):
                stops.append(
                    {
                        "vehicle_id": vid,
                        "stop_name": point[2] if len(point) > 2 else f"Stop {index + 1}",
                        "latitude": point[0],
                        "longitude": point[1],
                        "stop_order": index + 1,
                    }
                )
        return {
            "depots": network_state["depots"],
            "stops": stops,
            "route_source": network_state["route_source"],
        }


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
        # Fresh group per process: a restarted API must receive live data again.
        "group.id": f"{PREFIX}api-server-{os.getpid()}",
        "auto.offset.reset": "latest",
        "enable.auto.commit": False,
        "error_cb": kafka_error,
    }
    consumer = None
    try:
        consumer = Consumer(config)
        consumer.subscribe(
            [f"{PREFIX}cold-chain.{suffix}" for suffix in ("telemetry", "alerts", "compliance")]
        )
        print(f"[api] Subscribed to {PREFIX}cold-chain.{{telemetry,alerts,compliance}}")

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
                if not valid_vehicle_payload(payload):
                    raise ValueError(f"Rejected stale vehicle ID: {payload.get('vehicle_id')}")

                tag = message.topic().rsplit(".", 1)[-1]
                if tag == "telemetry":
                    if payload.get("temperature_celsius") is None:
                        consumer.commit(message=message, asynchronous=False)
                        continue
                    payload = enrich_telemetry(payload)

                received_at = datetime.now(timezone.utc).isoformat()
                events = store.ingest(tag, payload, received_at)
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
        "vehicles": len(store.records("vehicles")) if store else 0,
    }


@app.get("/api/vehicles")
def get_vehicles():
    return store.records("vehicles") if store else []


@app.get("/api/incidents")
def get_incidents():
    return store.records("incidents") if store else []


@app.get("/api/alerts")
def get_alerts(limit: int = Query(100, ge=1, le=1000)):
    return store.records("alerts", limit) if store else []


@app.get("/api/compliance")
def get_compliance(limit: int = Query(100, ge=1, le=1000)):
    return store.records("compliance", limit) if store else []


@app.get("/api/network")
def get_network():
    return current_network()


@app.get("/api/history")
def get_history(limit: int = Query(60, ge=1, le=HISTORY_LIMIT)):
    return store.temp_history(limit=limit) if store else {}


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
