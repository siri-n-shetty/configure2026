const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const test = require("node:test");
const source = fs.readFileSync(path.join(__dirname, "../lib/context.ts"), "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const exported = {};
new Function("exports", compiled)(exported);

test("context labels never assume five vehicles", () => {
  assert.equal(exported.simulatorSlot("TRUCK_020"), null);
  assert.equal(exported.simulatorSlot("TRUCK_020", 20), 20);
  const item = { correlation_method: "synthetic_stream_index", correlation_slot: 20, correlation_slot_count: 51 };
  assert.match(exported.contextMappingLine("TRUCK_020", "Truck-20", item), /demo slot 20\/51/);
  assert.doesNotMatch(exported.contextMappingLine("TRUCK_020", "Truck-20"), /slot/);
});

test("matching and unassociated identities have distinct explanations", () => {
  assert.match(exported.contextMappingLine("fleet-a", "Truck-A", { correlation_method: "matching_vehicle_id" }), /matching reported vehicle ID/);
  assert.match(exported.contextMappingLine("TRUCK_020", "Truck-20", { correlation_method: "unassociated_source_asset" }), /no fleet association/);
});

test("driver area summary aggregates all fresh observations instead of one vehicle", () => {
  const now = Date.parse("2026-11-29T16:00:00Z");
  const contexts = {
    "20101090": {
      "driver-behavior": {
        timestamp: "2026-11-29T15:59:55Z",
        context_kind: "driver-behavior",
        source_asset_id: "TRUCK_031",
        severity: "warning",
        message: "",
        metrics: {
          speed_kmh: 90,
          phone_detected: true,
          eyes_closed: false,
          seatbelt_fastened: true,
          longitudinal_acceleration_mps2: -4,
          lateral_acceleration_mps2: 0,
        },
      },
    },
    "20101091": {
      "driver-behavior": {
        timestamp: "2026-11-29T15:59:52Z",
        context_kind: "driver-behavior",
        source_asset_id: "TRUCK_033",
        severity: "normal",
        message: "",
        metrics: {
          speed_kmh: 70,
          phone_detected: false,
          eyes_closed: true,
          seatbelt_fastened: false,
          longitudinal_acceleration_mps2: 0,
          lateral_acceleration_mps2: 2,
        },
      },
    },
    "20101092": {
      "driver-behavior": {
        timestamp: "2026-11-29T15:00:00Z",
        context_kind: "driver-behavior",
        source_asset_id: "VAN_011",
        severity: "warning",
        message: "",
        metrics: { speed_kmh: 140 },
      },
    },
  };
  const area = exported.summarizeDriverBehavior(contexts, now);
  assert.equal(area.observations, 2);
  assert.equal(area.vehicles, 2);
  assert.equal(area.phone_received, 2);
  assert.equal(area.phone_in_hand, 1);
  assert.equal(area.eyes_closed, 1);
  assert.equal(area.seatbelt_fastened, 1);
  assert.equal(area.warnings, 1);
  assert.equal(area.median_speed_kmh, 80);
  assert.deepEqual(area.source_asset_ids, ["TRUCK_031", "TRUCK_033"]);
  assert.deepEqual(area.warning_reasons, [
    { label: "hard braking -4 m/s²", count: 1 },
    { label: "phone use detected", count: 1 },
    { label: "speed 90 km/h > 80 km/h", count: 1 },
  ]);
});

test("driver area summary is empty when no fresh context exists", () => {
  const area = exported.summarizeDriverBehavior({}, Date.now());
  assert.equal(area.observations, 0);
  assert.equal(area.median_speed_kmh, null);
  assert.deepEqual(area.source_asset_ids, []);
});
