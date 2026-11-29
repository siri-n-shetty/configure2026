import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from api.decisions import build_brief, LOOKBACK_SECONDS
from api.storage import Store, normalize_received_telemetry, observed_cell_id
from condense.context import CONTEXT_SOURCE, ContextRules, _zone_id

NOW = 1_800_000_000


def stamp(seconds):
    from datetime import datetime, timezone
    return datetime.fromtimestamp(seconds, timezone.utc).isoformat()


def vehicle(vid="20101090", engine=88, age=0, run="R"):
    return {"vehicle_id": vid, "source": "received_telematics", "timestamp": stamp(NOW - age),
            "last_updated": stamp(NOW - age), "engine_temp_c": engine, "rpm": 2200,
            "speed_kmh": 60, "latitude": 13.001, "longitude": 77.501, "run_id": run}


def observation(vid="20101090", age=0, engine=88, speed=60, run="R"):
    return {"vehicle_id": vid, "source": "received_telematics", "timestamp": stamp(NOW - age),
            "cell_id": observed_cell_id(13.001, 77.501), "engine_temp_c": engine,
            "speed_kmh": speed, "rpm": 2200, "run_id": run}


def context(vid="20101090", kind="vehicle-health", age=0, severity="warning", metrics=None, asset="TRUCK_001", run="CTX"):
    metrics = metrics or {}
    return {"vehicle_id": vid, "source": CONTEXT_SOURCE, "timestamp": stamp(NOW - age),
            "context_kind": kind, "severity": severity, "source_asset_id": asset, "run_id": run,
            "message": "Observed warning", "alert_id": f"{vid}:{kind}:{age}:{asset}:{run}:{metrics.get('transition')}",
            "context": {"context_kind": kind, "timestamp": stamp(NOW - age), "metrics": metrics}}


