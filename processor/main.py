"""
Cold-Chain Stream Processor — Python fallback / Condense dev mirror

Implements the same logic that the Condense pipeline runs in production:
  - Sliding-window rate-of-change detection on temperature streams
  - Door-event correlation for causal classification
  - Alert routing (warning / predicted_breach / active_breach)
  - Automatic compliance evidence generation on breach resolution

Use this for local development or when Condense is not yet configured.
In production the Condense pipeline replaces this service entirely.
"""

import json
import os
import signal
import time
from collections import defaultdict, deque
from datetime import datetime, timezone

from confluent_kafka import Consumer, Producer
from dotenv import load_dotenv

load_dotenv()

import math

# ── UK routes — vehicles interpolate along these in a 20-min ping-pong cycle ─
UK_ROUTES: dict[str, list[tuple[float, float]]] = {
    "20101090": [(51.5074,  0.4714), (52.0406, -0.7594), (52.4862, -1.8904), (53.4808, -2.2426)],
    "20101091": [(51.4700, -0.4543), (51.3758, -1.1700), (51.4545, -2.5879), (50.7184, -3.5339)],
    "20101092": [(52.4862, -1.8904), (52.6369, -1.1398), (53.0000, -1.3000), (53.8008, -1.5491)],
    "20101093": [(53.4808, -2.2426), (53.5465, -2.6354), (53.4084, -2.9916), (53.2667, -2.9800)],
    "20101094": [(51.4545, -2.5879), (51.4816, -3.1791), (51.6214, -3.9436), (51.6936, -4.1070)],
}
UK_FALLBACKS = [(51.5074, -0.1278), (53.4808, -2.2426), (52.4862, -1.8904)]

def route_position(vid: str, t: float, raw_lat, raw_lon) -> tuple[float, float]:
    if raw_lat is not None and raw_lon is not None:
        if 49.0 <= float(raw_lat) <= 61.0 and -8.0 <= float(raw_lon) <= 2.0:
            return float(raw_lat), float(raw_lon)
    route = UK_ROUTES.get(vid, [UK_FALLBACKS[abs(hash(vid)) % len(UK_FALLBACKS)]])
    if len(route) < 2:
        return route[0]
    cycle  = 1200.0
    offset = (abs(hash(vid)) % 1200) / 1200.0
    t_norm = ((t / cycle) + offset) % 1.0
    progress = 1.0 - abs(2.0 * t_norm - 1.0)
    n   = len(route) - 1
    seg = progress * n
    idx = min(int(seg), n - 1)
    frac = seg - idx
    lat = route[idx][0] + (route[idx + 1][0] - route[idx][0]) * frac
    lon = route[idx][1] + (route[idx + 1][1] - route[idx][1]) * frac
    lat += math.sin(t * 1.7 + hash(vid) * 0.001) * 0.0005
    lon += math.cos(t * 1.3 + hash(vid) * 0.001) * 0.0005
    return round(lat, 5), round(lon, 5)

BOOTSTRAP = os.getenv("KAFKA_BOOTSTRAP_SERVERS", "20.219.168.118:9093")
USERNAME  = os.getenv("KAFKA_USERNAME", "git-configure")
PASSWORD  = os.getenv("KAFKA_PASSWORD", "")
PREFIX    = os.getenv("TEAM_PREFIX", "git-configure_")

IN_TEMP   = f"{PREFIX}cold-chain.temperature"
IN_DOORS  = f"{PREFIX}cold-chain.doors"
IN_GPS    = f"{PREFIX}cold-chain.gps"

OUT_ALERTS     = f"{PREFIX}cold-chain.alerts"
OUT_COMPLIANCE = f"{PREFIX}cold-chain.compliance"
OUT_TELEMETRY  = f"{PREFIX}cold-chain.telemetry"

# Thresholds — keep in sync with condense/pipeline.yaml
WINDOW_READINGS  = 12
RATE_WARN        = 0.15
RATE_CRIT        = 0.30
BREACH_DEVIATION = 2.0    # °C above setpoint  → active_breach
COLD_DEVIATION   = 5.0    # °C below setpoint  → cold_breach (excessive cooling)

