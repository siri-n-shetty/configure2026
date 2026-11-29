const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const test = require("node:test");
function load(name) {
  const file = path.join(__dirname, "../lib", name + ".ts");
  const code = ts.transpileModule(fs.readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2017 } }).outputText;
  const exported = {};
  new Function("exports", "require", code)(exported, (dependency) => load(dependency.replace("./", "")));
  return exported;
}
const { buildActiveAlerts, reconcileIncidentView } = load("alerts");
const { incidentReports } = load("reports");
const { mergeLatest } = load("status");
const now = Date.now();
const stamp = (age = 0) => new Date(now - age).toISOString();
const vehicle = (id, severity = "active_breach", age = 0) => ({ vehicle_id: id, vehicle_name: id, cargo_type: "pharmaceuticals", severity, last_updated: stamp(age), temperature_celsius: -10, setpoint_celsius: -20, cause: "suspected_cooling_issue" });
const incident = (id, startAge, status = "open") => ({ incident_id: id, vehicle_id: "V001", vehicle_name: "Truck", cargo_type: "pharmaceuticals", start_time: stamp(startAge), last_event_time: stamp(), status, end_time: null, breach_start: stamp(startAge), excursion_type: "hot", min_temperature: -17, max_temperature: -10, cause: "suspected_cooling_issue", events: [] });

test("five fresh breaching vehicles always have five current attention cards", () => {
  const fleet = Array.from({ length: 5 }, (_, index) => vehicle(`V00${index + 1}`));
  const oldEvents = fleet.map((v) => ({ ...v, alert_id: v.vehicle_id, timestamp: stamp(300_000), current_temp: -15 }));
  const cards = buildActiveAlerts(fleet, [], oldEvents, now);
  assert.equal(cards.length, 5);
  assert.equal(cards[0].current_temp, -10);
  assert.equal(cards[0].updated_at, fleet[0].last_updated);
});
test("steady incidents stay visible without any recent transition in the event buffer", () => {
  assert.equal(buildActiveAlerts([vehicle("V001")], [incident("INC-1", 300_000)], [], now).length, 1);
  assert.equal(buildActiveAlerts([vehicle("V001", "recovering")], [incident("INC-1", 300_000)], [], now).length, 1);
  assert.equal(buildActiveAlerts([vehicle("V001", "normal")], [], [], now).length, 0);
  assert.equal(buildActiveAlerts([vehicle("V001", "active_breach", 60_000)], [], [], now).length, 0);
});
test("older sessions are interrupted, not falsely resolved", () => {
  const records = reconcileIncidentView([vehicle("V001")], [incident("old", 600_000), incident("new", 300_000)]);
  assert.equal(records.find((r) => r.incident_id === "old").status, "interrupted");
  assert.equal(records.find((r) => r.incident_id === "old").end_time, null);
  assert.equal(records.find((r) => r.incident_id === "new").status, "open");
});
test("ongoing incidents get labelled drafts, never fabricated final evidence", () => {
  const records = incidentReports([incident("open", 300_000), incident("closed", 600_000, "resolved")], []);
  assert.equal(records.length, 1);
  assert.equal(records[0].document_status, "draft");
  assert.equal(records[0].breach_end, null);
});
test("late updates and draft ties cannot overwrite newer or final records", () => {
  const existing = [{ id: "x", timestamp: stamp(), phase: "final" }];
  const merged = mergeLatest(existing, [{ id: "x", timestamp: stamp(10_000), phase: "draft" }], (r) => r.id, (r) => r.timestamp);
  assert.equal(merged[0].phase, "final");
  const tied = mergeLatest(existing, [{ id: "x", timestamp: stamp(), phase: "draft" }], (r) => r.id, (r) => r.timestamp, (r) => r.phase === "final" ? 1 : 0);
  assert.equal(tied[0].phase, "final");
});