class DecisionTests(unittest.TestCase):
    def test_contract_and_derived_flags(self):
        brief = build_brief([vehicle(engine=111)], [], [context(metrics={"coolant_temp_c": 106})], now=NOW)
        self.assertEqual(set(brief), {"generated_at", "freshness", "attention_ranking", "warning_trend", "observed_area_baselines",
                                      "driver_behavior_density", "geofence_dwell", "provenance"})
        ranking = brief["attention_ranking"][0]
        self.assertEqual(ranking["level"], "REVIEW")
        self.assertEqual(set(ranking["metrics"]), {"engine_temp_c", "coolant_temp_c", "rpm", "temp_delta_vs_area"})
        self.assertEqual(ranking["metrics"]["coolant_temp_c"], 106)
        self.assertTrue(any(not reason["derived"] for reason in ranking["reasons"]))
        self.assertTrue(all(set(("label", "detail", "source", "derived")) <= set(reason) for reason in ranking["reasons"]))
        self.assertTrue(brief["provenance"]["derived_values_labeled"])
        json.dumps(brief, allow_nan=False)

    def test_no_legacy_processor_rows_or_invented_cargo_fields(self):
        legacy = {**vehicle("legacy", engine=999), "source": "coldchain-v2", "cargo_type": "insulin", "setpoint_celsius": -20}
        malicious = {**vehicle(), "cargo_temperature": -99, "door_state": "closed", "refrigeration_state": "failure"}
        legacy_observation = {**observation(), "source": "coldchain-v2", "engine_temp_c": 999}
        legacy_context = {**context(), "source": "coldchain-v2"}
        brief = build_brief([legacy, malicious], [legacy_observation], [legacy_context], now=NOW)
        self.assertEqual(len(brief["attention_ranking"]), 1)
        self.assertEqual(brief["attention_ranking"][0]["level"], "NOMINAL")
        self.assertEqual(brief["provenance"]["invented_fields_displayed"], 0)
        def keys(value):
            if isinstance(value, dict):
                return set(value).union(*(keys(item) for item in value.values()))
            if isinstance(value, list):
                return set().union(*(keys(item) for item in value))
            return set()
        self.assertFalse(keys(brief) & {"cargo_type", "cargo_temperature", "setpoint_celsius", "door_state", "refrigeration_state", "planned_route", "stops", "depots"})

    def test_stale_slots_are_not_used_in_statistics_or_attention_metrics(self):
        brief = build_brief([vehicle(age=60, engine=111)], [observation(age=10)], [context()], now=NOW)
        self.assertEqual(brief["attention_ranking"][0]["level"], "STALE")
        self.assertTrue(all(value is None for value in brief["attention_ranking"][0]["metrics"].values()))
        self.assertEqual(brief["observed_area_baselines"], [])
        self.assertEqual(brief["warning_trend"], [])
        self.assertFalse(brief["freshness"]["live"])

    def test_stale_context_is_not_a_current_supporting_reason(self):
        brief = build_brief([vehicle()], [], [context(age=60)], now=NOW)
        self.assertEqual(brief["attention_ranking"][0]["level"], "NOMINAL")
        # Still a real historical observation within the documented 30-minute window.
        self.assertEqual(sum(row["count"] for row in brief["warning_trend"]), 1)

    def test_expired_window_and_future_events_are_excluded(self):
        brief = build_brief([vehicle()], [observation(age=LOOKBACK_SECONDS + 1)],
                            [context(age=LOOKBACK_SECONDS + 1), context(age=-60)], now=NOW)
        self.assertEqual(sum(row["count"] for row in brief["warning_trend"]), 0)
        self.assertEqual(brief["observed_area_baselines"][0]["sample_count"], 0)

    def test_area_baseline_requires_enough_samples_and_distinct_peers(self):
        fleet = [vehicle("A", 111), vehicle("B", 92), vehicle("C", 92)]
        samples = [observation("B", age, 92) for age in (20, 15)] + [observation("C", age, 92) for age in (20, 15)]
        first = build_brief(fleet, samples, [], now=NOW)
        a = next(row for row in first["observed_area_baselines"] if row["vehicle_id"] == "A")
        self.assertEqual(a["sample_count"], 4)
        self.assertIsNone(a["median_engine_temp_c"])
        samples.append(observation("B", 10, 92))
        # A's own measurements must not dilute a peer comparison.
        samples.extend(observation("A", age, 200) for age in range(100, 130))
        enough = build_brief(fleet, samples, [], now=NOW)
        a = next(row for row in enough["observed_area_baselines"] if row["vehicle_id"] == "A")
        self.assertEqual((a["sample_count"], a["distinct_vehicles"]), (5, 2))
        self.assertEqual(a["median_engine_temp_c"], 92)
        self.assertEqual(a["delta_engine_temp_c"], 19)
        self.assertEqual(a["median_rpm"], 2200)
        self.assertEqual(a["delta_rpm"], 0)
        self.assertIn("prior_warning_count_in_cell", a)
        reasons = next(row for row in enough["attention_ranking"] if row["vehicle_id"] == "A")["reasons"]
        self.assertTrue(any(reason["label"] == "Above observed-area baseline" for reason in reasons))

    def test_warning_trend_uses_ten_minute_buckets(self):
        events = [context(age=age) for age in (0, 60, 120, 300, 450, 600)]
        buckets = sorted({row["bucket"] for row in build_brief([vehicle()], [], events, now=NOW)["warning_trend"]
                          if row["count"]})
        self.assertEqual(len(buckets), 2)
        from datetime import datetime
        first = datetime.fromisoformat(buckets[0].replace("Z", "+00:00"))
        second = datetime.fromisoformat(buckets[1].replace("Z", "+00:00"))
        self.assertEqual((second - first).total_seconds(), 600)

    def test_low_received_fuel_is_a_labelled_watch_without_cargo_claim(self):
        low_fuel = {**vehicle(), "fuel_level_pct": 8}
        brief = build_brief([low_fuel], [], [], now=NOW)
        ranking = brief["attention_ranking"][0]
        self.assertEqual(ranking["level"], "WATCH")
        self.assertTrue(any(reason["label"] == "Low received fuel level" for reason in ranking["reasons"]))
        self.assertEqual(brief["provenance"]["invented_fields_displayed"], 0)

    def test_warning_count_is_attributed_to_last_received_cell(self):
        fleet = [vehicle("A", 111), vehicle("B", 92), vehicle("C", 92)]
        samples = [observation("B", age, 92) for age in (20, 15, 10)] + [observation("C", age, 92) for age in (20, 15)]
        samples.extend(observation("A", age, 200) for age in range(100, 130))
        warning = context("B", age=5, metrics={"coolant_temp_c": 108})
        area = next(row for row in build_brief(fleet, samples, [warning], now=NOW)["observed_area_baselines"]
                    if row["vehicle_id"] == "A")
        self.assertEqual(area["sample_count"], 5)
        self.assertEqual(area["prior_warning_count_in_cell"], 1)

    def test_many_samples_from_one_peer_are_not_enough(self):
        brief = build_brief([vehicle("A", 111), vehicle("B", 92)], [observation("B", age, 92) for age in range(10)], [], now=NOW)
        a = next(row for row in brief["observed_area_baselines"] if row["vehicle_id"] == "A")
        self.assertEqual(a["distinct_vehicles"], 1)
        self.assertIsNone(a["delta_engine_temp_c"])

    def test_other_telemetry_runs_do_not_affect_baselines_or_distance(self):
        fleet = [vehicle("A"), vehicle("B"), vehicle("C")]
        samples = [observation(vid, age, 999, run="OLD") for vid in ("A", "B", "C") for age in range(10)]
        brief = build_brief(fleet, samples, [], now=NOW)
        self.assertTrue(all(row["sample_count"] == 0 for row in brief["observed_area_baselines"]))
        self.assertEqual(brief["driver_behavior_density"], [])

    def test_driver_density_is_per_vehicle_slot_not_per_driver(self):
        samples = [observation(age=age) for age in (90, 60, 30, 0)]
        events = [{**context(kind="driver-behavior", age=age), "driver_id": driver} for age, driver in ((60, "Alice"), (30, "Bob"), (0, "Alice"))]
        brief = build_brief([vehicle()], samples, events, now=NOW)
        self.assertEqual(len(brief["driver_behavior_density"]), 1)
        density = brief["driver_behavior_density"][0]
        self.assertEqual(density["vehicle_id"], "20101090")
        self.assertEqual(density["warnings"], 3)
        self.assertEqual(density["estimated_km"], 1.5)
        self.assertEqual(density["warnings_per_km"], 2)
        self.assertNotIn("driver_id", density)
        self.assertIsNotNone(density["peak_window"])

    def test_zero_distance_or_missing_speed_never_invents_density(self):
        for samples in ([observation(age=30, speed=0), observation(speed=0)], [observation(age=30, speed=None), observation(speed=None)]):
            brief = build_brief([vehicle()], samples, [context(kind="driver-behavior")], now=NOW)
            self.assertEqual(brief["driver_behavior_density"], [])
            json.dumps(brief, allow_nan=False)

    def test_warning_counts_deduplicate_and_ignore_nominal_events(self):
        warning = context()
        brief = build_brief([vehicle()], [], [warning, dict(warning), context(kind="driver-behavior", severity="normal")], now=NOW)
        self.assertEqual(sum(row["count"] for row in brief["warning_trend"]), 1)

    def test_dwell_requires_both_enter_and_exit(self):
        enter = context(kind="geofence", age=120, asset="VAN_1", metrics={"zone_id": "cell-A", "transition": "enter"})
        exit_event = context(kind="geofence", age=60, severity="normal", asset="VAN_1", metrics={"zone_id": "cell-A", "transition": "exit"})
        for events in ([enter], [exit_event]):
            self.assertEqual(build_brief([vehicle()], [], events, now=NOW)["geofence_dwell"], [])
        dwell = build_brief([vehicle()], [], [enter, exit_event], now=NOW)["geofence_dwell"]
        self.assertEqual(len(dwell), 1)
        self.assertEqual(dwell[0]["dwell_seconds"], 60)

    def test_dwell_never_pairs_different_assets_or_runs(self):
        enter = context(kind="geofence", age=120, asset="VAN_1", run="old", metrics={"zone_id": "cell-A", "transition": "enter"})
        for asset, run in (("VAN_2", "old"), ("VAN_1", "new")):
            exit_event = context(kind="geofence", age=60, asset=asset, run=run, metrics={"zone_id": "cell-A", "transition": "exit"})
            self.assertEqual(build_brief([vehicle()], [], [enter, exit_event], now=NOW)["geofence_dwell"], [])

    def test_empty_store_contract_and_stream_health(self):
        empty = build_brief([], [], [], now=NOW)
        self.assertEqual(empty["attention_ranking"], [])
        self.assertIsNone(empty["freshness"]["last_event_time"])
        unavailable = build_brief([vehicle()], [], [], now=NOW, stream_status={"telemetry_live": False})
        self.assertFalse(unavailable["freshness"]["live"])


