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
