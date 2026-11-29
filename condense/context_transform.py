"""Cold-chain context processor v7 rules.

This module is deliberately separate from coldchain.py (v6). It turns the four
Condense Data Simulator streams into tagged context events without changing the
temperature rules, and it never publishes planned routes, stops or depots.

Vehicle IDs are discovered from telemetry, or supplied explicitly. Matching
IDs are associated directly; unrelated simulator assets use a labelled demo
index association only. The original asset ID is always preserved. These demo
associations are NOT evidence of a shared physical vehicle or breach cause.
"""

import os
import time
import signal
import tempfile
from pathlib import Path

from kafka import KafkaConsumer, KafkaProducer

import hashlib
import json
import math
import re
from datetime import datetime, timezone

CONTEXT_SOURCE = "coldchain-context-v7"
DEFAULT_ACTIVE_IDS = ()  # no fixed fleet or vehicle-count ceiling
DEMO_SEED_IDS = ("20101090", "20101091", "20101092", "20101093", "20101094")
SOURCES = {
    "vehicle-health": "vehicle-health",
    "driver-behavior": "driver-behavior",
    "logistics": "logistics",
    "geofence": "geofence",
}
SUMMARY_SECONDS = {
    "vehicle-health": 30,
    "driver-behavior": 30,
    "logistics": 60,
}
ZONE_SIZE_DEGREES = 0.02


def _finite(value):
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    return round(float(value), 3) if math.isfinite(value) else None


def normalize_timestamp(value) -> tuple[str, float]:
    """Return a UTC Z timestamp and its event-time seconds."""
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        seconds = float(value) / 1000 if abs(value) > 1e11 else float(value)
    else:
        text = str(value or "").strip().replace("Z", "+00:00")
        parsed = datetime.fromisoformat(text)
        if parsed.tzinfo is None:
            raise ValueError("Timestamp must include a timezone")
        seconds = parsed.timestamp()
    if not math.isfinite(seconds):
        raise ValueError("Invalid timestamp")
    stamp = datetime.fromtimestamp(seconds, timezone.utc)
    return stamp.isoformat().replace("+00:00", "Z"), seconds


def map_vehicle_id(asset_id, active_ids=DEFAULT_ACTIVE_IDS):
    """Deterministically map a simulator asset id onto an active fleet id."""
    ids = list(active_ids)
    text = str(asset_id or "").strip()
    if not text:
        raise ValueError("Missing asset id")
    if not ids or text in ids:
        return text
    match = re.search(r"(\d+)$", text)
    if match:
        index = (int(match.group(1)) - 1) % len(ids)
    else:
        digest = hashlib.sha256(text.encode("utf-8")).digest()
        index = int.from_bytes(digest[:4], "big") % len(ids)
    return ids[index]


def _path(data, dotted, default=None):
    current = data
    for part in dotted.split("."):
        if not isinstance(current, dict) or part not in current:
            return default
        current = current[part]
    return current


def _number(data, dotted):
    return _finite(_path(data, dotted))


def _zone_id(latitude, longitude):
    if isinstance(latitude, bool) or isinstance(longitude, bool) or not isinstance(latitude, (int, float)) or not isinstance(longitude, (int, float)):
        return None
    if not math.isfinite(latitude) or not math.isfinite(longitude) or not (-90 <= latitude <= 90 and -180 <= longitude <= 180):
        return None
    lat_cell = math.floor(latitude / ZONE_SIZE_DEGREES + 1e-9)
    lon_cell = math.floor(longitude / ZONE_SIZE_DEGREES + 1e-9)
    return f"observed-{lat_cell:+04d}-{lon_cell:+04d}"


def _base_event(source, raw, asset_id, timestamp, seconds, vehicle_id, metrics, message, severity):
    event_id = f"ctx-{source}-{asset_id}-{int(seconds * 1000)}"
    return {
        "alert_id": event_id,
        "vehicle_id": vehicle_id,
        "vehicle_name": vehicle_id,
        "timestamp": timestamp,
        "severity": severity,
        "cause": source,
        "current_temp": None,
        "setpoint_celsius": None,
        "predicted_breach_minutes": None,
        "message": message,
        "source": CONTEXT_SOURCE,
        "context_kind": source,
        "source_asset_id": asset_id,
        "run_id": raw.get("run_id"),
        "rule_version": CONTEXT_SOURCE,
        "context": {
            "timestamp": timestamp,
            "context_kind": source,
            "source_asset_id": asset_id,
            "run_id": raw.get("run_id"),
            "message": message,
            "severity": severity,
            "metrics": metrics,
        },
    }


