"""
ColdChain Processor — Condense Custom Transform
Uses kafka-python (pure Python, no compiled extensions).
"""

import json
import math
import os
import signal
import time
from collections import defaultdict, deque
from datetime import datetime, timezone

from kafka import KafkaConsumer, KafkaProducer

# ── UK routes — vehicles interpolate along these in a 20-min ping-pong cycle ─
UK_ROUTES: dict[str, list[tuple[float, float]]] = {
    "20101090": [(51.5074,  0.4714), (52.0406, -0.7594), (52.4862, -1.8904), (53.4808, -2.2426)],  # London → Bedford → Birmingham → Manchester
    "20101091": [(51.4700, -0.4543), (51.3758, -1.1700), (51.4545, -2.5879), (50.7184, -3.5339)],  # Heathrow → Basingstoke → Bristol → Exeter
    "20101092": [(52.4862, -1.8904), (52.6369, -1.1398), (53.0000, -1.3000), (53.8008, -1.5491)],  # Birmingham → Leicester → Nottingham → Leeds
    "20101093": [(53.4808, -2.2426), (53.5465, -2.6354), (53.4084, -2.9916), (53.2667, -2.9800)],  # Manchester → Wigan → Liverpool → Chester
    "20101094": [(51.4545, -2.5879), (51.4816, -3.1791), (51.6214, -3.9436), (51.6936, -4.1070)],  # Bristol → Cardiff → Swansea → Llanelli
}
UK_FALLBACKS = [(51.5074, -0.1278), (53.4808, -2.2426), (52.4862, -1.8904)]

def route_position(vid: str, t: float, raw_lat, raw_lon) -> tuple[float, float]:
    """Return UK GPS position, interpolated along vehicle's planned route."""
    if raw_lat is not None and raw_lon is not None:
        if 49.0 <= float(raw_lat) <= 61.0 and -8.0 <= float(raw_lon) <= 2.0:
            return float(raw_lat), float(raw_lon)
    route = UK_ROUTES.get(vid, [UK_FALLBACKS[abs(hash(vid)) % len(UK_FALLBACKS)]])
    if len(route) < 2:
        return route[0]
    # 20-min cycle, staggered by vehicle so they're not in sync
    cycle = 1200.0
    offset = (abs(hash(vid)) % 1200) / 1200.0
    t_norm = ((t / cycle) + offset) % 1.0
    progress = 1.0 - abs(2.0 * t_norm - 1.0)   # ping-pong 0→1→0
    n = len(route) - 1
    seg = progress * n
    idx = min(int(seg), n - 1)
    frac = seg - idx
    lat = route[idx][0] + (route[idx + 1][0] - route[idx][0]) * frac
    lon = route[idx][1] + (route[idx + 1][1] - route[idx][1]) * frac
    # ±50 m GPS jitter
    lat += math.sin(t * 1.7 + hash(vid) * 0.001) * 0.0005
    lon += math.cos(t * 1.3 + hash(vid) * 0.001) * 0.0005
    return round(lat, 5), round(lon, 5)

# ── Config ────────────────────────────────────────────────────────────────────

BOOTSTRAP = os.getenv("KAFKA_BOOTSTRAP_SERVERS", "20.219.168.118:9093")
USERNAME  = os.getenv("KAFKA_USERNAME",           "git-configure")
PASSWORD  = os.getenv("KAFKA_PASSWORD",           "")
PREFIX    = os.getenv("TEAM_PREFIX",              "git-configure_")

IN_TEMP        = f"{PREFIX}cold-chain.temperature"
OUT_TELEMETRY  = f"{PREFIX}cold-chain.telemetry"
OUT_ALERTS     = f"{PREFIX}cold-chain.alerts"
OUT_COMPLIANCE = f"{PREFIX}cold-chain.compliance"

# ── Thresholds ────────────────────────────────────────────────────────────────

