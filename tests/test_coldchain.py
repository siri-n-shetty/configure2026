import json
import os
import sqlite3
import tempfile
import unittest
from unittest.mock import patch
from pathlib import Path

from condense.coldchain import Engine, iso, normalize, trend, restore_kafka_checkpoints
from condense.context import (
    CONTEXT_SOURCE,
    DEFAULT_ACTIVE_IDS,
    ContextRules,
    map_vehicle_id,
    restore_context_checkpoints,
)
from api.storage import Store, normalize_received_telemetry

BASE = 1_800_000_000
TEST_ACTIVE_IDS = ("20101090", "20101091", "20101092", "20101093", "20101094")


def reading(offset, temp=-20, **extra):
    return {
        "vehicle_id": "TEST-7", "vehicle_name": "Test truck", "cargo_type": "synthetic",
        "timestamp": iso(BASE + offset), "temperature_celsius": temp,
        "setpoint_celsius": -20, **extra,
    }


def received(offset, engine_temp=90, vehicle_id="TEST-7", **extra):
    raw = {
        "vehicleId": vehicle_id,
        "timestamp": BASE + offset,
        "location": {"lat": 12.5, "lon": 77.5},
        "speed": 60,
        "engineTemp": engine_temp,
        **extra,
    }
    return normalize_received_telemetry(raw)


