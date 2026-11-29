"""Explainable received-only fleet observations, not fault diagnoses.

Current attention uses 45-second freshness. Historical statistics use a bounded
30-minute window, restricted to currently fresh slots and the current telemetry
run. Context slots are demo associations, not driver or physical-asset identity.
"""

import math
import time
from collections import Counter, defaultdict
from datetime import datetime, timezone
from statistics import median

from api.storage import event_seconds, observed_cell_id
from condense.context import CONTEXT_SOURCE

LOOKBACK_SECONDS = 1800
STALE_AFTER_SECONDS = 45
BUCKET_SECONDS = 600
MIN_AREA_SAMPLES = 5
MIN_AREA_PEERS = 2
LEVEL_ORDER = {"REVIEW": 3, "WATCH": 2, "NOMINAL": 1, "STALE": 0}


def stamp(seconds):
    return datetime.fromtimestamp(seconds, timezone.utc).isoformat().replace("+00:00", "Z")


def timestamp(value):
    try:
        result = event_seconds(value)
        return result if math.isfinite(result) else None
    except (TypeError, ValueError, OverflowError, OSError):
        return None


def number(value):
    if isinstance(value, bool) or value is None:
        return None
    try:
        value = float(value)
        return value if math.isfinite(value) else None
    except (TypeError, ValueError):
        return None


def fresh(seconds, now):
    return seconds is not None and -5 <= now - seconds <= STALE_AFTER_SECONDS


def run_id(row):
    return str(row.get("run_id") or "")


def reason(label, detail, source, derived, seconds=None):
    result = {"label": label, "detail": detail, "source": source, "derived": derived}
    if seconds is not None:
        result["timestamp"] = stamp(seconds)
    return result


