"""Thread-safe durable dashboard state, independent of the Kafka client."""

import json
import math
import sqlite3
from datetime import datetime, timezone
from threading import RLock

try:
    from condense.context import CONTEXT_SOURCE
except ImportError:  # standalone storage tests
    CONTEXT_SOURCE = "coldchain-context-v7"


def timestamp_seconds(value):
    parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        raise ValueError("Timestamp must include timezone")
    seconds = parsed.timestamp()
    if not math.isfinite(seconds):
        raise ValueError("Invalid timestamp")
    return seconds


class Store:
    def __init__(self, path):
        self.lock = RLock()
        self.db = sqlite3.connect(path, check_same_thread=False)
        self.db.execute("PRAGMA journal_mode=WAL")
        self.db.executescript("""
            CREATE TABLE IF NOT EXISTS vehicles (id TEXT PRIMARY KEY, ts REAL, payload TEXT);
            CREATE TABLE IF NOT EXISTS incidents (id TEXT PRIMARY KEY, ts REAL, payload TEXT);
            CREATE TABLE IF NOT EXISTS alerts (id TEXT PRIMARY KEY, ts REAL, payload TEXT);
            CREATE TABLE IF NOT EXISTS compliance (id TEXT PRIMARY KEY, ts REAL, payload TEXT);
            CREATE TABLE IF NOT EXISTS context (id TEXT PRIMARY KEY, ts REAL, payload TEXT);
            CREATE TABLE IF NOT EXISTS history (vehicle_id TEXT, ts REAL, payload TEXT, PRIMARY KEY(vehicle_id,ts));
        """)
        self.db.commit()

    def close(self):
        with self.lock:
            self.db.close()

    def _upsert(self, table, identity, ts, payload):
        old = self.db.execute(f"SELECT ts FROM {table} WHERE id=?", (identity,)).fetchone()
        if old and old[0] >= ts:
            return False
        self.db.execute(f"INSERT OR REPLACE INTO {table} VALUES (?,?,?)", (identity, ts, json.dumps(payload)))
        return True

    def _contexts_for(self, vehicle_id):
        rows = self.db.execute(
            "SELECT payload FROM context WHERE id LIKE ? ORDER BY ts DESC",
            (f"{vehicle_id}|%",),
        )
        contexts = {}
        for (raw,) in rows:
            data = json.loads(raw)
            contexts[data["context_kind"]] = data["context"]
        return contexts

    def _ingest_context(self, data, received_at):
        """Persist a v7 context event without treating it as a temperature alert."""
        vehicle_id = data.get("vehicle_id")
        kind = data.get("context_kind")
        if not vehicle_id or not kind:
            raise ValueError("Missing context vehicle id or kind")
        ts = timestamp_seconds(data["timestamp"])
        identity = f"{vehicle_id}|{kind}"
        with self.lock, self.db:
            fresh = self._upsert("context", identity, ts, data)
            row = self.db.execute(
                "SELECT ts,payload FROM vehicles WHERE id=?", (vehicle_id,)
            ).fetchone()
            if row:
                vehicle = json.loads(row[1])
                contexts = self._contexts_for(vehicle_id)
                if contexts != vehicle.get("contexts"):
                    vehicle["contexts"] = contexts
                    # Do not change ts: cargo freshness must come from telemetry.
                    self.db.execute(
                        "UPDATE vehicles SET payload=? WHERE id=?",
                        (json.dumps(vehicle), vehicle_id),
                    )
        return [{"type": "context", "data": data}] if fresh else []

    def ingest(self, kind, data, received_at=None):
        """Return canonical SSE events only for newly persisted records."""
        if not isinstance(data, dict):
            raise ValueError("Expected JSON object")
        received_at = received_at or datetime.now(timezone.utc).isoformat()
        if kind == "context":
            return self._ingest_context(data, received_at)
        events = []
        with self.lock, self.db:
            if kind == "telemetry":
                if data.get("temperature_celsius") is None:
                    return []  # standalone door/GPS records are not cargo measurements
                vid = data.get("vehicle_id")
                if not vid:
                    raise ValueError("Missing vehicle ID")
                temp = float(data["temperature_celsius"])
                if not math.isfinite(temp):
                    raise ValueError("Non-finite cargo temperature")
                timestamp = data.get("timestamp")
                ts = timestamp_seconds(timestamp)
                if ts > timestamp_seconds(received_at) + 5:
                    raise ValueError("Future telemetry timestamp")
                vehicle = {**data, "last_updated": timestamp, "received_at": received_at}
                vehicle["contexts"] = self._contexts_for(vid)
                # Old payloads may still exist in Kafka. Don't endorse unsupported
                # causal labels, trends, or assumed sensor states from old processors.
                if data.get("rule_version") != "coldchain-v2":
                    vehicle.update(severity="unknown", cause="unknown", trend_ready=False, door_state="unknown", door_open=None,
                                   refrigeration_state="unknown", temperature_source="unverified_legacy_payload")
                    vehicle.pop("incident", None)
                if self._upsert("vehicles", vid, ts, vehicle):
                    # Keep the compact chart fields and the canonical telemetry
                    # fields so both the temperature chart and the history feed
                    # can read one persisted record.
                    reading = {
                        **vehicle,
                        "timestamp": timestamp,
                        "temperature_celsius": temp,
                        "ts": ts * 1000,
                        "temp": temp,
                        "doorOpen": vehicle.get("door_open"),
                        "rate": vehicle.get("rate_of_change_per_min", 0),
                    }
                    self.db.execute("INSERT OR IGNORE INTO history VALUES (?,?,?)", (vid, ts, json.dumps(reading)))
                    self.db.execute("DELETE FROM history WHERE vehicle_id=? AND ts<?", (vid, ts - 1800))
                    events.append({"type": "telemetry", "data": vehicle})
                incident = vehicle.get("incident")
                if incident:
                    its = timestamp_seconds(incident["last_event_time"])
                    if self._upsert("incidents", incident["incident_id"], its, incident):
                        events.append({"type": "incidents", "data": incident})
            elif kind in ("alerts", "compliance"):
                if data.get("source") == CONTEXT_SOURCE and data.get("context_kind"):
                    return self._ingest_context(data, received_at)
                identity = data.get("alert_id" if kind == "alerts" else "evidence_id")
                if not identity:
                    raise ValueError("Missing record ID")
                ts = timestamp_seconds(data["timestamp"])
                if self._upsert(kind, identity, ts, data):
                    events.append({"type": kind, "data": data})
            else:
                raise ValueError("Unsupported output topic")
        return events

    def records(self, table, limit=None):
        if table not in ("vehicles", "incidents", "alerts", "compliance"):
            raise ValueError("Unsupported table")
        with self.lock:
            query = f"SELECT payload FROM {table} ORDER BY ts DESC"
            rows = self.db.execute(query if limit is None else query + " LIMIT ?", () if limit is None else (limit,))
            return [json.loads(row[0]) for row in rows]

    def prune_vehicles(self, cutoff_ts):
        """Remove vehicles whose newest event is older than the freshness window."""
        with self.lock, self.db:
            stale = [
                row[0]
                for row in self.db.execute(
                    "SELECT id FROM vehicles WHERE ts < ?", (cutoff_ts,)
                )
            ]
            if not stale:
                return []
            self.db.executemany(
                "DELETE FROM vehicles WHERE id=?", ((vid,) for vid in stale)
            )
            self.db.executemany(
                "DELETE FROM history WHERE vehicle_id=?", ((vid,) for vid in stale)
            )
            return stale

    def clear_vehicle_trails(self):
        """Drop derived trail/route geometry persisted by an earlier process."""
        with self.lock, self.db:
            rows = self.db.execute("SELECT id,payload FROM vehicles").fetchall()
            for vid, raw in rows:
                data = json.loads(raw)
                if data.get("trail") or data.get("route") or data.get("stops"):
                    data["trail"] = []
                    data["route"] = []
                    data["stops"] = []
                    self.db.execute(
                        "UPDATE vehicles SET payload=? WHERE id=?",
                        (json.dumps(data), vid),
                    )
            return len(rows)

    @staticmethod
    def _history_sample(vehicle_id, payload):
        """Return one persisted reading in the canonical telemetry shape.

        Rows written by earlier versions only had compact chart fields, so
        backfill the timestamp/temperature names expected by the dashboard.
        """
        sample = dict(payload)
        sample.setdefault("vehicle_id", vehicle_id)
        if sample.get("timestamp") is None and isinstance(sample.get("ts"), (int, float)):
            sample["timestamp"] = (
                datetime.fromtimestamp(sample["ts"] / 1000, timezone.utc)
                .isoformat()
                .replace("+00:00", "Z")
            )
        if sample.get("temperature_celsius") is None and "temp" in sample:
            sample["temperature_celsius"] = sample["temp"]
        if sample.get("rate_of_change_per_min") is None and "rate" in sample:
            sample["rate_of_change_per_min"] = sample["rate"]
        if sample.get("door_open") is None and "doorOpen" in sample:
            sample["door_open"] = sample["doorOpen"]
        return sample

    def temp_history(self, limit=None):
        """Event-time temperature readings grouped by vehicle, oldest first."""
        with self.lock:
            history = {}
            rows = self.db.execute(
                "SELECT vehicle_id,payload FROM history ORDER BY vehicle_id,ts"
            )
            for vid, payload in rows:
                history.setdefault(vid, []).append(
                    self._history_sample(vid, json.loads(payload))
                )
        if limit:
            history = {vid: readings[-limit:] for vid, readings in history.items()}
        return history

    def context_state(self):
        result = {}
        with self.lock:
            for (raw,) in self.db.execute("SELECT payload FROM context ORDER BY ts DESC"):
                data = json.loads(raw)
                result.setdefault(data["vehicle_id"], {})
                result[data["vehicle_id"]].setdefault(
                    data["context_kind"], data["context"]
                )
        return result

    def snapshot(self):
        history = self.temp_history()
        return {
            "vehicles": self.records("vehicles"),
            "incidents": self.records("incidents"),
            "alerts": self.records("alerts", 100),
            "compliance": self.records("compliance", 100),
            "contexts": self.context_state(),
            "temp_history": history,
            "history": history,
        }