class EngineTests(unittest.TestCase):
    def setUp(self):
        self.engine = Engine(":memory:")

    def tearDown(self):
        self.engine.close()

    def feed(self, temps):
        return [self.engine.process(reading(i * 5, t), now=BASE + i * 5) for i, t in enumerate(temps)]

    def test_cold_recovery_is_not_a_new_predicted_breach(self):
        outputs = self.feed([-27] * 3 + [-24] * 10)
        states = [o["telemetry"]["severity"] for o in outputs]
        self.assertIn("recovering", states)
        self.assertNotIn("predicted_breach", states)
        evidence = next(o["evidence"] for o in outputs if o["evidence"])
        self.assertEqual(evidence["incident_type"], "cold_breach_resolved")
        self.assertEqual(evidence["min_temperature"], -27)
        self.assertEqual(evidence["cause"], "excessive_cooling")

    def test_hot_recovery_uses_actual_peak_and_keeps_cause(self):
        outputs = self.feed([-16, -12, -15] + [-20] * 10)
        evidence = next(o["evidence"] for o in outputs if o["evidence"])
        self.assertEqual(evidence["max_temperature"], -12)
        self.assertEqual(evidence["cause"], "suspected_cooling_issue")
        self.assertEqual(evidence["regulatory_risk"], "UNASSESSED")

    def test_mixed_excursion_keeps_both_extrema(self):
        outputs = self.feed([-27, -10] + [-20] * 10)
        evidence = next(o["evidence"] for o in outputs if o["evidence"])
        self.assertEqual(evidence["incident_type"], "mixed_excursion_resolved")
        self.assertEqual((evidence["min_temperature"], evidence["max_temperature"]), (-27, -10))

    def test_single_safe_reading_does_not_resolve_incident(self):
        outputs = self.feed([-15, -20, -15])
        self.assertEqual(outputs[1]["telemetry"]["severity"], "recovering")
        self.assertFalse(any(o["evidence"] for o in outputs))

    def test_recovery_requires_contiguous_observations(self):
        self.engine.process(reading(0, -15), now=BASE)
        self.engine.process(reading(5, -20), now=BASE + 5)
        later = self.engine.process(reading(100, -20), now=BASE + 100)
        self.assertEqual(later["telemetry"]["severity"], "recovering")
        self.assertIsNone(later["evidence"])

    def test_telematics_without_cargo_temperature_is_rejected(self):
        with self.assertRaises(ValueError):
            normalize({"vehicleId": "7", "engineTemp": 80, "timestamp": BASE,
                       "location": {"lat": 0, "lon": 0}, "speed": 12})

    def test_bad_timestamp_missing_temperature_and_nan_are_rejected(self):
        for overrides in ({"timestamp": "bad"}, {"timestamp": "2026-01-01T12:00:00"},
                          {"timestamp": None}, {"temperature_celsius": float("nan")},
                          {"temperature_celsius": None}, {"vehicle_id": ""}):
            with self.subTest(overrides=overrides), self.assertRaises(ValueError):
                self.engine.process(reading(0, **overrides), now=BASE)

    def test_unix_milliseconds_and_iso_timestamps_normalize_equally(self):
        self.assertEqual(normalize(reading(0, timestamp=BASE * 1000))["timestamp"], iso(BASE))

    def test_future_measurement_timestamp_is_rejected(self):
        with self.assertRaises(ValueError):
            self.engine.process(reading(60), now=BASE)

    def test_duplicate_and_late_samples_do_not_rewind_state(self):
        first = self.engine.process(reading(10, -15), now=BASE + 10)
        self.assertIsNone(self.engine.process(reading(10, -15), now=BASE + 10))
        self.assertIsNone(self.engine.process(reading(5, -30), now=BASE + 10))
        following = self.engine.process(reading(15, -14), now=BASE + 15)
        self.assertEqual(first["telemetry"]["incident"]["incident_id"], following["telemetry"]["incident"]["incident_id"])
        self.assertEqual(following["telemetry"]["incident"]["min_temperature"], -15)

    def test_reused_explicit_event_id_is_deduplicated_even_with_new_timestamp(self):
        self.engine.process(reading(0, -15, event_id="same"), now=BASE)
        self.assertIsNone(self.engine.process(reading(5, -10, event_id="same"), now=BASE + 5))

    def test_same_event_id_on_different_vehicles_does_not_overwrite_outbox(self):
        self.engine.process(reading(0, event_id="same"), now=BASE)
        self.engine.process(reading(0, vehicle_id="OTHER", event_id="same"), now=BASE)
        self.assertEqual(len(self.engine.pending()), 2)

    def test_separate_door_observation_expires_to_unknown(self):
        with patch("condense.coldchain.time.time", return_value=BASE):
            self.engine.update_sensor("TEST-7", iso(BASE), "door_state", "open")
        known = self.engine.process(reading(5, -15), now=BASE + 5)
        self.assertEqual(known["telemetry"]["door_state"], "open")
        self.assertEqual(known["telemetry"]["cause"], "door_open")
        expired = self.engine.process(reading(50, -15), now=BASE + 50)
        self.assertEqual(expired["telemetry"]["door_state"], "unknown")

    def test_event_time_trend_not_processing_speed(self):
        outputs = []
        for offset in range(0, 61, 5):
            outputs.append(self.engine.process(reading(offset, -19 + offset / 60 * 0.4), now=BASE + 60))
        self.assertAlmostEqual(outputs[-1]["telemetry"]["rate_of_change_per_min"], 0.4)
        self.assertTrue(outputs[-1]["telemetry"]["trend_ready"])
        self.assertEqual(outputs[-1]["telemetry"]["severity"], "predicted_breach")

    def test_far_away_limit_is_warning_not_predicted_breach(self):
        outputs = [self.engine.process(reading(o, -24 + o / 60 * 0.4), now=BASE + o) for o in range(0, 61, 5)]
        self.assertEqual(outputs[-1]["telemetry"]["severity"], "warning")

    def test_stale_data_never_supports_projection(self):
        for offset in range(0, 61, 5):
            last = self.engine.process(reading(offset, -19 + offset / 60 * 0.4), now=BASE + 300)
        self.assertFalse(last["telemetry"]["trend_ready"])
        self.assertIsNone(last["telemetry"]["predicted_breach_minutes"])

    def test_true_sliding_window_and_gap_detection(self):
        for offset in range(0, 121, 5):
            self.engine.process(reading(offset), now=BASE + offset)
        state = self.engine._state("TEST-7")
        self.assertEqual(state["history"][0][0], BASE + 60)
        self.assertEqual(trend([[0, -20], [10, -19], [60, -18]]), (0.0, False))

    def test_incident_extrema_update_without_new_alert(self):
        first, second = self.feed([-15, -10])
        self.assertIsNone(second["alert"])
        self.assertEqual(second["telemetry"]["incident"]["max_temperature"], -10)
        self.assertEqual(len(second["telemetry"]["incident"]["events"]), 1)


