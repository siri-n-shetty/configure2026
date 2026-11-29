// Run with `npm test`. Compile this small pure helper in memory; no build output.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const test = require("node:test");
const source = fs.readFileSync(path.join(__dirname, "../lib/status.ts"), "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const moduleExports = {};
new Function("exports", compiled)(moduleExports);
const { isFresh, isLiveAlert, canShowAllNormal } = moduleExports;
const now = Date.now();
const vehicle = (severity, age = 0) => ({ severity, last_updated: new Date(now - age).toISOString() });

test("all normal requires every vehicle normal, including no cold excursions", () => {
  assert.equal(canShowAllNormal([vehicle("normal")], true, now), true);
  for (const severity of ["cold_breach", "active_breach", "recovering", "warning", "predicted_breach", "unknown"]) {
    assert.equal(canShowAllNormal([vehicle("normal"), vehicle(severity)], true, now), false);
  }
});
test("stale, missing, future, disconnected and empty fleets never report all normal", () => {
  assert.equal(canShowAllNormal([vehicle("normal", 46_000)], true, now), false);
  assert.equal(canShowAllNormal([vehicle("normal")], false, now), false);
  assert.equal(canShowAllNormal([], true, now), false);
  for (const value of [null, "invalid", new Date(now + 60_000).toISOString()]) assert.equal(isFresh(value, now), false);
});
test("unresolved issues do not expire when their original alert gets old", () => {
  const alert = (severity, age = 0) => ({ severity, timestamp: new Date(now - age).toISOString() });
  assert.equal(isLiveAlert(alert("active_breach"), vehicle("active_breach"), now), true);
  assert.equal(isLiveAlert(alert("active_breach"), undefined, now), false);
  assert.equal(isLiveAlert(alert("active_breach", 180_000), vehicle("active_breach"), now), true);
  assert.equal(isLiveAlert(alert("active_breach"), vehicle("active_breach", 46_000), now), false);
  assert.equal(isLiveAlert(alert("recovering"), vehicle("recovering"), now), true);
  assert.equal(isLiveAlert(alert("active_breach"), vehicle("normal"), now), false);
  for (const severity of ["normal", "unknown"]) {
    assert.equal(isLiveAlert(alert(severity), vehicle(severity), now), false);
  }
});