WINDOW_SIZE      = 12
RATE_WARN        = 0.15
RATE_CRIT        = 0.30
BREACH_DEVIATION = 2.0    # °C above setpoint  → active_breach (overheating)
COLD_DEVIATION   = 5.0    # °C below setpoint  → cold_breach  (excessive cooling)

TELEMATICS_OFFSET   = 100.0
TELEMATICS_SETPOINT = -20.0

# ── Kafka ─────────────────────────────────────────────────────────────────────

KAFKA_CFG = dict(
    bootstrap_servers=BOOTSTRAP,
    security_protocol="SASL_PLAINTEXT",
    sasl_mechanism="SCRAM-SHA-512",
    sasl_plain_username=USERNAME,
    sasl_plain_password=PASSWORD,
)

consumer = KafkaConsumer(
    IN_TEMP,
    **KAFKA_CFG,
    group_id=f"{PREFIX}condense-processor",
    auto_offset_reset="latest",
    enable_auto_commit=True,
)

producer = KafkaProducer(**KAFKA_CFG)

# ── Per-vehicle state ─────────────────────────────────────────────────────────

temp_history    = defaultdict(lambda: deque(maxlen=WINDOW_SIZE))
active_severity = defaultdict(lambda: "normal")
breach_start    = defaultdict(lambda: None)
breach_cause    = defaultdict(lambda: "unknown")
breach_peak     = defaultdict(lambda: None)   # max temp during hot breach / min during cold

# ── Helpers ───────────────────────────────────────────────────────────────────

def now_iso():
    return datetime.now(timezone.utc).isoformat()

def pub(topic, vid, payload):
    producer.send(topic, key=vid.encode(), value=json.dumps(payload).encode())

def normalize(raw):
    if "vehicle_id" in raw and "temperature_celsius" in raw:
        return raw
    vid      = str(raw.get("vehicleId", "UNKNOWN"))
    loc      = raw.get("location", {})
    engine_t = float(raw.get("engineTemp", TELEMATICS_SETPOINT + TELEMATICS_OFFSET))
    refrig_t = round(engine_t - TELEMATICS_OFFSET, 2)
    ts_unix  = raw.get("timestamp", 0)
    try:
        ts = datetime.fromtimestamp(ts_unix, tz=timezone.utc).isoformat()
    except Exception:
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

# ── Core processing ───────────────────────────────────────────────────────────

