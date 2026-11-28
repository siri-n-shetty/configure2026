"""
ColdChain Intelligence API
Consumes Condense output topics and streams real-time data to the dashboard
via Server-Sent Events (SSE) and REST endpoints.
"""

import asyncio
import json
import math
import os
import re
from collections import defaultdict, deque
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

TRAIL_LIMIT = 64
ROUTE_LIMIT = 400
HISTORY_LIMIT = 120

# Generic pattern: the API accepts whatever fleet the simulator generates and
# ignores old/stale IDs from earlier test runs.
VALID_VEHICLE_ID = re.compile(r"^V\d{3,}$")

# The simulator drives inside London. Reject anything outside this corridor
# so a bad GPS value cannot draw a trail across the globe.
SERVICE_BBOX = {"min_lat": 51.3, "max_lat": 51.7, "min_lon": -0.5, "max_lon": 0.2}


def valid_position(lat, lon) -> bool:
    try:
        lat = float(lat)
        lon = float(lon)
    except (TypeError, ValueError):
        return False
    return (
        math.isfinite(lat)
        and math.isfinite(lon)
        and SERVICE_BBOX["min_lat"] <= lat <= SERVICE_BBOX["max_lat"]
        and SERVICE_BBOX["min_lon"] <= lon <= SERVICE_BBOX["max_lon"]
    )


def clean_points(points, limit: int) -> list:
    cleaned = []
    for point in points or []:
        if not isinstance(point, (list, tuple)) or len(point) < 2:
            continue
        if not valid_position(point[0], point[1]):
            continue
        item = [round(float(point[0]), 6), round(float(point[1]), 6)]
        if len(point) > 2:
            item.append(point[2])
        cleaned.append(item)
        if len(cleaned) >= limit:
            break
    return cleaned


def clean_depots(depots) -> list:
    cleaned = []
    for depot in depots or []:
        if not isinstance(depot, dict):
            continue
        if not valid_position(depot.get("latitude"), depot.get("longitude")):
            continue
        cleaned.append(
            {
                "depot_id": depot.get("depot_id"),
                "name": depot.get("name"),
                "latitude": round(float(depot["latitude"]), 6),
                "longitude": round(float(depot["longitude"]), 6),
                "capacity_pallets": depot.get("capacity_pallets"),
            }
        )
    return cleaned


KAFKA_CFG = {
    "bootstrap.servers": BOOTSTRAP,
    "security.protocol": "SASL_PLAINTEXT",
    "sasl.mechanism": "SCRAM-SHA-512",
    "sasl.username": USERNAME,
    "sasl.password": PASSWORD,
    # Fresh group per process avoids stale partition offsets between demo runs.
    "group.id": f"{PREFIX}api-server-{os.getpid()}",
    "auto.offset.reset": "latest",
    "enable.auto.commit": True,
}

# ── In-memory state ────────────────────────────────────────────────────────────

vehicles: dict[str, dict] = {}
alerts: deque = deque(maxlen=100)
compliance_docs: deque = deque(maxlen=50)
trails: dict[str, deque] = defaultdict(lambda: deque(maxlen=TRAIL_LIMIT))
history_by_vehicle: dict[str, deque] = defaultdict(
    lambda: deque(maxlen=HISTORY_LIMIT)
)
stops_by_vehicle: dict[str, list] = {}
run_ids: dict[str, str] = {}
network_state = {"depots": [], "route_source": "dynamic"}


def current_network() -> dict:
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