class PersistenceTests(unittest.TestCase):
    def setUp(self):
        root = str(Path(os.environ["LOCALAPPDATA"]) / "Temp" / "opencode") if os.name == "nt" else None
        if root:
            Path(root).mkdir(parents=True, exist_ok=True)
        self.temp = tempfile.TemporaryDirectory(dir=root)
        self.processor_path = str(Path(self.temp.name) / "processor.sqlite3")
        self.api_path = str(Path(self.temp.name) / "api.sqlite3")

    def tearDown(self):
        self.temp.cleanup()

    def test_processor_restart_preserves_incident_and_outbox(self):
        engine = Engine(self.processor_path)
        first = engine.process(reading(0, -15), now=BASE)
        identity = first["telemetry"]["incident"]["incident_id"]
        engine.close()
        engine = Engine(self.processor_path)
        self.assertEqual(engine.pending()[0][1], first)
        second = engine.process(reading(5, -10), now=BASE + 5)
        self.assertEqual(second["telemetry"]["incident"]["incident_id"], identity)
        self.assertEqual(second["telemetry"]["incident"]["max_temperature"], -10)
        for event_id, _ in engine.pending():
            engine.acknowledge(event_id)
        self.assertEqual(engine.pending(), [])
        engine.close()

    def test_api_restart_preserves_received_history_and_latest_timestamp(self):
        store = Store(self.api_path)
        first = received(0, 90)
        second = received(5, 95)
        for sample in (first, second):
            store.ingest_received_telemetry(sample, iso(BASE + 5))
        store.close()
        store = Store(self.api_path)
        snap = store.snapshot()
        self.assertEqual(snap["incidents"], [])
        self.assertEqual(snap["vehicles"][0]["last_updated"], iso(BASE + 5))
        self.assertEqual(snap["vehicles"][0]["engine_temp_c"], 95)
        self.assertEqual(len(snap["temp_history"]["TEST-7"]), 2)
        self.assertEqual(store.ingest_received_telemetry(first, iso(BASE + 5)), [])
        self.assertEqual(store.ingest_received_telemetry(second, iso(BASE + 5)), [])
        self.assertEqual(store.snapshot(), snap)
        store.close()

    def test_legacy_cargo_payloads_are_not_dashboard_visible(self):
        store = Store(self.api_path)
        store.ingest("telemetry", reading(0, vehicle_id="LEGACY"), iso(BASE))
        store.ingest_received_telemetry(received(1, vehicle_id="TEST-7"), iso(BASE + 1))
        self.assertEqual(len(store.records("vehicles")), 2)
        vehicles = store.received_vehicles()
        self.assertEqual([v["vehicle_id"] for v in vehicles], ["TEST-7"])
        self.assertEqual(vehicles[0]["source"], "received_telematics")
        self.assertNotIn("cargo_type", vehicles[0])
        self.assertNotIn("setpoint_celsius", vehicles[0])
        snap = store.snapshot()
        self.assertEqual(snap["incidents"], [])
        self.assertEqual(snap["alerts"], [])
        self.assertEqual(snap["compliance"], [])
        self.assertTrue(
            all(row["kind"] in ("received", "context") for row in snap["audit"])
        )
        store.close()

    def test_zero_temperature_is_persisted_and_alerts_deduplicated(self):
        engine = Engine(":memory:")
        store = Store(self.api_path)
        output = engine.process(reading(0, 0), now=BASE)
        store.ingest("telemetry", output["telemetry"], iso(BASE))
        self.assertEqual(store.records("vehicles")[0]["temperature_celsius"], 0)
        self.assertTrue(store.ingest("alerts", output["alert"], iso(BASE)))
        self.assertEqual(store.ingest("alerts", output["alert"], iso(BASE)), [])
        store.close()
        engine.close()

    def test_stale_vehicles_remain_unknown_and_audit_history_is_preserved(self):
        store = Store(self.api_path)
        store.ingest_received_telemetry(received(0), iso(BASE))
        store.ingest_received_telemetry(received(5, vehicle_id="FRESH"), iso(BASE + 5))
        self.assertEqual(
            [v["vehicle_id"] for v in store.records("vehicles")],
            ["FRESH", "TEST-7"],
        )
        self.assertEqual(store.prune_vehicles(BASE + 2), ["TEST-7"])
        self.assertEqual(
            [v["vehicle_id"] for v in store.records("vehicles")], ["FRESH", "TEST-7"]
        )
        stale = next(v for v in store.records("vehicles") if v["vehicle_id"] == "TEST-7")
        self.assertEqual(stale["severity"], "unknown")
        self.assertTrue(stale["telemetry_stale"])
        self.assertEqual(store.prune_vehicles(BASE + 2), [])
        # Identity, observations and audit evidence all remain.
        self.assertIn("TEST-7", store.temp_history())
        self.assertIn("FRESH", store.temp_history())
        audit = store.audit_trail(received_only=True)
        self.assertEqual({row["vehicle_id"] for row in audit}, {"TEST-7", "FRESH"})
        self.assertTrue(all(row["kind"] == "received" for row in audit))
        store.close()

    def test_existing_history_is_backfilled_into_audit_on_startup(self):
        db = sqlite3.connect(self.api_path)
        db.executescript("""
            CREATE TABLE history (vehicle_id TEXT, ts REAL, payload TEXT,
                                  PRIMARY KEY(vehicle_id,ts));
        """)
        db.execute(
            "INSERT INTO history VALUES (?,?,?)",
            ("OLD-1", BASE, json.dumps(reading(0, vehicle_id="OLD-1"))),
        )
        db.commit()
        db.close()

        store = Store(self.api_path)
        audit = store.audit_trail()
        self.assertEqual(len(audit), 1)
        self.assertEqual(audit[0]["vehicle_id"], "OLD-1")
        self.assertEqual(audit[0]["kind"], "telemetry")
        self.assertEqual(audit[0]["timestamp"], iso(BASE).replace("+00:00", "Z"))
        self.assertEqual(len(store.audit_trail()), 1)  # reopening is idempotent
        store.close()

    def test_restart_clears_persisted_trail_geometry(self):
        store = Store(self.api_path)
        store.ingest(
            "telemetry",
            reading(
                0,
                trail=[[10.0, 20.0], [10.1, 20.1]],
                route=[[1.0, 2.0]],
                stops=[[3.0, 4.0]],
            ),
            iso(BASE),
        )
        self.assertTrue(store.records("vehicles")[0]["trail"])
        store.clear_vehicle_trails()
        vehicle = store.records("vehicles")[0]
        self.assertEqual(vehicle["trail"], [])
        self.assertEqual(vehicle["route"], [])
        self.assertEqual(vehicle["stops"], [])
        store.close()

    def test_enrichment_publishes_only_observed_gps_trail(self):
        import api.main as api

        with api.state_lock:
            api.trail_records.clear()
            api.run_ids.clear()
        try:
            enriched = api.enrich_telemetry({
                "vehicle_id": "GPS-7",
                "timestamp": iso(BASE),
                "latitude": 10.1234567,
                "longitude": 20.7654321,
                "route": [[1, 2], [3, 4]],
                "stops": [[5, 6]],
                "depots": [{"latitude": 7, "longitude": 8}],
            })
            self.assertEqual(enriched["route"], [])
            self.assertEqual(enriched["stops"], [])
            self.assertEqual(enriched["trail"], [[10.123457, 20.765432]])
            self.assertEqual(
                api.current_network(),
                {"depots": [], "stops": [], "route_source": "gps_trail"},
            )

            jumped = api.enrich_telemetry({
                "vehicle_id": "GPS-7",
                "timestamp": iso(BASE + 15),
                "latitude": 40.0,
                "longitude": -150.0,
            })
            self.assertEqual(jumped["trail"], [[40.0, -150.0]])
        finally:
            with api.state_lock:
                api.trail_records.clear()
                api.run_ids.clear()

    def test_missing_timestamp_not_silently_replaced_with_receive_time(self):
        store = Store(self.api_path)
        with self.assertRaises(ValueError):
            store.ingest("telemetry", {"vehicle_id": "7", "temperature_celsius": 0}, iso(BASE))
        self.assertEqual(store.records("vehicles"), [])
        store.close()

    def test_legacy_payload_cannot_assert_healthy_or_closed_door(self):
        store = Store(self.api_path)
        store.ingest("telemetry", {**reading(0), "severity": "normal", "cause": "refrigeration_failure",
                                  "door_open": False, "trend_ready": True}, iso(BASE))
        vehicle = store.records("vehicles")[0]
        self.assertEqual(vehicle["severity"], "unknown")
        self.assertEqual(vehicle["cause"], "unknown")
        self.assertIsNone(vehicle["door_open"])
        self.assertFalse(vehicle["trend_ready"])
        store.close()

    def test_api_health_and_sse_snapshot_distinguish_connected_from_live(self):
        import asyncio
        import api.main as api
        store = Store(self.api_path)
        store.ingest_received_telemetry(received(0), iso(BASE))
        original_store = api.store
        with api.runtime_lock:
            original_runtime = dict(api.runtime)
            api.runtime.update(kafka_status="receiving", last_received_at=iso(BASE), last_error=None)
        api.store = store
        try:
            with patch("api.main.time.time", return_value=BASE + 1):
                self.assertEqual(api.health()["status"], "ok")
            with patch("api.main.time.time", return_value=BASE + 46):
                self.assertEqual(api.health()["status"], "degraded")
                self.assertFalse(api.stream_status()["telemetry_live"])

            async def snapshot():
                response = await api.sse()
                stream = response.body_iterator
                try:
                    frame = await anext(stream)
                    return json.loads(frame.removeprefix("data: ").strip())
                finally:
                    await stream.aclose()
            event = asyncio.run(snapshot())
            self.assertEqual(event["type"], "snapshot")
            self.assertEqual(event["data"]["vehicles"][0]["last_updated"], iso(BASE))
            self.assertEqual(len(event["data"]["temp_history"]["TEST-7"]), 1)
            self.assertIn("stream_status", event["data"])
        finally:
            api.store = original_store
            with api.runtime_lock:
                api.runtime.clear()
                api.runtime.update(original_runtime)
            store.close()


    def test_ongoing_report_is_draft_and_finalizes_with_recovery(self):
        engine = Engine(":memory:")
        store = Store(self.api_path)
        try:
            first = engine.process(reading(0, -15), now=BASE)
            store.ingest("telemetry", first["telemetry"], iso(BASE))
            report = store.records("compliance")[0]
            self.assertEqual(report["document_status"], "draft")
            self.assertIsNone(report["breach_end"])
            identity = report["evidence_id"]
            for offset in range(5, 51, 5):
                output = engine.process(reading(offset, -20), now=BASE + offset)
                store.ingest("telemetry", output["telemetry"], iso(BASE + offset))
                if output["evidence"]:
                    store.ingest("compliance", output["evidence"], iso(BASE + offset))
            final = store.records("compliance")[0]
            self.assertEqual(final["evidence_id"], identity)
            self.assertEqual(final["document_status"], "final")
            self.assertIsNotNone(final["breach_end"])
            self.assertEqual(final["peak_temperature"], -15)
            self.assertEqual(final["min_allowed_celsius"], -25)
            self.assertEqual(len(store.records("compliance")), 1)
        finally:
            store.close()
            engine.close()

    def test_new_session_interrupts_old_one_without_faking_resolution(self):
        old_engine, new_engine, store = Engine(":memory:"), Engine(":memory:"), Store(self.api_path)
        try:
            old = old_engine.process(reading(0, -15), now=BASE)
            new = new_engine.process(reading(60, -14), now=BASE + 60)
            store.ingest("telemetry", old["telemetry"], iso(BASE))
            store.ingest("telemetry", new["telemetry"], iso(BASE + 60))
            records = store.records("incidents")
            self.assertEqual(sum(i["status"] == "open" for i in records), 1)
            interrupted = next(i for i in records if i["status"] == "interrupted")
            self.assertIsNone(interrupted["end_time"])
            self.assertEqual(interrupted["superseded_by"], new["telemetry"]["incident"]["incident_id"])
            self.assertEqual(len(store.audit_trail("TEST-7")) > 2, True)
        finally:
            store.close()
            old_engine.close()
            new_engine.close()

    def test_initial_reconciliation_preserves_old_data_and_marks_superseded_sessions(self):
        store = Store(self.api_path)
        engine = Engine(":memory:")
        try:
            original = engine.process(reading(0, -15), now=BASE)["telemetry"]["incident"]
            for index in range(5):
                item = {**original, "incident_id": f"OLD-{index}", "start_time": iso(BASE + index), "last_event_time": iso(BASE + index)}
                store.db.execute("INSERT INTO incidents VALUES (?,?,?)", (item["incident_id"], BASE + index, json.dumps(item)))
            store.db.commit()
            store.close()
            store = Store(self.api_path)
            store._reconcile_existing_incidents()  # explicit legacy housekeeping, not the received-view startup
            records = store.records("incidents")
            self.assertEqual(len(records), 5)
            self.assertEqual(sum(i["status"] == "open" for i in records), 1)
            self.assertEqual(sum(i["status"] == "interrupted" for i in records), 4)
            self.assertEqual(len(store.records("compliance")), 5)
            self.assertTrue(all(doc["document_status"] == "draft" for doc in store.records("compliance")))
        finally:
            store.close()
            engine.close()

    def test_checkpoint_data_is_not_sent_to_dashboard_or_audit(self):
        store, engine = Store(self.api_path), Engine(":memory:")
        try:
            output = engine.process(reading(0, -15), now=BASE)
            self.assertIn("_checkpoint", output["telemetry"])
            store.ingest("telemetry", output["telemetry"], iso(BASE))
            self.assertNotIn("_checkpoint", store.records("vehicles")[0])
            telemetry = next(row for row in store.audit_trail() if row["kind"] == "telemetry")
            self.assertNotIn("_checkpoint", telemetry["data"])
        finally:
            store.close()
            engine.close()

    def test_bounded_stream_checkpoints_preserve_full_backend_timeline(self):
        store, engine = Store(self.api_path), Engine(":memory:")
        try:
            for index in range(150):
                output = engine.process(reading(index * 5, -15 if index % 2 == 0 else -26), now=BASE + index * 5)
                store.ingest("telemetry", output["telemetry"], iso(BASE + index * 5))
            self.assertEqual(output["telemetry"]["incident"]["event_count"], 150)
            self.assertEqual(len(output["telemetry"]["incident"]["events"]), 128)
            self.assertEqual(len(store.records("incidents")[0]["events"]), 150)
            row = store.db.execute("SELECT payload FROM history WHERE vehicle_id=? ORDER BY ts DESC LIMIT 1", ("TEST-7",)).fetchone()
            self.assertNotIn("incident", json.loads(row[0]))
            self.assertNotIn("TEST-7", store.temp_history())  # legacy cargo is not received engine data
        finally:
            store.close()
            engine.close()


