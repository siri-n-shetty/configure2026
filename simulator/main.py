"""
Official telematics simulator.

Publishes only received vehicle fields to the Condense Kafka `temperature`
topic. No cargo temperature, setpoint, door state or refrigeration state is
generated. Road geometry is requested from OSRM only to move the vehicle; it is
never published as a planned route, stop or depot.
"""

import json
import os
import random
import signal
import sys
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Tuple

from confluent_kafka import Producer
from dotenv import load_dotenv

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from common.routing import (  # noqa: E402
    RoadPath,
    generate_fleet,
    interpolate_point,
)

load_dotenv()

BOOTSTRAP = os.getenv("KAFKA_BOOTSTRAP_SERVERS", "20.219.168.118:9093")
USERNAME = os.getenv("KAFKA_USERNAME", "git-configure")
PASSWORD = os.getenv("KAFKA_PASSWORD", "")
PREFIX = os.getenv("TEAM_PREFIX", "git-configure_")
TELEMETRY_EVERY = float(os.getenv("TEMP_INTERVAL_S", "5"))
FLEET_SIZE = max(1, int(os.getenv("FLEET_SIZE", "5")))
STOPS_EACH = max(2, int(os.getenv("STOPS_PER_VEHICLE", "4")))
SEED = os.getenv("SIM_SEED")

T_TOPIC = f"{PREFIX}cold-chain.temperature"

producer = None


def publish(vehicle_id: str, payload: dict):
    producer.produce(
        T_TOPIC,
        key=vehicle_id.encode(),
        value=json.dumps(payload).encode(),
    )
    producer.poll(0)


# ── Dynamic fleet and movement ────────────────────────────────────────────────

FLEET = {}
RUN_ID = ""


def numeric_fleet(fleet, first_id=20101090):
    """Keep generated closed-loop paths but use the official numeric ID series."""
    return {str(first_id + index): {**cfg, "vid": str(first_id + index)}
            for index, cfg in enumerate(fleet.values())}


@dataclass
class Vehicle:
    # cargo/setpoint come from the fleet generator but are deliberately unused.
    vid: str
    name: str
    cargo: str
    setpoint: float
    road_path: RoadPath
    stops: list

    speed_kmh: float = 0.0
    fuel_level_pct: float = 0.0

    def __post_init__(self):
        self.speed_kmh = random.uniform(45, 65)
        self.fuel_level_pct = random.uniform(35, 90)
        # Start along the closed loop so vehicles are visible immediately.
        self.road_path_distances = self.road_path.distances
        self.distance_along = (
            self.road_path.distances[-1] * random.uniform(0.15, 0.75)
        )

    @property
    def location(self) -> Tuple[float, float]:
        lat, lon = interpolate_point(
            self.road_path.points,
            self.road_path.distances,
            self.distance_along,
        )
        return round(lat, 6), round(lon, 6)

    def advance(self, dt: float):
        total = self.road_path.distances[-1]
        if total <= 0:
            return
        self.distance_along = (
            self.distance_along + (self.speed_kmh / 3.6) * dt
        ) % total
        self.speed_kmh = max(35, min(85, self.speed_kmh + random.gauss(0, 0.2)))
        self.fuel_level_pct = max(1, self.fuel_level_pct - dt * 0.002)


# ── Received-field event builder ──────────────────────────────────────────────

def telemetry_event(v: Vehicle, fleet_ids=None, run_id=None, now=None) -> dict:
    """Build the official telematics shape; no cargo field is introduced."""
    lat, lon = v.location
    speed = round(v.speed_kmh, 1)
    engine_temp = round(88 + (v.speed_kmh - 45) * 0.08 + random.gauss(0, 0.2), 1)
    base_pressure = round(34 + random.gauss(0, 0.3), 1)
    return {
        "vehicleId": int(v.vid),
        "timestamp": int((time.time() if now is None else now) * 1000),
        "location": {"lat": lat, "lon": lon},
        "speed": speed,
        "rpm": round(1800 + v.speed_kmh * 12),
        "fuelLevel": round(v.fuel_level_pct, 1),
        "engineTemp": engine_temp,
        "tirePressure": {
            "frontLeft": base_pressure,
            "frontRight": round(base_pressure + random.gauss(0, 0.2), 1),
            "rearLeft": round(base_pressure - 0.4, 1),
            "rearRight": round(base_pressure - 0.2, 1),
        },
        "ignition": "on",
        "fleet_ids": list(FLEET.keys()) if fleet_ids is None else list(fleet_ids),
        "run_id": RUN_ID if run_id is None else run_id,
    }


# ── Main loop ─────────────────────────────────────────────────────────────────

def main():
    global producer, FLEET, RUN_ID
    seed_value = int(SEED) if SEED and SEED.isdigit() else None
    generated, route_source = generate_fleet(FLEET_SIZE, STOPS_EACH, seed=seed_value)
    FLEET = numeric_fleet(generated, first_id=int(os.getenv("VEHICLE_ID_BASE", "20101090")))
    RUN_ID = str(int(time.time() * 1000))
    producer = Producer({
        "bootstrap.servers": BOOTSTRAP,
        "security.protocol": os.getenv("KAFKA_SECURITY_PROTOCOL", "SASL_PLAINTEXT"),
        "sasl.mechanism": "SCRAM-SHA-512", "sasl.username": USERNAME,
        "sasl.password": PASSWORD, "linger.ms": 50,
    })
    vehicles = {cfg["vid"]: Vehicle(**cfg) for cfg in FLEET.values()}
    last_publish = {vid: 0.0 for vid in vehicles}
    last_tick = time.monotonic()
    dt = 1.0

    print(f"[simulator] Started - prefix: {PREFIX}")
    print(f"[simulator] Kafka:   {BOOTSTRAP} as {USERNAME}")
    print(f"[simulator] Topic:   {T_TOPIC}")
    print(
        f"[simulator] Fleet:   {len(vehicles)} vehicles, "
        f"{STOPS_EACH} internal waypoints each, routes: {route_source}"
    )
    print("[simulator] Fields:  received telematics only; no cargo profile")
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
        tick = time.monotonic()
        elapsed = tick - last_tick
        last_tick = tick
        for v in vehicles.values():
            v.advance(elapsed)
            if now - last_publish[v.vid] >= TELEMETRY_EVERY:
                publish(v.vid, telemetry_event(v))
                last_publish[v.vid] = now
        producer.flush(0)
        time.sleep(dt)

    producer.flush(5)
    print("[simulator] Done.")


if __name__ == "__main__":
    main()
