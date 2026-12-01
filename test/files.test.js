"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const { evaluate } = require("../public/stats.js");
const { planPrice } = require("../public/advice.js");

const root = path.join(__dirname, "..");

function clean(text) {
  const run = spawnSync("python3", [path.join(root, "python", "clean.py")], {
    input: JSON.stringify({ text }),
    encoding: "utf8"
  });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout);
}

function read(name) {
  return fs.readFileSync(path.join(root, name), "utf8");
}

test("a messy catalog keeps the later cost and drops the bad price", function () {
  const out = clean(read("test/fixtures/messy/catalog.csv"));
  assert.equal(out.kind, "cat");
  assert.equal(out.audit.columns.Cost, "Unit_Cost");
  assert.equal(out.audit.columns.RRP, "Retail_Price");
  assert.equal(out.audit.columns.Colour, "Color");
  assert.deepEqual(out.audit.dropped.byCode, { total: 1, blank: 1, duplicate: 1, "bad-number": 1 });
  assert.equal(out.rows.length, 2);
  assert.equal(out.rows[0].SKU, "A1");
  assert.equal(out.rows[0].Unit_Cost, "45");
  assert.equal(out.rows[0].Retail_Price, "120");
  assert.equal(out.rows[0].Color, "Black");
  assert.equal(out.rows[1].SKU, "B1");
  assert.equal(out.rows[1].Unit_Cost, "90");
  assert.equal(out.rows[1].Retail_Price, "260");
  assert.equal(out.rows[1].Size, "L");
});

test("repeated sales of the same sku stay and a price that is not a number is dropped", function () {
  const out = clean(read("test/fixtures/messy/sales.csv"));
  assert.equal(out.kind, "sales");
  assert.deepEqual(out.rows.map(row => row.Order_ID), ["P1", "P2"]);
  assert.deepEqual(out.rows.map(row => row.Unit_Price), ["120", "120"]);
  assert.deepEqual(out.rows.map(row => row.Qty_Sold), ["2", "3"]);
  assert.deepEqual(out.audit.dropped.byCode, { "bad-number": 1, blank: 1, total: 1 });
});

test("eight real prices use the fitted slope instead of the 2 percent rule", function () {
  const sales = clean(read("test/fixtures/slope/sales.csv"));
  const cat = clean(read("test/fixtures/slope/catalog.csv"));
  assert.equal(sales.rows.length, 8);
  assert.equal(sales.audit.dropped.total, 0);
  const rows = sales.rows.map(row => ({ price: Number(row.Unit_Price), qty: Number(row.Qty_Sold) }));
  const sold = rows.reduce((sum, row) => sum + row.qty, 0);
  const fit = evaluate({
    rows,
    cost: Number(cat.rows[0].Unit_Cost),
    listPrice: Number(cat.rows[0].Retail_Price),
    overheadShare: 0,
    minMargin: 0.35,
    productRevenue: rows.reduce((sum, row) => sum + row.price * row.qty, 0),
    totalRevenue: rows.reduce((sum, row) => sum + row.price * row.qty, 0)
  });
  assert.equal(fit.accepted, true);
  assert.ok(Math.abs(fit.b + 1.5) < 0.01);
  const fitted = planPrice({
    sold,
    price: 20,
    cost: 5,
    overheadShare: 0,
    minMargin: 0.35,
    elasticity: fit.b,
    fitted: true,
    distinctPrices: fit.distinctPrices
  });
  const plain = planPrice({
    sold,
    price: 20,
    cost: 5,
    overheadShare: 0,
    minMargin: 0.35,
    elasticity: -2,
    distinctPrices: 1
  });
  assert.equal(fitted.price, 19);
  assert.equal(plain.price, 17);
  assert.equal(fitted.reason, "charge");
});