class CheckpointTests(unittest.TestCase):
    def test_disk_loss_restores_incident_window_and_pending_outputs(self):
        original, replacement = Engine(":memory:"), Engine(":memory:")
        try:
            output = original.process(reading(0, -15), now=BASE)
            checkpoint = json.loads(json.dumps(output["telemetry"]))
            self.assertTrue(replacement.restore_checkpoint(checkpoint))
            self.assertEqual(replacement.pending()[0][1]["alert"], output["alert"])
            self.assertIsNone(replacement.process(reading(0, -15), now=BASE))
            continued = replacement.process(reading(5, -12), now=BASE + 5)
            self.assertEqual(continued["telemetry"]["incident"]["incident_id"], output["telemetry"]["incident"]["incident_id"])
            self.assertEqual(continued["telemetry"]["incident"]["max_temperature"], -12)
            self.assertEqual(len(replacement._state("TEST-7")["history"]), 2)
        finally:
            original.close()
            replacement.close()

    def test_completed_recovery_checkpoint_replays_final_evidence(self):
        original, replacement = Engine(":memory:"), Engine(":memory:")
        try:
            original.process(reading(0, -15), now=BASE)
            for offset in range(5, 51, 5):
                output = original.process(reading(offset, -20), now=BASE + offset)
                if output["evidence"]:
                    break
            self.assertTrue(replacement.restore_checkpoint(output["telemetry"]))
            self.assertIsNone(replacement._state("TEST-7")["incident"])
            self.assertEqual(replacement.pending()[0][1]["evidence"]["evidence_id"], output["evidence"]["evidence_id"])
        finally:
            original.close()
            replacement.close()

    def test_restoration_uses_fixed_snapshot_and_only_latest_checkpoint(self):
        from types import SimpleNamespace
        original, replacement = Engine(":memory:"), Engine(":memory:")
        try:
            outputs = [original.process(reading(offset, -15), now=BASE + offset)["telemetry"] for offset in (0, 5, 10)]
            partition = ("telemetry", 0)
            class Reader:
                def partitions_for_topic(self, _): return {0}
                def beginning_offsets(self, _): return {partition: 0}
                def end_offsets(self, _): return {partition: 2}
                def assign(self, _): self.offset = 0
                def seek(self, _, offset): self.offset = offset
                def position(self, _): return self.offset
                def poll(self, **_):
                    self.offset = 3
                    return {partition: [SimpleNamespace(offset=i, value=json.dumps(payload).encode()) for i, payload in enumerate(outputs)]}
            self.assertEqual(restore_kafka_checkpoints(replacement, Reader(), "telemetry", lambda t, p: (t, p)), 1)
            self.assertEqual(replacement._state("TEST-7")["last_ts"], BASE + 5)
            self.assertEqual(len(replacement.pending()), 1)
        finally:
            original.close()
            replacement.close()

    def test_restoration_timeout_does_not_install_partial_state(self):
        engine = Engine(":memory:")
        try:
            partition = ("telemetry", 0)
            class Reader:
                def partitions_for_topic(self, _): return {0}
                def beginning_offsets(self, _): return {partition: 0}
                def end_offsets(self, _): return {partition: 1}
                def assign(self, _): pass
                def seek(self, *_): pass
                def position(self, _): return 0
            with patch("condense.coldchain.time.monotonic", side_effect=[0, 2]):
                with self.assertRaises(RuntimeError):
                    restore_kafka_checkpoints(engine, Reader(), "telemetry", lambda t, p: (t, p), timeout=1)
            self.assertEqual(engine.pending(), [])
        finally:
            engine.close()


