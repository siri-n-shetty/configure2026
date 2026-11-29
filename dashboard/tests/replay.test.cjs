const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const file = path.join(__dirname, "..", "public", "replay", "received-session.json");
const raw = fs.readFileSync(file, "utf8");
const session = JSON.parse(raw);
const root = path.join(__dirname, "..", "..");
const manifestFile = path.join(root, "evaluation", "replay", "manifest.json");
const jsonlFile = path.join(root, "evaluation", "replay", "session.jsonl");
const manifestRaw = fs.readFileSync(manifestFile, "utf8");
const manifest = JSON.parse(manifestRaw);
const jsonlRaw = fs.readFileSync(jsonlFile, "utf8");

const forbidden = [
  "cargo_type",
  "setpoint_celsius",
  "simulated",
  "predicted_breach_minutes",
  "synthetic_stream_index",
  "synthetic_pharmaceuticals",
  "cargo_temperature",
  "route_geometry",
];

test("recorded replay contains only received-frames with a frozen clock", () => {
  assert.ok(session.frames.length > 0);
  assert.ok(session.vehicle_ids.length > 0);
  for (const frame of session.frames) {
    assert.ok(Number.isFinite(Date.parse(frame.t)));
    assert.ok(frame.vehicles.length > 0);
    assert.ok(Array.isArray(frame.audit));
    assert.ok(frame.history && typeof frame.history === "object");
    assert.ok(frame.contexts && typeof frame.contexts === "object");
    assert.equal(frame.brief.freshness.live, false);
    assert.equal(frame.brief.provenance.derived_values_labeled, true);
    for (const vehicle of frame.vehicles) {
      assert.equal(vehicle.source, "received_telematics");
    }
  }
});

test("replay recording never carries invented cargo or synthetic metadata", () => {
  for (const field of forbidden) {
    assert.equal(raw.includes(field), false, `unexpected field in session: ${field}`);
    assert.equal(jsonlRaw.includes(field), false, `unexpected field in jsonl: ${field}`);
  }
});

test("evaluation manifest matches the static received-data replay", () => {
  assert.match(manifest.note, /received-data replay, not a live Kafka connection/);
  assert.equal(manifest.source, "Condense received telematics and context");
  assert.equal(manifest.session, "public/replay/received-session.json");
  assert.equal(manifest.vehicles, session.vehicle_ids.length);
  assert.equal(manifest.cargo_fields_received, 0);
  assert.equal(manifest.invented_fields_displayed, 0);
  assert.deepEqual(manifest.context_kinds, [
    "driver-behavior",
    "geofence",
    "logistics",
    "vehicle-health",
  ]);
  const jsonlLines = jsonlRaw.trim().split("\n").filter(Boolean);
  assert.equal(jsonlLines.length, manifest.received_events + manifest.context_events);
  for (const field of forbidden) {
    assert.equal(manifestRaw.includes(field), false, `unexpected field in manifest: ${field}`);
  }
  for (const line of jsonlLines) {
    const row = JSON.parse(line);
    assert.ok(["received", "context"].includes(row.kind));
  }
});