# Telematics schema normalisation
# Condense's Telematics Data Simulator produces engineTemp in °C (normal range ~70-90°C).
# We map it to a cold-chain temperature via:  refrig_temp = engineTemp - 100
#   engineTemp  79°C  →  -21°C  (normal, setpoint -20°C)
#   engineTemp  82°C  →  -18°C  (deviation +2°C = breach threshold)
#   engineTemp  99°C  →   -1°C  (deviation +19°C = active breach)
TELEMATICS_OFFSET   = 100.0   # subtract from engineTemp to get cold-chain temp
TELEMATICS_SETPOINT = -20.0   # frozen pharmaceuticals setpoint

def normalize_to_coldchain(raw: dict) -> dict:
    """Accept both our custom cold-chain schema and Condense Telematics schema."""
    # Already our schema — pass through unchanged
    if "vehicle_id" in raw and "temperature_celsius" in raw:
        return raw

    # ── Condense Telematics Data Simulator schema ──────────────────────────
    vid        = str(raw.get("vehicleId", ""))
    loc        = raw.get("location", {})
    engine_t   = float(raw.get("engineTemp", TELEMATICS_SETPOINT + TELEMATICS_OFFSET))
    refrig_t   = round(engine_t - TELEMATICS_OFFSET, 2)
    ts_unix    = raw.get("timestamp", 0)

    # Telematics timestamp is unix seconds; convert to ISO-8601
    try:
        ts = datetime.fromtimestamp(ts_unix, tz=timezone.utc).isoformat()
    except (OSError, ValueError):
        ts = now_iso()

    lat, lon = route_position(vid, time.time(), loc.get("lat"), loc.get("lon"))

    return {
        "event_type":          "temperature",
        "vehicle_id":          vid,
        "vehicle_name":        f"Truck-{vid[-4:]}",
        "cargo_type":          "pharmaceuticals",
        "timestamp":           ts,
        "temperature_celsius": refrig_t,
        "setpoint_celsius":    TELEMATICS_SETPOINT,
        "deviation":           round(refrig_t - TELEMATICS_SETPOINT, 2),
        "refrigeration_state": "normal",
        "door_open":           False,
        "latitude":            lat,
        "longitude":           lon,
        "speed_kmh":           raw.get("speed"),
    }

KAFKA_CFG = {
    "bootstrap.servers": BOOTSTRAP,
    "security.protocol": "SASL_PLAINTEXT",
    "sasl.mechanism": "SCRAM-SHA-512",
    "sasl.username": USERNAME,
    "sasl.password": PASSWORD,
}

consumer = Consumer({
    **KAFKA_CFG,
    "group.id": f"{PREFIX}processor",
    "auto.offset.reset": "latest",
    "enable.auto.commit": True,
})
consumer.subscribe([IN_TEMP, IN_DOORS, IN_GPS])

producer = Producer(KAFKA_CFG)


def pub(topic: str, vid: str, payload: dict):
    producer.produce(topic, key=vid.encode(), value=json.dumps(payload).encode())
    producer.poll(0)


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


# ── Per-vehicle state ──────────────────────────────────────────────────────────

temp_history  = defaultdict(lambda: deque(maxlen=WINDOW_READINGS))
door_state    = defaultdict(lambda: "closed")
last_gps      = {}
active_severity = defaultdict(lambda: "normal")
breach_start    = defaultdict(lambda: None)
breach_cause    = defaultdict(lambda: "unknown")
breach_peak     = defaultdict(lambda: None)   # max temp during hot / min during cold


# ── Processing functions ───────────────────────────────────────────────────────