class ContextRulesTests(unittest.TestCase):
    def setUp(self):
        self.rules = ContextRules(TEST_ACTIVE_IDS)

    def health(self, offset=0, **overrides):
        data = {
            "schema_version": "1.0",
            "event_type": "vehicle_health",
            "asset_id": "TRUCK_001",
            "timestamp": iso(BASE + offset),
            "engine": {"engine_temp_c": 72, "coolant_temp_c": 66, "oil_pressure_psi": 31},
            "electrical": {"battery_voltage": 14.2},
            "cooling": {"coolant_level_pct": 92},
            "diagnostic_trouble_codes": [],
        }
        data.update(overrides)
        return data

    def test_asset_ids_map_to_active_fleet_by_stream_index(self):
        self.assertEqual(map_vehicle_id("TRUCK_001", TEST_ACTIVE_IDS), "20101090")
        self.assertEqual(map_vehicle_id("TRUCK_002", TEST_ACTIVE_IDS), "20101091")
        self.assertEqual(map_vehicle_id("TRUCK_031", TEST_ACTIVE_IDS), "20101090")
        self.assertEqual(map_vehicle_id("VAN_013", TEST_ACTIVE_IDS), "20101092")

    def test_health_warning_keeps_source_asset_and_metrics(self):
        events = self.rules.process("vehicle-health", self.health(
            engine_temp_c=112,
            diagnostic_trouble_codes=["P0299"],
        ))
        self.assertEqual(len(events), 1)
        event = events[0]
        self.assertEqual(event["vehicle_id"], "20101090")
        self.assertEqual(event["source_asset_id"], "TRUCK_001")
        self.assertEqual(event["severity"], "warning")
        self.assertEqual(event["source"], CONTEXT_SOURCE)
        self.assertEqual(event["context"]["metrics"]["dtc_count"], 1)
        self.assertIn("P0299", event["message"])

    def test_normal_summaries_are_rate_limited(self):
        first = self.rules.process("vehicle-health", self.health(0))
        second = self.rules.process("vehicle-health", self.health(5))
        later = self.rules.process("vehicle-health", self.health(35))
        self.assertEqual(len(first), 1)
        self.assertEqual(second, [])
        self.assertEqual(len(later), 1)

    def test_geofence_uses_observed_grid_not_named_zone(self):
        initial = self.rules.process("geofence", {
            "asset_id": "VAN_011", "timestamp": iso(BASE),
            "latitude": 13.0, "longitude": 77.5,
        })
        self.assertEqual(len(initial), 1)
        self.assertEqual(initial[0]["severity"], "normal")
        self.assertIn("observed-", initial[0]["message"])

        same = self.rules.process("geofence", {
            "asset_id": "VAN_011", "timestamp": iso(BASE + 5),
            "latitude": 13.0001, "longitude": 77.5001,
        })
        self.assertEqual(same, [])

        moved = self.rules.process("geofence", {
            "asset_id": "VAN_011", "timestamp": iso(BASE + 10),
            "latitude": 13.05, "longitude": 77.5,
        })
        self.assertEqual(len(moved), 2)
        self.assertEqual(moved[0]["context"]["metrics"]["transition"], "exit")
        self.assertEqual(moved[1]["severity"], "warning")
        self.assertEqual(moved[1]["context"]["metrics"]["transition"], "enter")
        self.assertNotEqual(moved[0]["alert_id"], moved[1]["alert_id"])

    def test_logistics_drops_all_planned_route_geometry(self):
        events = self.rules.process("logistics", {
            "asset_id": "VAN_021", "timestamp": iso(BASE),
            "shipment_id": "SHIP_1", "shipment": {"package_count": 4, "delivery_priority": "standard"},
            "route": {"total_stops": 12, "planned_route_distance_km": 82.5},
            "location": {"latitude": 13.0, "longitude": 77.5},
        })
        self.assertEqual(len(events), 1)
        serialized = json.dumps(events[0])
        self.assertNotIn("planned_route", serialized)
        self.assertNotIn("total_stops", serialized)
        self.assertNotIn("route_id", serialized)

    def test_driver_safety_warning(self):
        events = self.rules.process("driver-behavior", {
            "asset_id": "TRUCK_031", "timestamp": iso(BASE),
            "speed_kmh": 92, "longitudinal_acceleration_mps2": 0.4,
            "seatbelt_fastened": False,
            "driver_monitoring": {"phone_detected": True, "eyes_closed": False},
        })
        self.assertEqual(len(events), 1)
        self.assertEqual(events[0]["severity"], "warning")
        self.assertIn("phone use", events[0]["message"])