def _summary_allowed(state, key, seconds, interval):
    last = state.get(key)
    if last is not None and seconds - last < interval:
        return False
    state[key] = seconds
    return True


def _health_event(raw, timestamp, seconds, vehicle_id, asset_id):
    engine_temp = _number(raw, "engine.engine_temp_c")
    coolant_temp = _number(raw, "engine.coolant_temp_c")
    oil_pressure = _number(raw, "engine.oil_pressure_psi")
    battery = _number(raw, "electrical.battery_voltage")
    coolant_level = _number(raw, "cooling.coolant_level_pct")
    codes = raw.get("diagnostic_trouble_codes")
    codes = [str(code) for code in codes] if isinstance(codes, list) else []
    metrics = {
        "engine_temp_c": engine_temp,
        "coolant_temp_c": coolant_temp,
        "oil_pressure_psi": oil_pressure,
        "battery_voltage": battery,
        "coolant_level_pct": coolant_level,
        "dtc_count": len(codes),
    }
    warnings = []
    if codes:
        warnings.append(f"DTC {', '.join(codes[:3])}")
    if engine_temp is not None and engine_temp >= 100:
        warnings.append(f"engine {engine_temp:.0f}C")
    if coolant_temp is not None and coolant_temp >= 105:
        warnings.append(f"coolant {coolant_temp:.0f}C")
    if oil_pressure is not None and oil_pressure < 25:
        warnings.append(f"oil {oil_pressure:.0f}psi")
    if battery is not None and battery < 12.2:
        warnings.append(f"battery {battery:.1f}V")
    if coolant_level is not None and coolant_level < 60:
        warnings.append(f"coolant level {coolant_level:.0f}%")
    if warnings:
        return "warning", metrics, "Vehicle health needs inspection: " + "; ".join(warnings) + "."
    return "normal", metrics, (
        f"Vehicle health nominal: engine {engine_temp if engine_temp is not None else 'n/a'}C, "
        f"oil {oil_pressure if oil_pressure is not None else 'n/a'}psi, "
        f"battery {battery if battery is not None else 'n/a'}V."
    )


def _driver_event(raw, timestamp, seconds, vehicle_id, asset_id):
    monitoring = raw.get("driver_monitoring") if isinstance(raw.get("driver_monitoring"), dict) else {}
    speed = _number(raw, "speed_kmh")
    accel = _number(raw, "longitudinal_acceleration_mps2")
    lateral = _number(raw, "lateral_acceleration_mps2")
    metrics = {
        "speed_kmh": speed,
        "longitudinal_acceleration_mps2": accel,
        "lateral_acceleration_mps2": lateral,
        "seatbelt_fastened": raw.get("seatbelt_fastened"),
        "phone_detected": monitoring.get("phone_detected"),
        "eyes_closed": monitoring.get("eyes_closed"),
    }
    warnings = []
    if speed is not None and speed > 80:
        warnings.append(f"speed {speed:.0f}km/h")
    if accel is not None and accel < -3:
        warnings.append(f"hard brake {accel:.1f}m/s2")
    if lateral is not None and abs(lateral) > 3:
        warnings.append(f"sharp turn {lateral:.1f}m/s2")
    if raw.get("seatbelt_fastened") is False:
        warnings.append("seatbelt not detected")
    if monitoring.get("phone_detected") is True:
        warnings.append("phone use detected")
    if monitoring.get("eyes_closed") is True:
        warnings.append("eyes closed")
    if warnings:
        return "warning", metrics, "Driver safety observation: " + "; ".join(warnings) + "."
    return "normal", metrics, (
        f"Driver behaviour nominal: speed {speed if speed is not None else 'n/a'}km/h, "
        "no distraction or harsh-manoeuvre signal."
    )