def process_temperature(raw: dict):
    msg = normalize_to_coldchain(raw)
    vid      = msg["vehicle_id"]
    temp     = msg["temperature_celsius"]
    setpoint = msg["setpoint_celsius"]
    dev      = temp - setpoint

    temp_history[vid].append((time.time(), temp))
    hist = list(temp_history[vid])

    # Rate of change over the window in °C/min
    rate = 0.0
    if len(hist) >= 3:
        t_span = hist[-1][0] - hist[0][0]
        t_delta = hist[-1][1] - hist[0][1]
        rate = (t_delta / t_span * 60) if t_span > 0 else 0.0

    # ── Severity: check BOTH upper and lower bounds ────────────────────────
    if dev >= BREACH_DEVIATION:
        severity = "active_breach"
    elif dev <= -COLD_DEVIATION:
        severity = "cold_breach"
    elif rate >= RATE_CRIT and door_state[vid] == "closed":
        severity = "predicted_breach"
    elif rate >= RATE_WARN:
        severity = "warning"
    else:
        severity = "normal"

    if dev <= -COLD_DEVIATION:
        cause = "excessive_cooling"
    elif door_state[vid] == "open":
        cause = "door_open"
    elif rate >= RATE_WARN and door_state[vid] == "closed":
        cause = "refrigeration_failure"
    else:
        cause = "normal_operation"

    gps = last_gps.get(vid, {})
    lat = gps.get("latitude") or msg.get("latitude")
    lon = gps.get("longitude") or msg.get("longitude")

    # Enrich and route to telemetry
    pub(OUT_TELEMETRY, vid, {
        **msg,
        "event_type": "telemetry",
        "severity": severity,
        "cause": cause,
        "rate_of_change_per_min": round(rate, 3),
        "latitude": lat,
        "longitude": lon,
        "min_allowed_celsius": round(msg["setpoint_celsius"] - COLD_DEVIATION, 1),
        "max_allowed_celsius": round(msg["setpoint_celsius"] + BREACH_DEVIATION, 1),
    })

    prev = active_severity[vid]

    # Fire alert on severity escalation
    if severity != "normal" and severity != prev:
        active_severity[vid] = severity
        mins_to_breach = None
        if severity == "predicted_breach" and rate > 0:
            mins_to_breach = round((BREACH_DEVIATION - dev) / rate, 1)

        alert = {
            "event_type": "alert",
            "alert_id": f"ALT-{vid}-{int(time.time())}",
            "vehicle_id": vid,
            "vehicle_name": msg["vehicle_name"],
            "cargo_type": msg["cargo_type"],
            "timestamp": now_iso(),
            "severity": severity,
            "cause": cause,
            "current_temp": round(temp, 2),
            "setpoint_celsius": setpoint,
            "rate_of_change_per_min": round(rate, 3),
            "predicted_breach_minutes": mins_to_breach,
            "latitude": lat,
            "longitude": lon,
            "message": _build_message(severity, cause, vid, mins_to_breach, temp, setpoint),
        }
        pub(OUT_ALERTS, vid, alert)
        print(f"[processor] 🚨 ALERT {severity.upper()} — {msg['vehicle_name']}: {alert['message']}")

        if severity in ("active_breach", "cold_breach") and breach_start[vid] is None:
            breach_start[vid] = now_iso()
            breach_cause[vid] = cause

    # ── Track peak throughout the incident ────────────────────────────────
    if severity == "active_breach":
        if breach_peak[vid] is None or temp > breach_peak[vid]:
            breach_peak[vid] = temp
    elif severity == "cold_breach":
        if breach_peak[vid] is None or temp < breach_peak[vid]:
            breach_peak[vid] = temp

    elif severity == "normal" and prev not in ("normal", None):
        active_severity[vid] = "normal"
        pub(OUT_ALERTS, vid, {
            "event_type": "alert",
            "alert_id": f"ALT-{vid}-{int(time.time())}",
            "vehicle_id": vid,
            "vehicle_name": msg["vehicle_name"],
            "cargo_type": msg["cargo_type"],
            "timestamp": now_iso(),
            "severity": "normal",
            "cause": "normal_operation",
            "current_temp": round(temp, 2),
            "setpoint_celsius": setpoint,
            "rate_of_change_per_min": round(rate, 3),
            "predicted_breach_minutes": None,
            "latitude": lat,
            "longitude": lon,
            "message": f"[{vid}] RECOVERED — temperature returned to safe range ({temp:.1f}°C)",
        })
        if breach_start[vid]:
            phi_cargo = msg["cargo_type"] in ("vaccines", "insulin", "blood_samples")
            peak = breach_peak[vid] if breach_peak[vid] is not None else temp
            incident_type = (
                "cold_breach_resolved" if prev == "cold_breach"
                else "temperature_breach_resolved"
            )
            pub(OUT_COMPLIANCE, vid, {
                "event_type": "compliance",
                "evidence_id": f"EVD-{vid}-{int(time.time())}",
                "vehicle_id": vid,
                "vehicle_name": msg["vehicle_name"],
                "cargo_type": msg["cargo_type"],
                "timestamp": now_iso(),
                "incident_type": incident_type,
                "breach_start": breach_start[vid],
                "breach_end": now_iso(),
                "peak_temperature": round(peak, 2),
                "setpoint_celsius": setpoint,
                "cause": breach_cause[vid],
                "regulatory_risk": "HIGH" if phi_cargo else "MEDIUM",
                "latitude": lat,
                "longitude": lon,
            })
            breach_start[vid] = None
            breach_cause[vid] = "unknown"
            breach_peak[vid]  = None
            print(f"[processor] 📋 Compliance document generated for {vid}")


