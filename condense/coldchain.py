"""Shared event-time cold-chain rules. No Kafka or Condense SDK dependency.

SQLite is the local state/outbox cache. Telemetry carries recovery checkpoints
that runners restore from Kafka on startup. Recovery is bounded by Kafka topic
retention and requires one processor replica; this is not distributed state.
"""

import hashlib
import json
import math
import sqlite3
import time
from datetime import datetime, timezone

RULE_VERSION = "coldchain-v2"
WINDOW_SECONDS = 60
MIN_COVERAGE_SECONDS = 30
MAX_GAP_SECONDS = 20
STALE_SECONDS = 45
RECOVERY_SECONDS = 30
RECOVERY_MARGIN_C = 0.2
PREDICTION_HORIZON_MINUTES = 10
STREAM_TRANSITION_LIMIT = 128  # transport/checkpoint bound, not a fleet limit


def iso(seconds):
    return datetime.fromtimestamp(seconds, timezone.utc).isoformat()


def event_seconds(value):
    if isinstance(value, bool) or value is None:
        raise ValueError("Missing or invalid event timestamp")
    try:
        if isinstance(value, (int, float)):
            seconds = float(value)
            if seconds > 100_000_000_000:  # Unix milliseconds
                seconds /= 1000
        else:
            parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
            if parsed.tzinfo is None:
                raise ValueError("Timestamp must include a timezone")
            seconds = parsed.timestamp()
        if not math.isfinite(seconds) or seconds <= 0:
            raise ValueError("Timestamp must be a positive finite epoch")
        iso(seconds)  # also reject out-of-range datetime values
        return seconds
    except (TypeError, OverflowError, OSError) as exc:
        raise ValueError("Invalid event timestamp") from exc


def number(value, field):
    if isinstance(value, bool):
        raise ValueError(f"Invalid {field}")
    try:
        result = float(value)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"Missing or invalid {field}") from exc
    if not math.isfinite(result):
        raise ValueError(f"Non-finite {field}")
    return result


def normalize(raw):
    if not isinstance(raw, dict):
        raise ValueError("Expected a JSON object")
    vid = str(raw.get("vehicle_id", raw.get("vehicleId", ""))).strip()
    if not vid or vid == "None":
        raise ValueError("Missing vehicle ID")
    ts = event_seconds(raw.get("timestamp", raw.get("event_time")))
    telematics = "temperature_celsius" not in raw
    temp = (number(raw.get("engineTemp"), "engineTemp") - 100 if telematics
            else number(raw.get("temperature_celsius"), "temperature_celsius"))
    setpoint = number(raw.get("setpoint_celsius", -20 if telematics else None), "setpoint_celsius")
    lower = number(raw.get("min_allowed_celsius", setpoint - 5), "min_allowed_celsius")
    upper = number(raw.get("max_allowed_celsius", setpoint + 2), "max_allowed_celsius")
    if not lower < setpoint < upper:
        raise ValueError("Invalid cargo temperature bounds")
    loc = raw.get("location") or {}
    if not isinstance(loc, dict):
        raise ValueError("Invalid location")
    lat, lon = raw.get("latitude", loc.get("lat")), raw.get("longitude", loc.get("lon"))
    if lat is not None and lon is not None:
        lat, lon = number(lat, "latitude"), number(lon, "longitude")
        if not (-90 <= lat <= 90 and -180 <= lon <= 180):
            raise ValueError("Invalid GPS coordinates")
    else:
        lat = lon = None
    # Missing sensor observations are not inferred from temperature or speed.
    door = raw.get("door_state")
    if door == "close":
        door = "closed"
    if door not in ("open", "closed"):
        observed = raw.get("door_open")
        door = "open" if observed is True else "closed" if observed is False else "unknown"
    refrigeration = raw.get("refrigeration_state", "unknown")
    fingerprint = hashlib.sha256(json.dumps(raw, sort_keys=True, allow_nan=False).encode()).hexdigest()[:24]
    return {
        "event_id": str(raw.get("event_id") or f"EVT-{fingerprint}"),
        "vehicle_id": vid, "vehicle_name": raw.get("vehicle_name") or f"Truck-{vid[-4:]}",
        "cargo_type": raw.get("cargo_type", "synthetic_pharmaceuticals"),
        "timestamp": iso(ts), "event_time_seconds": ts,
        "temperature_celsius": temp, "setpoint_celsius": setpoint,
        "min_allowed_celsius": lower, "max_allowed_celsius": upper,
        "deviation": round(temp - setpoint, 3), "latitude": lat, "longitude": lon,
        "speed_kmh": raw.get("speed_kmh", raw.get("speed")),
        "door_state": door, "door_open": None if door == "unknown" else door == "open",
        "refrigeration_state": refrigeration if refrigeration else "unknown",
        "temperature_source": "synthetic_engine_temp_mapping" if telematics else raw.get("temperature_source", "cargo_sensor"),
        "simulated": telematics or raw.get("simulated") is True,
        "cargo_profile_source": raw.get("cargo_profile_source", "configured_demo_bounds"),
        "rule_version": RULE_VERSION,
    }


