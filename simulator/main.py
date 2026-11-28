"""
Cold-Chain Vehicle Simulator
Publishes temperature, door, and GPS events to Kafka for Condense to process.

The fleet size, vehicle identities and internal waypoints are generated at
startup from environment variables. Road geometry is requested from OSRM for
every vehicle; the waypoints are simulation inputs and are not published as
stops or depots.
"""

import json
import os
import random
import signal
import sys
import time
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import List, Tuple

from confluent_kafka import Producer
from dotenv import load_dotenv

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from common.routing import (  # noqa: E402
    RoadPath,
    generate_fleet,
    interpolate_point,
)

load_dotenv()

BOOTSTRAP   = os.getenv("KAFKA_BOOTSTRAP_SERVERS", "20.219.168.118:9093")
USERNAME    = os.getenv("KAFKA_USERNAME", "git-configure")
PASSWORD    = os.getenv("KAFKA_PASSWORD", "")
PREFIX      = os.getenv("TEAM_PREFIX", "git-configure_")
AMBIENT_C   = float(os.getenv("AMBIENT_TEMP_C", "22"))
TEMP_EVERY  = float(os.getenv("TEMP_INTERVAL_S", "5"))
GPS_EVERY   = float(os.getenv("GPS_INTERVAL_S", "10"))
FLEET_SIZE  = max(1, int(os.getenv("FLEET_SIZE", "5")))
STOPS_EACH  = max(2, int(os.getenv("STOPS_PER_VEHICLE", "4")))
SEED        = os.getenv("SIM_SEED")

T_TOPIC = f"{PREFIX}cold-chain.temperature"
D_TOPIC = f"{PREFIX}cold-chain.doors"
G_TOPIC = f"{PREFIX}cold-chain.gps"

producer = Producer({
    "bootstrap.servers": BOOTSTRAP,
    "security.protocol": "SASL_PLAINTEXT",
    "sasl.mechanism": "SCRAM-SHA-512",
    "sasl.username": USERNAME,
    "sasl.password": PASSWORD,
    "linger.ms": 50,
})


def publish(topic: str, vehicle_id: str, payload: dict):
    payload = {
        **payload,
        "simulated": True,
        "rule_version": "coldchain-v2",
        "temperature_source": "synthetic_cargo_sensor",
        "cargo_profile_source": "configured_demo_bounds",
    }
    producer.produce(topic, key=vehicle_id.encode(), value=json.dumps(payload).encode())
    producer.poll(0)


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


# ── Dynamic fleet and routes ─────────────────────────────────────────────────

seed_value = int(SEED) if SEED and SEED.isdigit() else None
FLEET, ROUTE_SOURCE = generate_fleet(
    fleet_size=FLEET_SIZE,
    stops_per_vehicle=STOPS_EACH,
    seed=seed_value,
)
# Changes on every process start so the API can discard stale GPS trails.
RUN_ID = str(int(time.time() * 1000))


# ── Vehicle state machine ──────────────────────────────────────────────────────

@dataclass
class Vehicle:
    vid: str
    name: str
    cargo: str
    setpoint: float
    road_path: RoadPath
    stops: List[Tuple]

    temp: float = field(init=False)
    # normal | door_open | failing | recovering
    state: str = "normal"
    door_open: bool = False
    distance_along: float = 0.0
    speed_kmh: float = field(init=False)

    def __post_init__(self):
        self.temp = self.setpoint + random.uniform(-0.3, 0.3)
        self.speed_kmh = random.uniform(45, 65)
        # Start somewhere along the route so all trucks are visible immediately.
        self.distance_along = self.road_path.distances[-1] * random.uniform(0.15, 0.75)

    @property
    def location(self) -> Tuple[float, float]:
        lat, lon = interpolate_point(
            self.road_path.points,
            self.road_path.distances,
            self.distance_along,
        )
        return round(lat, 6), round(lon, 6)

    @property
    def stop_name(self) -> str:
        nearest = min(
            range(len(self.stops)),
            key=lambda i: abs(self.road_path.stop_distances[i] - self.distance_along),
        )
        return self.stops[nearest][2]

    def advance(self, dt: float):
        total = self.road_path.distances[-1]
        if total <= 0:
            return

        # The route is a closed loop, so wrapping from the last point to the
        # first is continuous — no reversing and no GPS jump.
        self.distance_along = (
            self.distance_along + (self.speed_kmh / 3.6) * dt
        ) % total

    def update_temp(self, dt: float):
        if self.state == "normal":
            drift = -0.3 * (self.temp - self.setpoint) * dt
            self.temp += drift + random.gauss(0, 0.015)
        elif self.state == "door_open":
            self.temp += 0.12 * (AMBIENT_C - self.temp) * dt
        elif self.state == "failing":
            # ~0.4 °C/min steady rise — detectable by rate-of-change window
            self.temp += (0.4 / 60) * dt + random.gauss(0, 0.008)
        elif self.state == "recovering":
            self.temp += -0.6 * (self.temp - self.setpoint) * dt
            if abs(self.temp - self.setpoint) < 0.3:
                self.state = "normal"


# ── Event builders ─────────────────────────────────────────────────────────────

