const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const test = require("node:test");
const source = fs.readFileSync(path.join(__dirname, "../lib/labels.ts"), "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const moduleExports = {};
new Function("exports", compiled)(moduleExports);

test("cargo names omit only the synthetic display prefix", () => {
  assert.equal(moduleExports.cargoLabel("synthetic_pharmaceuticals"), "pharmaceuticals");
  assert.equal(moduleExports.cargoLabel("Synthetic Pharmaceuticals"), "Pharmaceuticals");
  assert.equal(moduleExports.cargoLabel("fresh_produce"), "fresh produce");
  assert.equal(moduleExports.cargoLabel(null), "—");
});