def trend(readings):
    if len(readings) < 3 or readings[-1][0] - readings[0][0] < MIN_COVERAGE_SECONDS:
        return 0.0, False
    if any(b[0] - a[0] > MAX_GAP_SECONDS for a, b in zip(readings, readings[1:])):
        return 0.0, False
    # Least-squares fit with relative timestamps avoids catastrophic cancellation.
    xs = [r[0] - readings[0][0] for r in readings]
    ys = [r[1] for r in readings]
    mx, my = sum(xs) / len(xs), sum(ys) / len(ys)
    denominator = sum((x - mx) ** 2 for x in xs)
    return sum((x - mx) * (y - my) for x, y in zip(xs, ys)) / denominator * 60, True


class Engine:
    def __init__(self, path):
        self.db = sqlite3.connect(path)
        self.db.execute("CREATE TABLE IF NOT EXISTS states (vehicle_id TEXT PRIMARY KEY, payload TEXT NOT NULL)")
        self.db.execute("CREATE TABLE IF NOT EXISTS outbox (event_id TEXT PRIMARY KEY, payload TEXT NOT NULL)")
        self.db.commit()

    def close(self):
        self.db.close()

    def _state(self, vid):
        row = self.db.execute("SELECT payload FROM states WHERE vehicle_id=?", (vid,)).fetchone()
        return json.loads(row[0]) if row else {"last_ts": 0, "history": [], "incident": None, "sensors": {}}

    def pending(self):
        return [(row[0], json.loads(row[1])) for row in self.db.execute("SELECT event_id,payload FROM outbox ORDER BY rowid")]

    def acknowledge(self, event_id):
        with self.db:
            self.db.execute("DELETE FROM outbox WHERE event_id=?", (event_id,))

    def restore_checkpoint(self, telemetry):
        """Restore the latest retained state and replayable outputs after disk loss.

        A checkpoint is published before alert/evidence delivery. Carry those
        outputs with it so an interrupted delivery can be retried with stable IDs.
        The API deduplicates replay; this provides at-least-once, not exactly-once.
        """
        checkpoint = telemetry.get("_checkpoint")
        if not isinstance(checkpoint, dict) or checkpoint.get("version") != 1:
            return False
        if telemetry.get("rule_version") != RULE_VERSION:
            return False
        vid = str(telemetry["vehicle_id"])
        state = dict(checkpoint["state"])
        ts = event_seconds(telemetry["timestamp"])
        if state.get("last_ts") != ts:
            raise ValueError("Checkpoint timestamp mismatch")
        if self._state(vid)["last_ts"] >= ts:
            return False
        incident = telemetry.get("incident")
        state["incident"] = incident if incident and incident.get("status") == "open" else None
        outputs = {"telemetry": telemetry, "alert": checkpoint.get("alert"), "evidence": checkpoint.get("evidence")}
        with self.db:
            self.db.execute("INSERT OR REPLACE INTO states VALUES (?,?)", (vid, json.dumps(state)))
            self.db.execute("INSERT OR REPLACE INTO outbox VALUES (?,?)", (f"{vid}:{telemetry['event_id']}", json.dumps(outputs)))
        return True

    def update_sensor(self, vid, timestamp, field, value):
        if field not in ("door_state", "gps"):
            raise ValueError("Unsupported sensor")
        ts = event_seconds(timestamp)
        if ts > time.time() + 5:
            raise ValueError("Sensor timestamp is in the future")
        state = self._state(vid)
        old = state["sensors"].get(field)
        if old and ts <= old["ts"]:
            return
        state["sensors"][field] = {"ts": ts, "value": value}
        with self.db:
            self.db.execute("INSERT OR REPLACE INTO states VALUES (?,?)", (vid, json.dumps(state)))

    def process(self, raw, now=None):
        now = time.time() if now is None else now
        msg = normalize(raw)
        ts, vid, temp = msg["event_time_seconds"], msg["vehicle_id"], msg["temperature_celsius"]
        if ts > now + 5:
            raise ValueError("Event timestamp is in the future")
        state = self._state(vid)
        # Late / duplicate samples must not rewind live state or create incidents.
        if ts <= state["last_ts"] or msg["event_id"] in state.get("recent_event_ids", []):
            return None
        for field, observation in state["sensors"].items():
            if 0 <= ts - observation["ts"] <= STALE_SECONDS:
                if field == "door_state" and msg["door_state"] == "unknown":
                    msg["door_state"] = observation["value"]
                    msg["door_open"] = observation["value"] == "open"
                elif field == "gps":
                    msg["latitude"], msg["longitude"] = observation["value"]
        history = [r for r in state["history"] if r[0] >= ts - WINDOW_SECONDS]
        history.append([ts, temp])
        rate, ready = trend(history)
        ready = ready and now - ts <= STALE_SECONDS
        if not ready:
            rate = 0.0
        lower, upper = msg["min_allowed_celsius"], msg["max_allowed_celsius"]
        incident = state["incident"]
        actual = "hot" if temp >= upper else "cold" if temp <= lower else None
        eta = (upper - temp) / rate if rate > 0 else None
        if actual:
            severity = "active_breach" if actual == "hot" else "cold_breach"
            state["recovery_since"] = None
        elif incident and incident["excursion_type"]:
            # Returning from an actual excursion is recovery, not a new slope alarm.
            # Dwell time requires contiguous, fresh samples inside hysteresis bounds.
            safely_inside = lower + RECOVERY_MARGIN_C < temp < upper - RECOVERY_MARGIN_C
            continuous = ts - state["last_ts"] <= MAX_GAP_SECONDS and now - ts <= STALE_SECONDS
            if not safely_inside or not continuous:
                state["recovery_since"] = None
            elif state.get("recovery_since") is None:
                state["recovery_since"] = ts
            recovered = state.get("recovery_since") is not None and ts - state["recovery_since"] >= RECOVERY_SECONDS
            severity = "normal" if recovered else "recovering"
            if recovered:
                # Don't let pre-recovery cold samples create an apparent warming
                # prediction immediately after a completed safe dwell.
                history = [r for r in history if r[0] >= state["recovery_since"]]
                rate, ready = trend(history)
                ready = ready and now - ts <= STALE_SECONDS
                if not ready:
                    rate = 0.0
        elif ready and rate >= 0.30 and eta is not None and 0 < eta <= PREDICTION_HORIZON_MINUTES:
            severity = "predicted_breach"
        elif ready and rate >= 0.15:
            severity = "warning"
        else:
            severity = "normal"
        cause = ("excessive_cooling" if actual == "cold" else
                 "door_open" if msg["door_state"] == "open" and severity != "normal" else
                 "suspected_cooling_issue" if severity in ("active_breach", "warning", "predicted_breach") else
                 "unknown" if severity == "recovering" else "normal_operation")
        if incident is None and severity != "normal":
            identity = hashlib.sha256(f"{vid}:{msg['event_id']}:{RULE_VERSION}".encode()).hexdigest()[:16]
            incident = {
                "incident_id": f"INC-{identity}", "vehicle_id": vid,
                "vehicle_name": msg["vehicle_name"], "cargo_type": msg["cargo_type"],
                "start_time": msg["timestamp"], "last_event_time": msg["timestamp"],
                "end_time": None, "status": "open", "severity": severity,
                "excursion_type": None, "breach_start": None,
                "min_temperature": temp, "max_temperature": temp, "cause": cause,
                "events": [], "rule_version": RULE_VERSION, "simulated": msg["simulated"],
                "min_allowed_celsius": lower, "max_allowed_celsius": upper,
                "setpoint_celsius": msg["setpoint_celsius"],
            }
        alert = evidence = None
        if incident:
            previous = incident["events"][-1]["severity"] if incident["events"] else None
            incident.update(last_event_time=msg["timestamp"], severity=severity,
                            min_temperature=min(incident["min_temperature"], temp),
                            max_temperature=max(incident["max_temperature"], temp))
            if actual:
                kind = incident["excursion_type"]
                incident["excursion_type"] = actual if not kind or kind == actual else "mixed"
                if incident["breach_start"] is None:
                    incident["breach_start"] = msg["timestamp"]
                    incident["cause"] = cause
            if previous != severity:
                alert = {
                    "alert_id": f"ALT-{incident['incident_id']}-{msg['event_id']}",
                    "incident_id": incident["incident_id"], "vehicle_id": vid,
                    "vehicle_name": msg["vehicle_name"], "cargo_type": msg["cargo_type"],
                    "timestamp": msg["timestamp"], "severity": severity, "cause": cause,
                    "current_temp": temp, "setpoint_celsius": msg["setpoint_celsius"],
                    "predicted_breach_minutes": round(eta, 2) if severity == "predicted_breach" else None,
                    "message": f"{severity.replace('_', ' ')} — {temp:.1f}°C; cause: {cause.replace('_', ' ')}",
                }
                incident["events"].append(alert)
                incident["event_count"] = incident.get("event_count", len(incident["events"]) - 1) + 1
                incident["events"] = incident["events"][-STREAM_TRANSITION_LIMIT:]
            if severity == "normal":
                incident.update(status="resolved", end_time=msg["timestamp"])
                if incident["excursion_type"]:
                    kind = incident["excursion_type"]
                    evidence = {
                        "evidence_id": f"EVD-{incident['incident_id']}", "incident_id": incident["incident_id"],
                        "vehicle_id": vid, "vehicle_name": msg["vehicle_name"], "cargo_type": msg["cargo_type"],
                        "timestamp": msg["timestamp"], "breach_start": incident["breach_start"],
                        "breach_end": msg["timestamp"],
                        "incident_type": {"hot": "temperature_breach_resolved", "cold": "cold_breach_resolved", "mixed": "mixed_excursion_resolved"}[kind],
                        "min_temperature": incident["min_temperature"], "max_temperature": incident["max_temperature"],
                        "peak_temperature": incident["min_temperature"] if kind == "cold" else incident["max_temperature"],
                        "cause": incident["cause"], "regulatory_risk": "UNASSESSED",
                        "setpoint_celsius": msg["setpoint_celsius"], "rule_version": RULE_VERSION,
                        "min_allowed_celsius": incident["min_allowed_celsius"],
                        "max_allowed_celsius": incident["max_allowed_celsius"],
                        "document_status": "final", "incident_status": "resolved", "report_source": "processor",
                        "simulated": incident["simulated"], "latitude": msg["latitude"], "longitude": msg["longitude"],
                    }
        telemetry = {
            **msg, "event_type": "telemetry", "last_updated": msg["timestamp"],
            "processed_at": iso(now), "severity": severity, "cause": cause,
            "rate_of_change_per_min": round(rate, 4), "trend_ready": ready,
            "predicted_breach_minutes": round(eta, 2) if severity == "predicted_breach" else None,
            "incident": incident,
        }
        outputs = {"telemetry": telemetry, "alert": alert, "evidence": evidence}
        recent_ids = [*state.get("recent_event_ids", []), msg["event_id"]][-1000:]
        state.update(last_ts=ts, history=history, recent_event_ids=recent_ids,
                     incident=incident if severity != "normal" else None)
        telemetry["_checkpoint"] = {
            "version": 1,
            # The incident is already present in telemetry; don't duplicate its
            # full event timeline in the state checkpoint.
            "state": {key: value for key, value in state.items() if key != "incident"},
            "alert": alert, "evidence": evidence,
        }
        with self.db:
            self.db.execute("INSERT OR REPLACE INTO states VALUES (?,?)", (vid, json.dumps(state)))
            self.db.execute("INSERT OR REPLACE INTO outbox VALUES (?,?)", (f"{vid}:{msg['event_id']}", json.dumps(outputs)))
        return outputs