def process_door(msg: dict):
    vid   = msg["vehicle_id"]
    state = msg["door_state"]
    door_state[vid] = state
    pub(OUT_TELEMETRY, vid, {**msg, "event_type": "door_telemetry"})


def process_gps(msg: dict):
    # Handle both schemas: our flat schema and Telematics nested location
    if "vehicleId" in msg:
        vid = str(msg["vehicleId"])
        loc = msg.get("location", {})
        msg = {**msg, "vehicle_id": vid, "latitude": loc.get("lat"), "longitude": loc.get("lon")}
    else:
        vid = msg.get("vehicle_id", "")
    last_gps[vid] = msg
    pub(OUT_TELEMETRY, vid, {**msg, "event_type": "gps_telemetry"})


def _build_message(severity: str, cause: str, vid: str,
                   mins: float, temp: float, setpoint: float) -> str:
    cause_str = cause.replace("_", " ")
    if severity == "predicted_breach":
        t = f"{mins:.0f}" if mins is not None else "?"
        return (f"[{vid}] Predicted breach in {t} min — {cause_str} "
                f"(current {temp:.1f}°C, setpoint {setpoint}°C)")
    if severity == "active_breach":
        return (f"[{vid}] ACTIVE BREACH — {cause_str} "
                f"(temp {temp:.1f}°C, setpoint {setpoint}°C)")
    if severity == "cold_breach":
        return (f"[{vid}] EXCESSIVE COOLING — {cause_str} "
                f"(temp {temp:.1f}°C, min allowed {setpoint - COLD_DEVIATION:.1f}°C)")
    if severity == "warning":
        return f"[{vid}] Warning — temperature rising ({temp:.1f}°C)"
    return ""


# ── Main ───────────────────────────────────────────────────────────────────────

def main():
    print(f"[processor] Listening on {IN_TEMP}, {IN_DOORS}, {IN_GPS}")
    print(f"[processor] Publishing to {OUT_ALERTS}, {OUT_COMPLIANCE}, {OUT_TELEMETRY}")

    running = True

    def stop(sig, frame):
        nonlocal running
        running = False

    signal.signal(signal.SIGINT, stop)
    signal.signal(signal.SIGTERM, stop)

    while running:
        msg = consumer.poll(1.0)
        if msg is None:
            continue
        if msg.error():
            print(f"[processor] Consumer error: {msg.error()}")
            continue
        try:
            data  = json.loads(msg.value().decode())
            topic = msg.topic()
            if topic == IN_TEMP:
                process_temperature(data)
            elif topic == IN_DOORS:
                process_door(data)
            elif topic == IN_GPS:
                process_gps(data)
        except Exception as exc:
            print(f"[processor] Error: {exc}")

    consumer.close()
    producer.flush(5)
    print("[processor] Done.")


if __name__ == "__main__":
    main()