def _logistics_event(raw, timestamp, seconds, vehicle_id, asset_id):
    shipment = raw.get("shipment") if isinstance(raw.get("shipment"), dict) else {}
    metrics = {
        "shipment_id": raw.get("shipment_id"),
        "delivery_job_id": raw.get("delivery_job_id"),
        "delivery_priority": shipment.get("delivery_priority"),
        "package_count": shipment.get("package_count"),
        "total_weight_kg": _finite(shipment.get("total_weight_kg")),
    }
    # Planned route geometry, stop sequence and delivery window are intentionally
    # dropped: the dashboard only shows observed positions.
    return "normal", metrics, "Shipment context received; route geometry is not published."


def _geofence_event(raw, timestamp, seconds, vehicle_id, asset_id, state):
    zone = _zone_id(raw.get("latitude"), raw.get("longitude"))
    if zone is None:
        return None
    key = f"zone:{vehicle_id}:{asset_id}:{raw.get('run_id') or ''}"
    previous = state.get(key)
    metrics = {
        "zone_id": zone,
        "previous_zone_id": previous,
        "latitude": _number(raw, "latitude"),
        "longitude": _number(raw, "longitude"),
        "speed_kmh": _number(raw, "speed_kmh"),
        "gps_accuracy_m": _number(raw, "gps_accuracy_m"),
        "fix_type": raw.get("fix_type"),
    }
    if previous is None:
        state[key] = zone
        return [("normal", metrics, f"Initial observed zone {zone}; entry time is not known.")]
    if previous == zone:
        return None
    state[key] = zone
    return [
        ("normal", {**metrics, "zone_id": previous, "transition": "exit"}, f"Observed zone exit {previous} (grid observation)."),
        ("warning", {**metrics, "transition": "enter"}, f"Observed zone entry {zone} after {previous} (grid observation, not a configured geofence)."),
    ]


class ContextRules:
    """Stateful, side-effect-free mapping from raw context payloads to alerts."""

    def __init__(self, active_ids=DEFAULT_ACTIVE_IDS):
        self.active_ids = list(dict.fromkeys(str(vid).strip() for vid in active_ids if str(vid).strip()))
        self.state = {}

    def observe_fleet(self, raw):
        """Learn every ID from input telemetry; context never invents a fleet."""
        if not isinstance(raw, dict):
            return
        ids = raw.get("fleet_ids")
        if not isinstance(ids, list):
            ids = []
        vid = raw.get("vehicle_id", raw.get("vehicleId"))
        candidates = [*ids, vid]
        known = list(dict.fromkeys([*self.active_ids, *self.state.get("discovered_vehicle_ids", [])]))
        for candidate in candidates:
            if candidate is None or isinstance(candidate, bool):
                continue
            identity = str(candidate).strip()
            if identity and identity not in known:
                known.append(identity)
        self.active_ids = sorted(known)
        self.state["discovered_vehicle_ids"] = self.active_ids

    def process(self, source, raw):
        if source not in SOURCES:
            raise ValueError(f"Unsupported context source: {source}")
        if not isinstance(raw, dict):
            raise ValueError("Expected JSON object")
        asset_id = raw.get("asset_id") or raw.get("device_id") or raw.get("vehicle_id") or raw.get("vehicleId")
        if not asset_id:
            raise ValueError("Missing asset id")
        asset_id = str(asset_id).strip()
        timestamp, seconds = normalize_timestamp(raw.get("timestamp"))
        reported_id = str(raw.get("vehicle_id", raw.get("vehicleId", ""))).strip()
        direct_match = reported_id in self.active_ids or asset_id in self.active_ids
        vehicle_id = reported_id if reported_id in self.active_ids else map_vehicle_id(asset_id, self.active_ids)
        key = f"summary:{source}:{vehicle_id}"

        if source == "vehicle-health":
            severity, metrics, message = _health_event(raw, timestamp, seconds, vehicle_id, asset_id)
            if not _summary_allowed(self.state, key, seconds, SUMMARY_SECONDS[source]):
                return []
            results = [(severity, metrics, message)]
        elif source == "driver-behavior":
            severity, metrics, message = _driver_event(raw, timestamp, seconds, vehicle_id, asset_id)
            if not _summary_allowed(self.state, key, seconds, SUMMARY_SECONDS[source]):
                return []
            results = [(severity, metrics, message)]
        elif source == "logistics":
            severity, metrics, message = _logistics_event(raw, timestamp, seconds, vehicle_id, asset_id)
            if not _summary_allowed(self.state, key, seconds, SUMMARY_SECONDS[source]):
                return []
            results = [(severity, metrics, message)]
        else:
            result = _geofence_event(raw, timestamp, seconds, vehicle_id, asset_id, self.state)
            if result is None:
                return []
            results = result

        method = ("matching_vehicle_id" if direct_match else
                  "synthetic_stream_index" if self.active_ids else "unassociated_source_asset")
        association = {
            "correlation_method": method,
            "correlation_slot_count": len(self.active_ids),
            "correlation_slot": self.active_ids.index(vehicle_id) + 1 if vehicle_id in self.active_ids else None,
        }
        events = []
        for severity, metrics, message in results:
            event = _base_event(source, raw, asset_id, timestamp, seconds, vehicle_id, metrics, message, severity)
            if source == "geofence":
                event["alert_id"] += f":{metrics.get('transition', 'observed')}:{metrics['zone_id']}"
            event.update(association)
            event["context"].update(association)
            events.append(json.loads(json.dumps(event, allow_nan=False)))
        return events