def build_brief(vehicles, zone_observations, context_events, now=None, stream_status=None):
    now = time.time() if now is None else now
    start = now - LOOKBACK_SECONDS
    latest = {}
    for row in vehicles:
        if row.get("source") != "received_telematics" or not row.get("vehicle_id"):
            continue
        vid = str(row["vehicle_id"])
        ts = timestamp(row.get("last_updated", row.get("timestamp")))
        previous = latest.get(vid)
        if previous is None or (ts or 0) > (timestamp(previous.get("last_updated", previous.get("timestamp"))) or 0):
            latest[vid] = row
    active = {vid for vid, row in latest.items() if fresh(timestamp(row.get("last_updated", row.get("timestamp"))), now)
              and number(row.get("engine_temp_c")) is not None}

    observations = []
    seen = set()
    for row in zone_observations:
        vid, ts = str(row.get("vehicle_id", "")), timestamp(row.get("timestamp"))
        if row.get("source") != "received_telematics" or vid not in active or ts is None or not start <= ts <= now + 5:
            continue
        if run_id(row) != run_id(latest[vid]):
            continue
        key = (vid, ts, run_id(row))
        if key not in seen:
            seen.add(key)
            observations.append({**row, "vehicle_id": vid, "_ts": ts})
    observations.sort(key=lambda row: row["_ts"])

    events = []
    seen = set()
    for event in context_events:
        nested = event.get("context") or {}
        kind = event.get("context_kind", nested.get("context_kind"))
        vid, ts = str(event.get("vehicle_id", "")), timestamp(event.get("timestamp", nested.get("timestamp")))
        if event.get("source") != CONTEXT_SOURCE or kind not in ("vehicle-health", "driver-behavior", "geofence", "logistics"):
            continue
        if vid not in active or ts is None or not start <= ts <= now + 5:
            continue
        metrics = nested.get("metrics", event.get("metrics", {})) or {}
        key = event.get("alert_id") or (vid, kind, ts, event.get("source_asset_id"), metrics.get("transition"), metrics.get("zone_id"))
        if key in seen:
            continue
        seen.add(key)
        events.append({**event, "vehicle_id": vid, "context_kind": kind,
                       "severity": event.get("severity", nested.get("severity")), "metrics": metrics, "_ts": ts})
    # A boundary observation closes the previous cell before opening the new one.
    events.sort(key=lambda event: (event["_ts"], 0 if event["metrics"].get("transition") == "exit" else 1))

    # Attribute warning observations to the last received grid cell for that
    # vehicle slot. This is a derived count, never a planned stop or incident.
    observations_by_vehicle = defaultdict(list)
    for row in observations:
        observations_by_vehicle[row["vehicle_id"]].append(row)
    warnings_by_cell = Counter()
    for event in events:
        if event.get("severity") != "warning":
            continue
        prior = [row for row in observations_by_vehicle[event["vehicle_id"]]
                 if row["_ts"] <= event["_ts"] and row.get("cell_id")]
        if prior:
            warnings_by_cell[prior[-1]["cell_id"]] += 1

    areas = []
    area_by_vehicle = {}
    for vid in sorted(active):
        row = latest[vid]
        cell = observed_cell_id(row.get("latitude"), row.get("longitude"))
        if cell is None:
            continue
        peers = [item for item in observations if item.get("cell_id") == cell and item["vehicle_id"] != vid
                 and number(item.get("engine_temp_c")) is not None]
        peer_count = len({item["vehicle_id"] for item in peers})
        sufficient = len(peers) >= MIN_AREA_SAMPLES and peer_count >= MIN_AREA_PEERS
        temperature = median([number(item["engine_temp_c"]) for item in peers]) if sufficient else None
        speeds = [number(item.get("speed_kmh")) for item in peers if number(item.get("speed_kmh")) is not None]
        speed = median(speeds) if sufficient and speeds else None
        rpms = [number(item.get("rpm")) for item in peers if number(item.get("rpm")) is not None]
        rpm_median = median(rpms) if sufficient and rpms else None
        current = number(row.get("engine_temp_c"))
        current_rpm = number(row.get("rpm"))
        delta = round(current - temperature, 2) if current is not None and temperature is not None else None
        rpm_delta = round(current_rpm - rpm_median, 2) if current_rpm is not None and rpm_median is not None else None
        area = {"vehicle_id": vid, "cell_id": cell, "sample_count": len(peers), "distinct_vehicles": peer_count,
                "median_engine_temp_c": temperature, "median_speed_kmh": speed,
                "median_rpm": rpm_median, "current_rpm": current_rpm, "delta_rpm": rpm_delta,
                "prior_warning_count_in_cell": warnings_by_cell.get(cell, 0),
                "current_engine_temp_c": current, "delta_engine_temp_c": delta}
        areas.append(area)
        area_by_vehicle[vid] = area

    context_latest = {}
    for event in events:
        context_latest[(event["vehicle_id"], event["context_kind"])] = event
    ranking = []
    for vid, row in latest.items():
        ts = timestamp(row.get("last_updated", row.get("timestamp")))
        level, reasons = "NOMINAL", []
        engine, rpm = number(row.get("engine_temp_c")), number(row.get("rpm"))
        fuel = number(row.get("fuel_level_pct"))
        coolant = None
        delta = area_by_vehicle.get(vid, {}).get("delta_engine_temp_c")
        if vid not in active:
            level, engine, rpm, delta = "STALE", None, None, None
            reasons.append(reason("Telemetry stale", "No valid received measurement within 45 seconds; no current maintenance conclusion.", "received_telematics.timestamp", True, ts))
        else:
            if engine is not None and engine >= 100:
                level = "REVIEW" if engine >= 105 else "WATCH"
                reasons.append(reason("Received engine temperature", f"Latest engineTemp is {engine:g}°C. Review rule is 105°C; watch rule is 100°C (demo thresholds, not a diagnosis).", "received_telematics.engineTemp", False, ts))
            health = context_latest.get((vid, "vehicle-health"))
            if health and fresh(health["_ts"], now):
                coolant = number(health["metrics"].get("coolant_temp_c"))
                if health.get("severity") == "warning":
                    level = "REVIEW"
                    asset = health.get("source_asset_id", "unknown")
                    reasons.append(reason("Vehicle-health context attention", f"{health.get('message', 'Health rule crossed')} Source asset {asset}; slot association does not prove physical identity.", CONTEXT_SOURCE + ".vehicle-health", True, health["_ts"]))
                if coolant is not None and coolant >= 105:
                    level = "REVIEW"
                    reasons.append(reason("Received coolant temperature", f"Context coolant temperature is {coolant:g}°C.", CONTEXT_SOURCE + ".vehicle-health.coolant_temp_c", False, health["_ts"]))
            for kind in ("driver-behavior", "geofence"):
                event = context_latest.get((vid, kind))
                if event and fresh(event["_ts"], now) and event.get("severity") == "warning":
                    if level == "NOMINAL":
                        level = "WATCH"
                    reasons.append(reason("Driver-safety observation" if kind == "driver-behavior" else "Observed grid transition",
                                          str(event.get("message", "Context rule crossed")), CONTEXT_SOURCE + "." + kind, True, event["_ts"]))
            if fuel is not None and fuel < 10:
                if level == "NOMINAL":
                    level = "WATCH"
                reasons.append(reason("Low received fuel level", f"fuelLevel is {fuel:g}% (demo low-fuel watch threshold 10%). No range or cargo claim.", "received_telematics.fuelLevel", True, ts))
            if delta is not None and delta >= 10:
                if level == "NOMINAL":
                    level = "WATCH"
                reasons.append(reason("Above observed-area baseline", f"Engine temperature is {delta:g}°C above nearby peer median; operating conditions may differ. This is not a fault cause.", "zone_observations.peer_median", True, ts))
            if not reasons:
                reasons.append(reason("No current attention rule crossed", "NOMINAL means no configured rule crossed on available observations, not verified vehicle health.", "received-only decision rules", True, ts))
        ranking.append({"vehicle_id": vid, "level": level, "reasons": reasons,
                        "metrics": {"engine_temp_c": engine, "coolant_temp_c": coolant, "rpm": rpm, "temp_delta_vs_area": delta}})
    ranking.sort(key=lambda item: (-LEVEL_ORDER[item["level"]], -(item["metrics"]["engine_temp_c"] or 0), item["vehicle_id"]))

    warning_counts = Counter()
    driver_counts = Counter()
    driver_windows = defaultdict(Counter)
    for event in events:
        if event.get("severity") != "warning":
            continue
        bucket = int(event["_ts"] // BUCKET_SECONDS) * BUCKET_SECONDS
        warning_counts[(event["vehicle_id"], bucket)] += 1
        if event["context_kind"] == "driver-behavior":
            driver_counts[event["vehicle_id"]] += 1
            driver_windows[event["vehicle_id"]][bucket] += 1
    trend = [{"bucket": stamp(bucket), "count": warning_counts[(vid, bucket)], "vehicle_id": vid}
             for bucket in range(int(start // BUCKET_SECONDS) * BUCKET_SECONDS, int(now // BUCKET_SECONDS) * BUCKET_SECONDS + 1, BUCKET_SECONDS)
             for vid in sorted(active)]

    density = []
    for vid in sorted(active):
        samples = [row for row in observations if row["vehicle_id"] == vid]
        distance = 0.0
        for before, after in zip(samples, samples[1:]):
            dt = after["_ts"] - before["_ts"]
            a, b = number(before.get("speed_kmh")), number(after.get("speed_kmh"))
            if 0 < dt <= STALE_AFTER_SECONDS and a is not None and b is not None and a >= 0 and b >= 0:
                distance += (a + b) / 2 * dt / 3600
        if distance < 0.01:
            continue  # no denominator: never manufacture a zero or infinite rate
        windows = driver_windows[vid]
        peak = max(sorted(windows), key=lambda bucket: windows[bucket]) if windows else None
        density.append({"vehicle_id": vid, "warnings": driver_counts[vid], "estimated_km": round(distance, 4),
                        "warnings_per_km": round(driver_counts[vid] / distance, 3), "peak_window": stamp(peak) if peak is not None else None})

    dwell, entries = [], {}
    for event in events:
        if event["context_kind"] != "geofence":
            continue
        metrics = event["metrics"]
        cell, transition = metrics.get("zone_id"), metrics.get("transition")
        scope = (event["vehicle_id"], event.get("source_asset_id", ""), run_id(event))
        if not cell:
            continue
        if transition == "enter":
            if scope not in entries or entries[scope]["metrics"].get("zone_id") != cell:
                entries[scope] = event
        elif transition == "exit":
            entry = entries.get(scope)
            if entry and entry["metrics"].get("zone_id") == cell and event["_ts"] > entry["_ts"]:
                dwell.append({"vehicle_id": event["vehicle_id"], "cell_id": cell, "enter": stamp(entry["_ts"]), "exit": stamp(event["_ts"]),
                              "dwell_seconds": round(event["_ts"] - entry["_ts"], 3)})
                entries.pop(scope)

    received_fields = set()
    aliases = {"vehicle_id": "vehicleId", "last_updated": "timestamp", "latitude": "lat", "longitude": "lon", "speed_kmh": "speed",
               "engine_temp_c": "engineTemp", "rpm": "rpm", "fuel_level_pct": "fuelLevel", "tire_pressure_psi": "tirePressure", "ignition": "ignition",
               "run_id": "run_id", "fleet_ids": "fleet_ids"}
    for row in latest.values():
        for key, name in aliases.items():
            if row.get(key) is not None and row.get(key) != []:
                received_fields.add(name)
    if events:
        received_fields.add("context observations")
    last_event = max((timestamp(row.get("last_updated", row.get("timestamp"))) for row in latest.values()), default=None, key=lambda value: value or 0)
    live = bool(active) and (stream_status is None or stream_status.get("telemetry_live") is True)
    return {
        "generated_at": stamp(now), "freshness": {"live": live, "stale_after_seconds": STALE_AFTER_SECONDS, "last_event_time": stamp(last_event) if last_event else None},
        "attention_ranking": ranking, "warning_trend": trend, "observed_area_baselines": areas,
        "driver_behavior_density": density, "geofence_dwell": dwell,
        "provenance": {
            "basis": "Received telematics and Condense context only. Current attention uses 45-second freshness; historical statistics use 30 minutes for fresh slots/current telemetry runs. Counts are warning observations, not unique faults. Demo slots do not prove physical identity or breach cause.",
            "invented_fields_displayed": 0, "derived_values_labeled": True,
            "received_fields": sorted(received_fields),
            "derived_fields": ["attention rank", "warning frequency trend", "observed-area peer baseline",
                               "temperature delta versus area", "rpm delta versus area", "prior warning count by observed cell",
                               "driver-warning density per vehicle slot", "matched observed-grid dwell"],
        },
    }
