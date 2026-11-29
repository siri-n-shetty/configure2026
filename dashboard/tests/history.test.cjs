const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const test = require("node:test");

const source = fs.readFileSync(path.join(__dirname, "../lib/history.ts"), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const exported = {};
new Function("exports", compiled)(exported);

test("history text is sentence case without rewriting received IDs", () => {
  assert.equal(exported.sentenceCase("RECEIVED TELEMETRY"), "Received telemetry");
  assert.equal(
    exported.sentenceCase("speed 97.15 km/h > 80 km/h · source TRUCK_031"),
    "Speed 97.15 km/h > 80 km/h · source TRUCK_031",
  );
  assert.match(exported.sentenceCase("DTC P0217, engine 119C"), /^DTC P0217/);
});

test("inline source is removed because History has its own source row", () => {
  assert.equal(
    exported.cleanHistoryMessage(
      "speed 97.15 km/h > 80 km/h · source TRUCK_031",
      "TRUCK_031",
    ),
    "speed 97.15 km/h > 80 km/h",
  );
  assert.equal(
    exported.cleanHistoryMessage(
      "Vehicle health needs inspection: DTC P0217. Source asset TRUCK_003; slot association is a demo join.",
      "TRUCK_003",
    ),
    "Vehicle health needs inspection: DTC P0217. slot association is a demo join.",
  );
});