def restore_kafka_checkpoints(engine, reader, topic, partition_type, timeout=120):
    """Replay a fixed retained-topic snapshot, without joining/committing a group.

    `reader` is a kafka-python consumer. Only each vehicle's newest checkpoint
    is restored, avoiding replaying every historical output on each startup.
    Fail closed if restoration times out; do not process input with partial state.
    """
    partitions = reader.partitions_for_topic(topic)
    if partitions is None:
        raise RuntimeError(f"Checkpoint topic unavailable: {topic}")
    assignments = [partition_type(topic, partition) for partition in sorted(partitions)]
    if not assignments:
        return 0
    starts, ends = reader.beginning_offsets(assignments), reader.end_offsets(assignments)
    reader.assign(assignments)
    for partition in assignments:
        reader.seek(partition, starts[partition])
    latest = {}
    deadline = time.monotonic() + timeout
    while any(reader.position(partition) < ends[partition] for partition in assignments):
        if time.monotonic() > deadline:
            raise RuntimeError("Kafka checkpoint restoration timed out; input consumption not started")
        for partition, messages in reader.poll(timeout_ms=1000, max_records=500).items():
            for message in messages:
                if message.offset >= ends[partition]:
                    continue
                telemetry = json.loads(message.value.decode())
                if not isinstance(telemetry, dict) or not isinstance(telemetry.get("_checkpoint"), dict):
                    continue
                if telemetry.get("rule_version") != RULE_VERSION:
                    continue
                vid = str(telemetry["vehicle_id"])
                if vid not in latest or event_seconds(telemetry["timestamp"]) > event_seconds(latest[vid]["timestamp"]):
                    latest[vid] = telemetry
    return sum(engine.restore_checkpoint(telemetry) for telemetry in latest.values())
