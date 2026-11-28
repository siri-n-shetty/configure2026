"""
ColdChain Processor — Condense Custom Transform
Uses kafka-python (pure Python, no compiled extensions).
"""

import json
import os
import signal
import time
from collections import defaultdict, deque
from datetime import datetime, timezone

from kafka import KafkaConsumer, KafkaProducer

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
BREACH_DEVIATION = 2.0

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
        "latitude":            loc.get("lat"),
        "longitude":           loc.get("lon"),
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

    if dev >= BREACH_DEVIATION:
        severity = "active_breach"
    elif rate >= RATE_CRIT:
        severity = "predicted_breach"
    elif rate >= RATE_WARN:
        severity = "warning"
    else:
        severity = "normal"

    cause = "refrigeration_failure" if rate >= RATE_WARN else "normal_operation"

    pub(OUT_TELEMETRY, vid, {
        **msg,
        "event_type":             "telemetry",
        "severity":               severity,
        "cause":                  cause,
        "rate_of_change_per_min": round(rate, 3),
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
        if severity == "active_breach" and breach_start[vid] is None:
            breach_start[vid] = now_iso()

    elif severity == "normal" and prev not in ("normal", None):
        active_severity[vid] = "normal"
        if breach_start[vid]:
            pub(OUT_COMPLIANCE, vid, {
                "event_type":       "compliance",
                "evidence_id":      f"EVD-{vid}-{int(time.time())}",
                "vehicle_id":       vid,
                "vehicle_name":     msg["vehicle_name"],
                "cargo_type":       msg["cargo_type"],
                "timestamp":        now_iso(),
                "incident_type":    "temperature_breach_resolved",
                "breach_start":     breach_start[vid],
                "breach_end":       now_iso(),
                "peak_temperature": round(temp, 2),
                "setpoint_celsius": setpoint,
                "cause":            cause,
                "regulatory_risk":  "HIGH",
                "latitude":         msg.get("latitude"),
                "longitude":        msg.get("longitude"),
            })
            breach_start[vid] = None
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