REQUIRED_ENV = ("KAFKA_BOOTSTRAP_SERVERS", "KAFKA_USERNAME", "KAFKA_PASSWORD")
RAW_SUFFIXES = tuple(f"{source}-raw" for source in SOURCES)


def log(message):
    print(f"[context-v7] {message}", flush=True)


def load_state(path):
    try:
        data = json.loads(Path(path).read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def save_state(path, state):
    target = Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(
        "w", encoding="utf-8", dir=target.parent, delete=False
    ) as handle:
        temp_name = handle.name
        json.dump(state, handle, allow_nan=False)
    try:
        os.replace(temp_name, target)
    finally:
        if os.path.exists(temp_name):
            os.unlink(temp_name)


def restore_context_checkpoints(state, reader, topic, partition_type, timeout=120):
    """Recover the latest committed context state from a retained topic snapshot."""
    partitions = reader.partitions_for_topic(topic)
    if partitions is None:
        raise RuntimeError(f"Context checkpoint topic unavailable: {topic}")
    assignments = [partition_type(topic, partition) for partition in sorted(partitions)]
    if not assignments:
        return state
    starts, ends = reader.beginning_offsets(assignments), reader.end_offsets(assignments)
    reader.assign(assignments)
    for partition in assignments:
        reader.seek(partition, starts[partition])
    latest = None
    deadline = time.monotonic() + timeout
    while any(reader.position(partition) < ends[partition] for partition in assignments):
        if time.monotonic() > deadline:
            raise RuntimeError("Context checkpoint restoration timed out; input not started")
        for partition, messages in reader.poll(timeout_ms=1000, max_records=500).items():
            for message in messages:
                if message.offset >= ends[partition]:
                    continue
                payload = json.loads(message.value.decode())
                if not isinstance(payload, dict) or payload.get("event_type") != "context_checkpoint" or payload.get("source") != CONTEXT_SOURCE:
                    continue
                checkpoint = payload.get("state")
                if not isinstance(checkpoint, dict):
                    raise ValueError("Invalid context checkpoint state")
                if latest is None or checkpoint.get("_revision", 0) > latest.get("_revision", 0):
                    latest = checkpoint
    return latest if latest and latest.get("_revision", 0) > state.get("_revision", 0) else state


def main():
    missing = [name for name in REQUIRED_ENV if not os.getenv(name)]
    if missing:
        raise RuntimeError(
            f"Missing required environment variables: {', '.join(missing)}"
        )

    prefix = os.getenv("TEAM_PREFIX", "git-configure_")
    group_id = os.getenv("CONTEXT_GROUP_ID", f"{prefix}condense-context-v7")
    offset_reset = os.getenv("KAFKA_AUTO_OFFSET_RESET", "latest")
    state_file = os.getenv("CONTEXT_STATE_FILE", "/app/state/context_v7.json")
    active_ids = tuple(
        item.strip()
        for item in os.getenv("ACTIVE_VEHICLE_IDS", ",".join(DEMO_SEED_IDS)).split(",")
        if item.strip()
    )
    security_protocol = os.getenv("KAFKA_SECURITY_PROTOCOL", "SASL_PLAINTEXT")
    config = dict(
        bootstrap_servers=os.environ["KAFKA_BOOTSTRAP_SERVERS"],
        security_protocol=security_protocol,
        sasl_mechanism="SCRAM-SHA-512",
        sasl_plain_username=os.environ["KAFKA_USERNAME"],
        sasl_plain_password=os.environ["KAFKA_PASSWORD"],
    )

    rules = ContextRules(active_ids)
    rules.state = load_state(state_file)
    alerts_topic = f"{prefix}cold-chain.alerts"
    from kafka import TopicPartition
    reader = KafkaConsumer(**config, group_id=None, enable_auto_commit=False, auto_offset_reset="earliest")
    log("restoring retained context checkpoints before consuming input")
    try:
        rules.state = restore_context_checkpoints(rules.state, reader, alerts_topic, TopicPartition,
            timeout=float(os.getenv("CHECKPOINT_RESTORE_TIMEOUT_SECONDS", "120")))
    finally:
        reader.close()
    rules.observe_fleet({})  # restore discovered IDs; configured IDs are seeds, not a cap
    fleet_topic = f"{prefix}cold-chain.temperature"
    consumer = KafkaConsumer(
        *[f"{prefix}cold-chain.{suffix}" for suffix in RAW_SUFFIXES],
        fleet_topic,
        **config,
        group_id=group_id,
        auto_offset_reset=offset_reset,
        enable_auto_commit=False,
    )
    producer = KafkaProducer(**config)
    running = True
    processed = 0
    try:
        max_messages = int(os.getenv("CONTEXT_MAX_MESSAGES", "0"))
    except ValueError:
        max_messages = 0

    def stop(*_):
        nonlocal running
        running = False

    signal.signal(signal.SIGINT, stop)
    signal.signal(signal.SIGTERM, stop)
    log(
        f"started prefix={prefix} group={group_id} offsets={offset_reset} "
        f"source={CONTEXT_SOURCE} sink={alerts_topic}"
    )

    try:
        while running:
            batches = consumer.poll(timeout_ms=1000, max_records=1)
            for messages in batches.values():
                for message in messages:
                    processed += 1
                    source = message.topic.rsplit("-raw", 1)[0].rsplit(".", 1)[-1]
                    try:
                        raw = json.loads(message.value.decode())
                        if message.topic == fleet_topic:
                            rules.observe_fleet(raw)
                            events = []
                        else:
                            events = rules.process(source, raw)
                        for event in events:
                            producer.send(
                                alerts_topic,
                                key=event["vehicle_id"].encode(),
                                value=json.dumps(event, allow_nan=False).encode(),
                            ).get(timeout=30)
                        rules.state["_revision"] = rules.state.get("_revision", 0) + 1
                        checkpoint = {"event_type": "context_checkpoint", "source": CONTEXT_SOURCE, "state": rules.state}
                        producer.send(alerts_topic, key=b"context-checkpoint", value=json.dumps(checkpoint, allow_nan=False).encode()).get(timeout=30)
                        save_state(state_file, rules.state)
                        consumer.commit()
                    except (ValueError, UnicodeDecodeError, KeyError, TypeError) as exc:
                        log(f"rejected {source} at offset {message.offset}: {exc!r}")
                        consumer.commit()
                    except Exception as exc:
                        log(f"delivery failed at offset {message.offset}: {exc!r}")
                        raise
                    if max_messages and processed >= max_messages:
                        running = False
                        break
                if not running:
                    break
    except Exception as exc:
        log(f"fatal error: {exc!r}")
        raise
    finally:
        try:
            producer.flush(timeout=30)
        finally:
            producer.close()
            consumer.close()
            log(f"stopped processed={processed}")


if __name__ == "__main__":
    main()
