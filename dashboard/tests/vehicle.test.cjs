const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const test = require("node:test");

const source = fs.readFileSync(path.join(__dirname, "../lib/vehicle.ts"), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const exported = {};
new Function("exports", compiled)(exported);

test("received IDs become stable compact display numbers", () => {
  const numbers = exported.buildVehicleNumbers([
    "20101094",
    "20101090",
    "20101092",
    "20101090",
  ]);
  assert.deepEqual(numbers, {
    "20101090": 1,
    "20101092": 2,
    "20101094": 3,
  });
  assert.equal(exported.vehicleNumberLabel("20101090", numbers), "#1");
  assert.match(exported.vehicleNameLabel("20101094", numbers), /Vehicle 3/);
});

test("unmapped IDs remain readable instead of being invented", () => {
  assert.equal(exported.vehicleNumberLabel("unlisted"), "unlisted");
  assert.equal(exported.vehicleNameLabel(null), "Unknown vehicle");
});

test("observed grid cells render as readable latitude and longitude cells", () => {
  assert.deepEqual(exported.formatObservedCell("observed--1517-+7542"), {
    label: "Lat −1,517 · Lon +7,542",
    detail: "0.02° observed grid from received GPS · raw observed--1517-+7542",
  });
  assert.equal(exported.formatObservedCell(null).label, "—");
});