class ContextPersistenceTests(unittest.TestCase):
    def setUp(self):
        root = str(Path(os.environ["LOCALAPPDATA"]) / "Temp" / "opencode") if os.name == "nt" else None
        if root:
            Path(root).mkdir(parents=True, exist_ok=True)
        self.temp = tempfile.TemporaryDirectory(dir=root)
        self.path = str(Path(self.temp.name) / "context-api.sqlite3")

    def tearDown(self):
        self.temp.cleanup()

    def test_context_joins_vehicle_without_marking_it_fresh(self):
        store = Store(self.path)
        store.ingest("telemetry", reading(0), iso(BASE + 10))
        event = ContextRules(TEST_ACTIVE_IDS).process("vehicle-health", {
            "asset_id": "TRUCK_001", "timestamp": iso(BASE),
            "engine": {"engine_temp_c": 72, "coolant_temp_c": 66, "oil_pressure_psi": 31},
            "electrical": {"battery_voltage": 14.2},
            "cooling": {"coolant_level_pct": 92},
            "diagnostic_trouble_codes": [],
        })[0]
        event["vehicle_id"] = "TEST-7"
        events = store.ingest("alerts", event, iso(BASE + 10))
        self.assertEqual([e["type"] for e in events], ["context"])
        vehicle = store.records("vehicles")[0]
        self.assertEqual(vehicle["last_updated"], iso(BASE))
        self.assertEqual(
            vehicle["contexts"]["vehicle-health"]["source_asset_id"], "TRUCK_001"
        )
        self.assertEqual(
            store.snapshot()["contexts"]["TEST-7"]["vehicle-health"]["severity"], "normal"
        )
        audit = store.audit_trail("TEST-7")
        self.assertEqual([row["kind"] for row in audit], ["context", "telemetry"])
        self.assertEqual(audit[0]["data"]["source_asset_id"], "TRUCK_001")
        self.assertEqual(store.ingest("context", event, iso(BASE + 10)), [])
        self.assertEqual(len(store.audit_trail("TEST-7")), 2)
        store.close()


