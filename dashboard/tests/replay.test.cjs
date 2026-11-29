const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const file = path.join(__dirname, "..", "public", "replay", "received-session.json");
const raw = fs.readFileSync(file, "utf8");
const session = JSON.parse(raw);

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
    for (const vehicle of frame.vehicles) {
      assert.equal(vehicle.source, "received_telematics");
    }
  }
});

test("replay recording never carries invented cargo or synthetic metadata", () => {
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
  for (const field of forbidden) {
    assert.equal(raw.includes(field), false, `unexpected field: ${field}`);
  }
});