def current_history(limit: int = HISTORY_LIMIT) -> dict:
    """Telemetry history, newest last, grouped by vehicle.

    Only fields received from Condense are stored. Route and trail geometry
    are deliberately excluded so the history feed stays small.
    """
    return {
        vid: list(samples)[-limit:]
        for vid, samples in history_by_vehicle.items()
    }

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

            vid = data.get("vehicle_id")
            if not isinstance(vid, str) or not VALID_VEHICLE_ID.match(vid):
                continue

            if tag == "telemetry":
                if data.get("temperature_celsius") is not None:
                    lat = data.get("latitude")
                    lon = data.get("longitude")

                    # A new simulator run generates new road geometry. Discard
                    # GPS points from the previous run so the trail cannot
                    # jump kilometres between old and new coordinates.
                    run_id = data.get("run_id")
                    if run_id and run_ids.get(vid) != run_id:
                        trails[vid].clear()
                        history_by_vehicle[vid].clear()
                        stops_by_vehicle.pop(vid, None)
                        network_state["depots"] = clean_depots(data.get("depots"))
                        run_ids[vid] = run_id

                    trail = trails[vid]
                    if valid_position(lat, lon):
                        point = [round(float(lat), 6), round(float(lon), 6)]
                        if not trail or list(trail[-1]) != point:
                            trail.append(point)

                    # Everything rendered by the dashboard comes from the
                    # telemetry payload itself — nothing is invented here.
                    route = clean_points(data.get("route"), ROUTE_LIMIT)
                    stops = clean_points(data.get("stops"), 32)
                    if stops:
                        stops_by_vehicle[vid] = stops
                    if data.get("depots") is not None:
                        network_state["depots"] = clean_depots(data.get("depots"))
                    if data.get("route_source"):
                        network_state["route_source"] = data["route_source"]

                    # If the simulator restarts with a different generated
                    # fleet, drop vehicles that are no longer active.
                    if data.get("fleet_ids"):
                        active_ids = set(data["fleet_ids"])
                        for stale in set(vehicles) - active_ids:
                            vehicles.pop(stale, None)
                            trails.pop(stale, None)
                            history_by_vehicle.pop(stale, None)
                            stops_by_vehicle.pop(stale, None)
                            run_ids.pop(stale, None)

                    vehicles[vid] = {
                        "vehicle_id":            vid,
                        "vehicle_name":          data.get("vehicle_name"),
                        "cargo_type":            data.get("cargo_type"),
                        "latitude":              float(lat) if valid_position(lat, lon) else None,
                        "longitude":             float(lon) if valid_position(lat, lon) else None,
                        "temperature_celsius":   data.get("temperature_celsius"),
                        "setpoint_celsius":      data.get("setpoint_celsius"),
                        "deviation":             data.get("deviation"),
                        "severity":              data.get("severity", "normal"),
                        "cause":                 data.get("cause", "normal_operation"),
                        "rate_of_change_per_min": data.get("rate_of_change_per_min", 0),
                        "speed_kmh":             data.get("speed_kmh"),
                        "route":                 route,
                        "stops":                 stops,
                        "trail":                 list(trail),
                        "last_updated":          data.get("timestamp"),
                        "run_id":                run_id,
                    }

                    # Per-vehicle history for the dashboard History tab. This
                    # is still API data — only the route/trail geometry and
                    # other bulky fields are omitted.
                    sample = {
                        key: vehicles[vid].get(key)
                        for key in (
                            "vehicle_id",
                            "vehicle_name",
                            "cargo_type",
                            "timestamp",
                            "temperature_celsius",
                            "setpoint_celsius",
                            "deviation",
                            "severity",
                            "cause",
                            "rate_of_change_per_min",
                            "speed_kmh",
                            "latitude",
                            "longitude",
                            "run_id",
                        )
                    }
                    sample["timestamp"] = vehicles[vid]["last_updated"]
                    recent = history_by_vehicle[vid]
                    if not recent or recent[-1] != sample:
                        recent.append(sample)

                    # Broadcast the enriched record so the UI gets trail + route.
                    data = vehicles[vid]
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


@app.get("/api/network")
def get_network():
    return current_network()


@app.get("/api/alerts")
def get_alerts(limit: int = 20):
    return list(alerts)[:limit]


@app.get("/api/compliance")
def get_compliance(limit: int = 10):
    return list(compliance_docs)[:limit]


@app.get("/api/history")
def get_history(limit: int = 60):
    return current_history(limit=min(limit, HISTORY_LIMIT))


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
                "network": current_network(),
                "history": current_history(limit=60),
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