class IntegrationTests(unittest.TestCase):
    def setUp(self):
        root = str(Path(os.environ["LOCALAPPDATA"]) / "Temp" / "opencode") if os.name == "nt" else None
        self.temp = tempfile.TemporaryDirectory(dir=root)
        self.store = Store(str(Path(self.temp.name) / "decisions.sqlite3"))

    def tearDown(self):
        self.store.close()
        self.temp.cleanup()

    def raw(self, offset=0, run="R", **extra):
        return {"vehicleId": 20101090, "timestamp": (NOW + offset) * 1000, "engineTemp": 88,
                "speed": 60, "rpm": 2300, "fuelLevel": 55, "tirePressure": {"frontLeft": 34},
                "location": {"lat": 13.001, "lon": 77.501}, "run_id": run, "fleet_ids": [20101090, 20101091], **extra}

    def test_normalization_preserves_run_and_fleet_identity(self):
        normalized = normalize_received_telemetry(self.raw())
        self.assertEqual(normalized["run_id"], "R")
        self.assertEqual(normalized["fleet_ids"], ["20101090", "20101091"])

    def test_one_zone_row_per_received_event_and_duplicate_safe(self):
        normalized = normalize_received_telemetry(self.raw())
        self.store.ingest_received_telemetry(normalized, stamp(NOW))
        self.store.ingest_received_telemetry(normalized, stamp(NOW))
        self.store.ingest_received_telemetry(normalize_received_telemetry(self.raw(run="NEW")), stamp(NOW))
        rows = self.store.brief_inputs(NOW - 1, NOW + 1)["zone_observations"]
        self.assertEqual(len(rows), 2)
        self.assertEqual({row["run_id"] for row in rows}, {"R", "NEW"})
        self.assertEqual(rows[0]["tire_pressure_psi"], {"frontLeft": 34})

    def test_missing_gps_has_a_row_but_no_invented_cell(self):
        normalized = normalize_received_telemetry(self.raw(location={}))
        self.store.ingest_received_telemetry(normalized, stamp(NOW))
        rows = self.store.brief_inputs(NOW - 1, NOW + 1)["zone_observations"]
        self.assertEqual(len(rows), 1)
        self.assertIsNone(rows[0]["cell_id"])

    def test_floor_grid_matches_condense_at_boundaries(self):
        for lat, lon in ((13.001, 77.501), (0, 0), (-0.0001, -0.0001), (-0.14, 0.02), (1.01999, -1.02001)):
            self.assertEqual(observed_cell_id(lat, lon), _zone_id(lat, lon))
        self.assertIsNone(observed_cell_id(None, 77.5))

    def test_geofence_pipeline_records_exit_and_enter_at_same_time(self):
        rules = ContextRules(["20101090"])
        all_events = []
        for age, lat in ((30, 13.001), (20, 13.031), (10, 13.061)):
            events = rules.process("geofence", {"asset_id": "VAN_001", "timestamp": stamp(NOW - age), "latitude": lat, "longitude": 77.501, "run_id": "CTX"})
            for event in events:
                all_events.append(event)
                self.store.ingest("context", event, stamp(NOW))
        audit = self.store.brief_inputs(NOW - 40, NOW)["context_events"]
        self.assertEqual(len(audit), 5)
        newest = self.store.context_state()["20101090"]["geofence"]
        self.assertEqual(newest["metrics"]["transition"], "enter")
        dwell = build_brief([vehicle()], [], audit, now=NOW)["geofence_dwell"]
        self.assertEqual(len(dwell), 1)
        self.assertEqual(dwell[0]["dwell_seconds"], 10)
        self.assertEqual(len({event["alert_id"] for event in all_events}), 5)

    def test_api_brief_endpoint_uses_contract(self):
        import api.main as api
        original = api.store
        self.store.ingest_received_telemetry(normalize_received_telemetry(self.raw()), stamp(NOW))
        api.store = self.store
        try:
            with patch("api.main.time.time", return_value=NOW):
                result = api.get_brief()
            self.assertEqual(result["attention_ranking"][0]["vehicle_id"], "20101090")
            self.assertIn("provenance", result)
        finally:
            api.store = original

    def test_numeric_simulator_payload_and_closed_loop_no_network(self):
        from simulator.main import Vehicle, numeric_fleet, telemetry_event
        from common.routing import RoadPath, cumulative_distances, distance_m
        points = [(13.0, 77.5), (13.001, 77.5), (13.001, 77.501), (13.0, 77.501), (13.0, 77.5)]
        distances = cumulative_distances(points)
        path = RoadPath(points, distances, [], "test")
        generated = {f"V{i}": {"vid": f"V{i}", "name": f"vehicle-{i}", "cargo": "unused", "setpoint": 0, "road_path": path, "stops": []} for i in range(5)}
        fleet = numeric_fleet(generated)
        self.assertEqual(list(fleet), [str(20101090 + i) for i in range(5)])
        truck = Vehicle(**next(iter(fleet.values())))
        truck.distance_along = distances[-1] - 1
        truck.speed_kmh = 36
        before = truck.location
        truck.advance(0.2)
        self.assertLess(distance_m(before, truck.location), 3)
        payload = telemetry_event(truck, list(fleet), "run-test", NOW)
        self.assertEqual(payload["vehicleId"], 20101090)
        self.assertEqual(payload["fleet_ids"], list(fleet))
        self.assertEqual(payload["run_id"], "run-test")
        self.assertFalse(set(payload) & {"cargo_type", "setpoint_celsius", "door_state", "refrigeration_state", "route", "stops", "depots"})


if __name__ == "__main__":
    unittest.main()