def temp_event(v: Vehicle) -> dict:
    lat, lon = v.location
    return {
        "event_type": "temperature",
        "vehicle_id": v.vid,
        "vehicle_name": v.name,
        "cargo_type": v.cargo,
        "timestamp": now_iso(),
        "temperature_celsius": round(v.temp, 2),
        "setpoint_celsius": v.setpoint,
        "min_allowed_celsius": round(v.setpoint - 5, 2),
        "max_allowed_celsius": round(v.setpoint + 2, 2),
        "deviation": round(v.temp - v.setpoint, 2),
        "refrigeration_state": v.state,
        "door_open": v.door_open,
        "latitude": lat,
        "longitude": lon,
        "speed_kmh": round(v.speed_kmh, 1),
        "route": [[lat, lon] for lat, lon in v.road_path.points[:400]],
        "route_source": ROUTE_SOURCE,
        "fleet_ids": list(FLEET.keys()),
        "run_id": RUN_ID,
    }


def door_event(v: Vehicle, state: str, duration_s: int = None) -> dict:
    lat, lon = v.location
    ev = {
        "event_type": "door",
        "vehicle_id": v.vid,
        "vehicle_name": v.name,
        "cargo_type": v.cargo,
        "timestamp": now_iso(),
        "door_state": state,
        "latitude": lat,
        "longitude": lon,
        "stop_name": v.stop_name,
    }
    if duration_s is not None:
        ev["duration_open_seconds"] = duration_s
    return ev


def gps_event(v: Vehicle) -> dict:
    lat, lon = v.location
    return {
        "event_type": "gps",
        "vehicle_id": v.vid,
        "vehicle_name": v.name,
        "cargo_type": v.cargo,
        "timestamp": now_iso(),
        "latitude": lat,
        "longitude": lon,
        "speed_kmh": round(v.speed_kmh, 1),
    }


# ── Main loop ──────────────────────────────────────────────────────────────────

def main():
    vehicles = {
        cfg["vid"]: Vehicle(**cfg) for cfg in FLEET.values()
    }
    fleet_ids = list(vehicles.keys())

    # Scheduled demo scenarios target generated vehicle IDs, not fixed ones.
    failure_vid = fleet_ids[min(2, len(fleet_ids) - 1)]
    door_vid = fleet_ids[min(4, len(fleet_ids) - 1)]
    if door_vid == failure_vid and len(fleet_ids) > 1:
        door_vid = fleet_ids[0] if fleet_ids[0] != failure_vid else fleet_ids[-1]

    demo_events = [
        (120, failure_vid, "start_failure"),
        (300, door_vid, "door_open"),
        (360, door_vid, "door_close"),
        (600, failure_vid, "repair"),
    ]
    door_opened_at: dict[str, float] = {}

    last_temp = {vid: 0.0 for vid in vehicles}
    last_gps  = {vid: 0.0 for vid in vehicles}
    start     = time.time()
    dt        = 1.0

    print(f"[simulator] Started - prefix: {PREFIX}")
    print(f"[simulator] Kafka:   {BOOTSTRAP} as {USERNAME}")
    print(f"[simulator] Topics:  {T_TOPIC}, {D_TOPIC}, {G_TOPIC}")
    print(
        f"[simulator] Fleet:   {len(vehicles)} vehicles, "
        f"{STOPS_EACH} internal waypoints each, routes: {ROUTE_SOURCE}"
    )
    print(
        f"[simulator] Demo:    {failure_vid} failure at t+120s | "
        f"{door_vid} door-open at t+300s"
    )
    print("-" * 60)

    running = True

    def stop(sig, frame):
        nonlocal running
        print("\n[simulator] Shutting down...")
        running = False

    signal.signal(signal.SIGINT, stop)
    signal.signal(signal.SIGTERM, stop)

    while running:
        now = time.time()
        elapsed = now - start

        # Fire scheduled demo scenarios
        for entry in list(demo_events):
            trigger_t, vid, action = entry
            if elapsed < trigger_t:
                continue
            v = vehicles[vid]
            if action == "start_failure":
                v.state = "failing"
                print(f"[simulator] t={elapsed:.0f}s !! {v.vid} refrigeration FAILURE injected")
            elif action == "door_open":
                v.state = "door_open"
                v.door_open = True
                door_opened_at[vid] = now
                publish(D_TOPIC, vid, door_event(v, "open"))
                print(f"[simulator] t={elapsed:.0f}s >> {v.vid} DOOR OPENED at {v.stop_name}")
            elif action == "door_close":
                dur = int(now - door_opened_at.get(vid, now))
                v.door_open = False
                v.state = "recovering"
                publish(D_TOPIC, vid, door_event(v, "close", duration_s=dur))
                print(f"[simulator] t={elapsed:.0f}s >> {v.vid} DOOR CLOSED (open {dur}s)")
            elif action == "repair":
                v.state = "recovering"
                print(f"[simulator] t={elapsed:.0f}s ++ {v.vid} repaired - recovering")
            demo_events.remove(entry)

        # Update all vehicles
        for v in vehicles.values():
            v.advance(dt)
            v.update_temp(dt)

            if now - last_temp[v.vid] >= TEMP_EVERY:
                publish(T_TOPIC, v.vid, temp_event(v))
                last_temp[v.vid] = now

            if now - last_gps[v.vid] >= GPS_EVERY:
                publish(G_TOPIC, v.vid, gps_event(v))
                last_gps[v.vid] = now

        producer.flush(0)
        time.sleep(dt)

    producer.flush(5)
    print("[simulator] Done.")


if __name__ == "__main__":
    main()
