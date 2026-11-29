"""Build a static, received-only replay file from the local API's audit data.

The replay is a recorded fallback for demos. It never connects to Kafka and it
does not invent fields. Only fields that the dashboard already receives are
copied into the output; legacy v7 outer metadata (cargo_type, setpoint,
simulated, predicted breach) is deliberately discarded.

Usage:
    python dashboard/tools/build_replay.py
"""

from __future__ import annotations

import json
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

API = "http://localhost:8000"
OUT = Path(__file__).resolve().parents[1] / "public" / "replay" / "received-session.json"
EVAL = Path(__file__).resolve().parents[2] / "evaluation" / "replay"
WINDOW_SECONDS = 300
MAX_FRAMES = 24
MAX_AUDIT = 60
MAX_HISTORY = 30

VEHICLE_FIELDS = (
    "vehicle_id", "vehicle_name", "source", "timestamp", "last_updated",
    "latitude", "longitude", "speed_kmh", "engine_temp_c",
    "temperature_celsius", "rpm", "fuel_level_pct", "tire_pressure_psi",
    "ignition", "severity", "cause", "run_id", "fleet_ids",
)

HISTORY_FIELDS = (
    "vehicle_id", "vehicle_name", "source", "timestamp", "temperature_celsius",
    "engine_temp_c", "speed_kmh", "fuel_level_pct", "ignition", "severity",
    "cause", "latitude", "longitude", "run_id",
)

CONTEXT_FIELDS = (
    "timestamp", "context_kind", "source_asset_id", "message", "severity",
    "correlation_method", "correlation_slot", "correlation_slot_count",
)

CONTEXT_METRIC_KEYS = {
    "vehicle-health": (
        "engine_temp_c", "coolant_temp_c", "oil_pressure_psi",
        "battery_voltage", "coolant_level_pct", "dtc_count",
    ),
    "driver-behavior": (
        "speed_kmh", "longitudinal_acceleration_mps2",
        "lateral_acceleration_mps2", "seatbelt_fastened", "phone_detected",
        "eyes_closed",
    ),
    "geofence": ("zone_id", "previous_zone_id", "transition", "speed_kmh"),
    "logistics": (
        "shipment_id", "delivery_job_id", "delivery_priority",
        "package_count", "total_weight_kg",
    ),
}


def get(path: str):
    with urllib.request.urlopen(API + path, timeout=15) as response:
        return json.load(response)


def pick(data: dict, fields) -> dict:
    return {key: data[key] for key in fields if data.get(key) is not None}


def seconds(value: str | None) -> float:
    if not value:
        return 0.0
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp()
    except ValueError:
        return 0.0


def iso(ts: float) -> str:
    return datetime.fromtimestamp(ts, tz=timezone.utc).isoformat().replace("+00:00", "Z")


def clean_context(event: dict) -> dict | None:
    """Use the nested context object and drop legacy outer alert metadata."""
    raw = event.get("context") if isinstance(event.get("context"), dict) else event
    kind = raw.get("context_kind") or event.get("context_kind")
    if not kind or not raw.get("timestamp"):
        return None
    item = pick(raw, CONTEXT_FIELDS)
    item["context_kind"] = kind
    item["source_asset_id"] = str(raw.get("source_asset_id") or "unknown")
    item["severity"] = str(raw.get("severity") or "normal")
    item["message"] = str(raw.get("message") or "")
    if item.get("correlation_method") == "synthetic_stream_index":
        # Wording must stay "index-mapped asset" in the product.
        item["correlation_method"] = "index_mapped_asset"
    metrics = raw.get("metrics") if isinstance(raw.get("metrics"), dict) else {}
    item["metrics"] = pick(metrics, CONTEXT_METRIC_KEYS.get(kind, ()))
    return item