class FleetDiscoveryTests(unittest.TestCase):
    def test_context_restart_restores_latest_retained_revision(self):
        from types import SimpleNamespace
        partition = ("alerts", 0)
        records = [
            {"source": CONTEXT_SOURCE, "context_kind": "vehicle-health", "timestamp": iso(BASE)},
            {"source": CONTEXT_SOURCE, "event_type": "context_checkpoint", "state": {"_revision": 4, "discovered_vehicle_ids": ["V001", "V002"]}},
            {"source": CONTEXT_SOURCE, "event_type": "context_checkpoint", "state": {"_revision": 5, "discovered_vehicle_ids": ["V001", "V002", "V003"]}},
        ]
        class Reader:
            def partitions_for_topic(self, _): return {0}
            def beginning_offsets(self, _): return {partition: 0}
            def end_offsets(self, _): return {partition: 3}
            def assign(self, _): self.offset = 0
            def seek(self, _, offset): self.offset = offset
            def position(self, _): return self.offset
            def poll(self, **_):
                self.offset = 3
                return {partition: [SimpleNamespace(offset=i, value=json.dumps(record).encode()) for i, record in enumerate(records)]}
        recovered = restore_context_checkpoints({}, Reader(), "alerts", lambda t, p: (t, p))
        self.assertEqual(recovered["_revision"], 5)
        self.assertEqual(len(recovered["discovered_vehicle_ids"]), 3)
        newer_cache = {"_revision": 10}
        self.assertEqual(restore_context_checkpoints(newer_cache, Reader(), "alerts", lambda t, p: (t, p)), newer_cache)

    def test_default_context_has_no_hardcoded_fleet(self):
        self.assertEqual(DEFAULT_ACTIVE_IDS, ())
        event = ContextRules().process("logistics", {
            "asset_id": "TRUCK_123", "timestamp": iso(BASE),
        })[0]
        self.assertEqual(event["vehicle_id"], "TRUCK_123")
        self.assertEqual(event["correlation_method"], "unassociated_source_asset")

    def test_discovery_accepts_more_than_five_vehicles(self):
        rules = ContextRules()
        ids = [f"V{i:03d}" for i in range(1, 51)]
        rules.observe_fleet({"fleet_ids": ids, "vehicle_id": "V051"})
        self.assertEqual(len(rules.active_ids), 51)
        event = rules.process("logistics", {"asset_id": "TRUCK_050", "timestamp": iso(BASE)})[0]
        self.assertEqual(event["vehicle_id"], "V050")
        self.assertEqual(event["context"]["correlation_slot_count"], 51)
        self.assertEqual(event["correlation_method"], "synthetic_stream_index")

    def test_configured_seed_does_not_limit_discovered_fleet(self):
        rules = ContextRules(TEST_ACTIVE_IDS)
        rules.observe_fleet({"vehicleId": "fleet-extra-6"})
        self.assertIn("fleet-extra-6", rules.active_ids)
        self.assertEqual(len(rules.active_ids), 6)
        restored = ContextRules()
        restored.state = json.loads(json.dumps(rules.state))
        restored.observe_fleet({})
        self.assertEqual(restored.active_ids, rules.active_ids)

    def test_matching_reported_identity_takes_precedence_over_demo_index(self):
        rules = ContextRules(["fleet-a", "fleet-b"])
        event = rules.process("logistics", {
            "asset_id": "TRUCK_002", "vehicle_id": "fleet-a", "timestamp": iso(BASE),
        })[0]
        self.assertEqual(event["vehicle_id"], "fleet-a")
        self.assertEqual(event["correlation_method"], "matching_vehicle_id")

    def test_api_accepts_nonempty_ids_without_simulator_specific_format(self):
        from api.main import valid_vehicle_payload
        for identity in ["truck-001", "TRUCK_032", "fleet/asset-A", "V999", "20101099", 12]:
            self.assertTrue(valid_vehicle_payload({"vehicle_id": identity}))
        for identity in ["", "   ", None, True, {}, []]:
            self.assertFalse(valid_vehicle_payload({"vehicle_id": identity}))


if __name__ == "__main__":
    unittest.main()
