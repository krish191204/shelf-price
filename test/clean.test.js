"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const script = path.join(root, "python", "clean.py");

function clean(text) {
  const run = spawnSync("python3", [script], { input: JSON.stringify({ text }), encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout);
}

test("a normal catalog and sales file pass through unchanged", function () {
  const cat = clean(fs.readFileSync(path.join(root, "test/fixtures/catalog.csv"), "utf8"));
  const sales = clean(fs.readFileSync(path.join(root, "test/fixtures/sales.csv"), "utf8"));
  assert.equal(cat.kind, "cat");
  assert.deepEqual(cat.rows.map(r => r.SKU), ["A1", "B1"]);
  assert.equal(cat.rows[0].Unit_Cost, "5");
  assert.equal(cat.rows[0].Retail_Price, "20");
  assert.equal(cat.audit.dropped.total, 0);
  assert.equal(sales.kind, "sales");
  assert.equal(sales.rows.length, 19);
  assert.equal(sales.rows.some(r => r.Qty_Sold === "-1"), true);
  assert.equal(sales.audit.dropped.total, 0);
});

test("a file with no sku column is not a catalog or a sales log", function () {
  const text = ["Spring sheet", "", "Name,Cost,RRP,Colour,Size", "Plain Tee,5,20,Black,M"].join("\n");
  const out = clean(text);
  assert.equal(out.kind, null);
  assert.deepEqual(out.rows, []);
});

test("sku cost and rrp below a title row become one catalog row", function () {
  const text = [
    "Spring sheet",
    "SKU,Name,Cost,RRP,Colour,Size",
    "A1,Plain Tee,$5.00,\"1,200.50\",Black,M",
    "TOTAL,All,0,0,,",
    ",,Black,M,,",
    "B1,Other,5,nope,Navy,M",
    "A1,Plain Tee,5,20,Black,M",
    "A1,Plain Tee,9,20,Black,M",
  ].join("\n");
  const out = clean(text);
  assert.equal(out.kind, "cat");
  assert.equal(out.rows.length, 1);
  assert.equal(out.rows[0].SKU, "A1");
  assert.equal(out.rows[0].Product_Name, "Plain Tee");
  assert.equal(out.rows[0].Unit_Cost, "9");
  assert.equal(out.rows[0].Retail_Price, "20");
  assert.equal(out.rows[0].Color, "Black");
  assert.deepEqual(out.audit.dropped.byCode, { total: 1, blank: 1, "bad-number": 1, duplicate: 2 });
  assert.equal(out.audit.columns.Cost, "Unit_Cost");
  assert.equal(out.audit.columns.RRP, "Retail_Price");
});

test("sales keep repeated skus and drop a price that is not a number", function () {
  const text = [
    "Order,Date,SKU,Qty,Price,Discount,Status",
    "R1,2024-02-01,B1,-1,20,0,Completed",
    "P0,2024-03-01,A1,2,N/A,0,Completed",
    "P1,2024-03-01,A1,2,20,0,Completed",
    "P2,2024-03-01,A1,2,20,0,Completed",
    ",2024-03-01,,,,,",
    "Total,,,,,,",
  ].join("\n");
  const out = clean(text);
  assert.equal(out.kind, "sales");
  assert.deepEqual(out.rows.map(r => r.Order_ID), ["R1", "P1", "P2"]);
  assert.equal(out.rows[0].Qty_Sold, "-1");
  assert.equal(out.rows[1].Unit_Price, "20");
  assert.equal(out.rows[2].Unit_Price, "20");
  assert.deepEqual(out.audit.dropped.byCode, { "bad-number": 1, blank: 1, total: 1 });
});