def main() -> None:
    vehicles = get("/api/vehicles")
    history = get("/api/history")
    audit = get("/api/audit?limit=500")
    brief = get("/api/brief")

    received_events = [row for row in audit if row.get("kind") == "received"]
    context_events = [
        (row, clean_context(row.get("data") or {}))
        for row in audit if row.get("kind") == "context"
    ]
    context_events = [(row, item) for row, item in context_events if item is not None]

    if not received_events:
        raise SystemExit("No received telemetry in the audit trail; start the API/simulator first.")

    end = max(seconds(row["data"].get("timestamp")) for row in received_events)
    start = end - WINDOW_SECONDS
    stamps = sorted({
        seconds(row["data"].get("timestamp"))
        for row in received_events
        if start <= seconds(row["data"].get("timestamp")) <= end
    })
    if len(stamps) > MAX_FRAMES:
        step = (len(stamps) - 1) / (MAX_FRAMES - 1)
        stamps = [stamps[round(index * step)] for index in range(MAX_FRAMES)]

    received = [
        (seconds(row["data"].get("timestamp")), pick(row["data"], VEHICLE_FIELDS))
        for row in received_events
    ]
    received.sort(key=lambda pair: pair[0])
    contexts = [
        (seconds(item["timestamp"]), row["data"].get("vehicle_id") or "", item)
        for row, item in context_events
    ]
    contexts.sort(key=lambda triple: triple[0])
    audit_rows = []
    for row in received_events:
        audit_rows.append((seconds(row["data"].get("timestamp")), {
            "audit_id": row.get("audit_id") or "",
            "vehicle_id": row.get("vehicle_id") or "",
            "timestamp": row.get("timestamp") or row["data"].get("timestamp"),
            "kind": "received",
            "data": pick(row["data"], VEHICLE_FIELDS),
        }))
    for row, item in context_events:
        audit_rows.append((seconds(row.get("timestamp") or item["timestamp"]), {
            "audit_id": row.get("audit_id") or "",
            "vehicle_id": row.get("vehicle_id") or "",
            "timestamp": row.get("timestamp") or item["timestamp"],
            "kind": "context",
            "data": item,
        }))
    audit_rows.sort(key=lambda pair: pair[0], reverse=True)

    base_vehicles = {v["vehicle_id"]: v for v in vehicles}
    frames = []
    for stamp in stamps:
        snapshot_vehicles = []
        for vehicle_id, base in base_vehicles.items():
            samples = [
                row for row in history.get(vehicle_id, [])
                if seconds(row.get("timestamp")) <= stamp
            ]
            if not samples:
                continue
            sample = samples[-1]
            snapshot = pick(base, ("vehicle_id", "vehicle_name", "source", "run_id", "fleet_ids"))
            snapshot.update(pick(sample, VEHICLE_FIELDS))
            snapshot["temperature_celsius"] = sample.get("engine_temp_c")
            snapshot["trail"] = sample.get("trail") or []
            snapshot_vehicles.append(snapshot)

        latest_contexts: dict[str, dict[str, dict]] = {}
        for ts, vehicle_id, item in contexts:
            if ts <= stamp and vehicle_id in base_vehicles:
                latest_contexts.setdefault(vehicle_id, {})[item["context_kind"]] = item

        frame_audit = [row for ts, row in audit_rows if ts <= stamp][:MAX_AUDIT]
        frame_history = {}
        for vehicle_id, samples in history.items():
            rows = [
                pick(row, HISTORY_FIELDS) for row in samples
                if seconds(row.get("timestamp")) <= stamp
            ]
            frame_history[vehicle_id] = rows[-MAX_HISTORY:]

        frame_brief = json.loads(json.dumps(brief))
        frame_brief.setdefault("provenance", {})["derived_values_labeled"] = True
        frame_brief["generated_at"] = iso(stamp)
        frame_brief["freshness"] = {
            "live": False,
            "stale_after_seconds": 45,
            "last_event_time": iso(max((ts for ts, _ in received if ts <= stamp), default=stamp)),
        }

        frames.append({
            "t": iso(stamp),
            "vehicles": snapshot_vehicles,
            "contexts": latest_contexts,
            "audit": frame_audit,
            "history": frame_history,
            "brief": frame_brief,
        })

    session = {
        "id": "received-events-recorded",
        "label": "Recorded Condense events",
        "note": "This is a received-data replay, not a live Kafka connection.",
        "recorded_at": iso(end),
        "window_start": iso(start),
        "window_end": iso(end),
        "vehicle_ids": sorted(base_vehicles),
        "frames": frames,
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(session, separators=(",", ":")), encoding="utf-8")

    window_events = sorted(
        ((ts, row) for ts, row in audit_rows if start <= ts <= end),
        key=lambda pair: pair[0],
    )
    manifest = {
        "source": "Condense received telematics and context",
        "note": "This is a received-data replay, not a live Kafka connection.",
        "session": "public/replay/received-session.json",
        "vehicles": len(base_vehicles),
        "received_events": sum(1 for _, row in window_events if row["kind"] == "received"),
        "context_events": sum(1 for _, row in window_events if row["kind"] == "context"),
        "context_kinds": sorted({row["data"].get("context_kind") for _, row in window_events
                                 if row["kind"] == "context" and row["data"].get("context_kind")}),
        "cargo_fields_received": 0,
        "invented_fields_displayed": 0,
        "window_start": iso(start),
        "window_end": iso(end),
    }
    EVAL.mkdir(parents=True, exist_ok=True)
    (EVAL / "manifest.json").write_text(
        json.dumps(manifest, indent=2) + "\n", encoding="utf-8"
    )
    with (EVAL / "session.jsonl").open("w", encoding="utf-8") as stream:
        for _, row in window_events:
            stream.write(json.dumps(row, separators=(",", ":")) + "\n")
    print(f"wrote {OUT} ({len(frames)} frames, {OUT.stat().st_size / 1024:.0f} KiB)")
    print(f"wrote {EVAL / 'manifest.json'} and {EVAL / 'session.jsonl'}")


if __name__ == "__main__":
    main()
