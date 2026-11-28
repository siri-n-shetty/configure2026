"""
Cold-Chain Vehicle Simulator
Publishes temperature, door, and GPS events to Kafka for Condense to process.

Demo scenarios (auto-trigger):
  t+120s  V003 PharmaExpress-01 — refrigeration unit failure (vaccines, -20°C)
  t+300s  V005 BioCourier-01    — door left open at unscheduled stop
  t+360s  V005 door closes
  t+600s  V003 repaired, recovering
"""

import json
import math
import os
import random
import signal
import time
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import List, Tuple

from confluent_kafka import Producer
from dotenv import load_dotenv

load_dotenv()

BOOTSTRAP   = os.getenv("KAFKA_BOOTSTRAP_SERVERS", "20.219.168.118:9093")
USERNAME    = os.getenv("KAFKA_USERNAME", "git-configure")
PASSWORD    = os.getenv("KAFKA_PASSWORD", "")
PREFIX      = os.getenv("TEAM_PREFIX", "git-configure_")
AMBIENT_C   = float(os.getenv("AMBIENT_TEMP_C", "22"))
TEMP_EVERY  = float(os.getenv("TEMP_INTERVAL_S", "5"))
GPS_EVERY   = float(os.getenv("GPS_INTERVAL_S", "10"))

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
    payload = {**payload, "simulated": True, "temperature_source": "synthetic_cargo_sensor",
               "cargo_profile_source": "configured_demo_bounds"}
    producer.produce(topic, key=vehicle_id.encode(), value=json.dumps(payload).encode())
    producer.poll(0)


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


# ── Routes: (lat, lon, stop_name) ─────────────────────────────────────────────

ROUTES: dict[str, List[Tuple]] = {
    "V001": [
        (51.5074, -0.1278, "London Bridge"),
        (51.5155, -0.0922, "Canary Wharf"),
        (51.5033, -0.1195, "Waterloo"),
        (51.4983, -0.1757, "Chelsea"),
    ],
    "V002": [
        (51.5141, -0.1926, "Paddington"),
        (51.5085, -0.1234, "Southwark"),
        (51.5222, -0.1414, "Kings Cross"),
    ],
    "V003": [
        (51.4875, -0.1211, "Brixton"),
        (51.5131, -0.0981, "Bermondsey"),
        (51.5300, -0.1245, "Islington"),
        (51.5021, -0.2186, "Hammersmith"),
    ],
    "V004": [
        (51.5225, -0.0864, "Stratford"),
        (51.5445, -0.0553, "Ilford"),
        (51.5375, -0.0073, "Barking"),
    ],
    "V005": [
        (51.4761, -0.0001, "Greenwich"),
        (51.4987, -0.1773, "Westminster"),
        (51.5222, -0.0773, "Hackney"),
    ],
}

FLEET = [
    dict(vid="V001", name="MedSupply-01",     cargo="insulin",        setpoint=-20.0),
    dict(vid="V002", name="FreshFood-01",     cargo="fresh_produce",  setpoint=4.0),
    dict(vid="V003", name="PharmaExpress-01", cargo="vaccines",       setpoint=-20.0),
    dict(vid="V004", name="FoodChain-01",     cargo="frozen_goods",   setpoint=-18.0),
    dict(vid="V005", name="BioCourier-01",    cargo="blood_samples",  setpoint=4.0),
]


# ── Vehicle state machine ──────────────────────────────────────────────────────

@dataclass
class Vehicle:
    vid: str
    name: str
    cargo: str
    setpoint: float

    temp: float = field(init=False)
    # normal | door_open | failing | recovering
    state: str = "normal"
    door_open: bool = False
    wp_idx: int = 0
    wp_progress: float = 0.0
    speed_kmh: float = field(init=False)

    def __post_init__(self):
        self.temp = self.setpoint + random.uniform(-0.3, 0.3)
        self.speed_kmh = random.uniform(45, 65)
        self.wp_progress = random.uniform(0, 0.5)

    @property
    def route(self) -> List[Tuple]:
        return ROUTES[self.vid]

    @property
    def location(self) -> Tuple[float, float]:
        r = self.route
        a = r[self.wp_idx % len(r)]
        b = r[(self.wp_idx + 1) % len(r)]
        lat = a[0] + (b[0] - a[0]) * self.wp_progress
        lon = a[1] + (b[1] - a[1]) * self.wp_progress
        return round(lat, 6), round(lon, 6)

    @property
    def stop_name(self) -> str:
        return self.route[self.wp_idx % len(self.route)][2]

    def advance(self, dt: float):
        r = self.route
        a = r[self.wp_idx % len(r)]
        b = r[(self.wp_idx + 1) % len(r)]
        segment_m = math.sqrt((b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2) * 111320
        if segment_m > 10:
            self.wp_progress += (self.speed_kmh / 3.6) * dt / segment_m
        if self.wp_progress >= 1.0:
            self.wp_progress = 0.0
            self.wp_idx = (self.wp_idx + 1) % len(r)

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
        "deviation": round(v.temp - v.setpoint, 2),
        "refrigeration_state": v.state,
        "door_open": v.door_open,
        "latitude": lat,
        "longitude": lon,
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
    vehicles = {cfg["vid"]: Vehicle(**cfg) for cfg in FLEET}

    # Scheduled demo events: (elapsed_seconds, vehicle_id, action)
    demo_events = [
        (120,  "V003", "start_failure"),
        (300,  "V005", "door_open"),
        (360,  "V005", "door_close"),
        (600,  "V003", "repair"),
    ]
    door_opened_at: dict[str, float] = {}

    last_temp = {vid: 0.0 for vid in vehicles}
    last_gps  = {vid: 0.0 for vid in vehicles}
    start     = time.time()
    dt        = 1.0

    print(f"[simulator] Started — prefix: {PREFIX}")
    print(f"[simulator] Kafka:   {BOOTSTRAP} as {USERNAME}")
    print(f"[simulator] Topics:  {T_TOPIC}, {D_TOPIC}, {G_TOPIC}")
    print(f"[simulator] Demo:    V003 failure at t+120s | V005 door-open at t+300s")
    print("─" * 60)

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
                print(f"[simulator] t={elapsed:.0f}s ⚠️  V003 refrigeration FAILURE injected")
            elif action == "door_open":
                v.state = "door_open"
                v.door_open = True
                door_opened_at[vid] = now
                publish(D_TOPIC, vid, door_event(v, "open"))
                print(f"[simulator] t={elapsed:.0f}s 🚪 V005 DOOR OPENED at {v.stop_name}")
            elif action == "door_close":
                dur = int(now - door_opened_at.get(vid, now))
                v.door_open = False
                v.state = "recovering"
                publish(D_TOPIC, vid, door_event(v, "close", duration_s=dur))
                print(f"[simulator] t={elapsed:.0f}s 🚪 V005 DOOR CLOSED (open {dur}s)")
            elif action == "repair":
                v.state = "recovering"
                print(f"[simulator] t={elapsed:.0f}s 🔧 V003 repaired — recovering")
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