def process(raw):
    msg      = normalize(raw)
    vid      = msg["vehicle_id"]
    temp     = msg["temperature_celsius"]
    setpoint = msg["setpoint_celsius"]
    dev      = temp - setpoint

    temp_history[vid].append((time.time(), temp))
    hist = list(temp_history[vid])
    rate = 0.0
    if len(hist) >= 3:
        t_span  = hist[-1][0] - hist[0][0]
        t_delta = hist[-1][1] - hist[0][1]
        rate    = (t_delta / t_span * 60) if t_span > 0 else 0.0

    # ── Severity: check BOTH upper and lower bounds ────────────────────────
    if dev >= BREACH_DEVIATION:
        severity = "active_breach"
    elif dev <= -COLD_DEVIATION:
        severity = "cold_breach"
    elif rate >= RATE_CRIT:
        severity = "predicted_breach"
    elif rate >= RATE_WARN:
        severity = "warning"
    else:
        severity = "normal"

    if dev <= -COLD_DEVIATION:
        cause = "excessive_cooling"
    elif rate >= RATE_WARN:
        cause = "refrigeration_failure"
    else:
        cause = "normal_operation"

    pub(OUT_TELEMETRY, vid, {
        **msg,
        "event_type":             "telemetry",
        "severity":               severity,
        "cause":                  cause,
        "rate_of_change_per_min": round(rate, 3),
        "min_allowed_celsius":    round(setpoint - COLD_DEVIATION, 1),
        "max_allowed_celsius":    round(setpoint + BREACH_DEVIATION, 1),
    })

    prev = active_severity[vid]

    if severity != "normal" and severity != prev:
        active_severity[vid] = severity
        mins = None
        if severity == "predicted_breach" and rate > 0:
            mins = round((BREACH_DEVIATION - dev) / rate, 1)
        pub(OUT_ALERTS, vid, {
            "event_type":               "alert",
            "alert_id":                 f"ALT-{vid}-{int(time.time())}",
            "vehicle_id":               vid,
            "vehicle_name":             msg["vehicle_name"],
            "cargo_type":               msg["cargo_type"],
            "timestamp":                now_iso(),
            "severity":                 severity,
            "cause":                    cause,
            "current_temp":             round(temp, 2),
            "setpoint_celsius":         setpoint,
            "rate_of_change_per_min":   round(rate, 3),
            "predicted_breach_minutes": mins,
            "latitude":                 msg.get("latitude"),
            "longitude":                msg.get("longitude"),
            "message": (
                f"[{vid}] {severity.replace('_', ' ').upper()} — "
                f"{cause.replace('_', ' ')} "
                f"(temp {temp:.1f}°C, setpoint {setpoint}°C)"
            ),
        })
        print(f"[coldchain] ALERT {severity} — {msg['vehicle_name']}: {temp:.1f}°C")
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
        # Fire recovery alert so the frontend can close the incident
        pub(OUT_ALERTS, vid, {
            "event_type":               "alert",
            "alert_id":                 f"ALT-{vid}-{int(time.time())}",
            "vehicle_id":               vid,
            "vehicle_name":             msg["vehicle_name"],
            "cargo_type":               msg["cargo_type"],
            "timestamp":                now_iso(),
            "severity":                 "normal",
            "cause":                    "normal_operation",
            "current_temp":             round(temp, 2),
            "setpoint_celsius":         setpoint,
            "rate_of_change_per_min":   round(rate, 3),
            "predicted_breach_minutes": None,
            "latitude":                 msg.get("latitude"),
            "longitude":                msg.get("longitude"),
            "message":                  f"[{vid}] RECOVERED — temperature returned to safe range ({temp:.1f}°C)",
        })
        if breach_start[vid]:
            peak = breach_peak[vid] if breach_peak[vid] is not None else temp
            incident_type = (
                "cold_breach_resolved" if prev == "cold_breach"
                else "temperature_breach_resolved"
            )
            pub(OUT_COMPLIANCE, vid, {
                "event_type":       "compliance",
                "evidence_id":      f"EVD-{vid}-{int(time.time())}",
                "vehicle_id":       vid,
                "vehicle_name":     msg["vehicle_name"],
                "cargo_type":       msg["cargo_type"],
                "timestamp":        now_iso(),
                "incident_type":    incident_type,
                "breach_start":     breach_start[vid],
                "breach_end":       now_iso(),
                "peak_temperature": round(peak, 2),
                "setpoint_celsius": setpoint,
                "cause":            breach_cause[vid],
                "regulatory_risk":  "HIGH",
                "latitude":         msg.get("latitude"),
                "longitude":        msg.get("longitude"),
            })
            breach_start[vid] = None
            breach_cause[vid] = "unknown"
            breach_peak[vid]  = None
            print(f"[coldchain] Compliance doc generated for {vid}")

# ── Main ──────────────────────────────────────────────────────────────────────

running = True

def stop(sig, frame):
    global running
    running = False

signal.signal(signal.SIGINT,  stop)
signal.signal(signal.SIGTERM, stop)

print(f"[coldchain] Started — consuming {IN_TEMP}")
print(f"[coldchain] Writing to {OUT_TELEMETRY}, {OUT_ALERTS}, {OUT_COMPLIANCE}")

while running:
    records = consumer.poll(timeout_ms=1000)
    for tp, messages in records.items():
        for msg in messages:
            if not running:
                break
            try:
                process(json.loads(msg.value.decode()))
            except Exception as exc:
                print(f"[coldchain] Error: {exc}")

producer.flush()
consumer.close()
print("[coldchain] Done.")
