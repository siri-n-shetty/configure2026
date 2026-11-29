const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const test = require("node:test");
function load(name) {
  const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, "../lib", name + ".ts"), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2017 },
  }).outputText;
  const exported = {};
  new Function("exports", "require", code)(exported, (dependency) => load(dependency.replace("./", "")));
  return exported;
}
const { displayReceivedVehicle, receivedWarnings } = load("received");
const { mergeLatest } = load("status");
const now = Date.now();
const stamp = (age = 0) => new Date(now - age).toISOString();
const vehicle = (id) => ({ vehicle_id: id, vehicle_name: id, source: "received_telematics", engine_temp_c: 80, temperature_celsius: 80, last_updated: stamp(), severity: "normal", cause: "" });
const context = (severity = "warning", age = 0) => ({ context_kind: "vehicle-health", source_asset_id: "TRUCK_001", timestamp: stamp(age), severity, message: "Coolant low", metrics: { coolant_level_pct: 31 } });

test("all fresh vehicles with current warnings have one attention card each", () => {
  const contexts = {};
  const fleet = Array.from({ length: 10 }, (_, index) => {
    const raw = vehicle(`fleet-${index}`);
    contexts[raw.vehicle_id] = { "vehicle-health": context() };
    return displayReceivedVehicle(raw, contexts[raw.vehicle_id], now, true);
  });
  assert.equal(receivedWarnings(fleet, contexts, now).length, 10);
});
test("stale context and lost telemetry do not claim current health warnings", () => {
  const raw = vehicle("fleet-a");
  const stale = { "vehicle-health": context("warning", 60_000) };
  assert.equal(displayReceivedVehicle(raw, stale, now, true).severity, "normal");
  assert.equal(displayReceivedVehicle(raw, stale, now, false).severity, "unknown");
  assert.equal(receivedWarnings([raw], stale, now).length, 0);
});
test("multiple context warnings produce separate cards per context kind", () => {
  const raw = vehicle("fleet-a");
  const contexts = { "vehicle-health": context(), "driver-behavior": { ...context(), context_kind: "driver-behavior", metrics: { seatbelt_fastened: false } } };
  const v = displayReceivedVehicle(raw, contexts, now, true);
  const cards = receivedWarnings([v], { "fleet-a": contexts }, now);
  assert.equal(cards.length, 2); // One card per context kind
  assert.ok(cards.some(c => c.message.includes("coolant level")));
  assert.ok(cards.some(c => c.message.includes("seatbelt")));
  assert.equal(cards[0].current_temp, undefined);
});
test("out-of-order telemetry cannot replace the newest received sample", () => {
  const latest = { ...vehicle("fleet-a"), engine_temp_c: 80 };
  const old = { ...latest, last_updated: stamp(20_000), engine_temp_c: 60 };
  assert.equal(mergeLatest([latest], [old], (v) => v.vehicle_id, (v) => v.last_updated)[0].engine_temp_c, 80);
});
