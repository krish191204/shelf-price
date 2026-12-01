"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { planPrice } = require("../public/advice.js");

const dir = path.join(__dirname, "fixtures", "harbour");

function parse(name) {
  const lines = fs.readFileSync(path.join(dir, name), "utf8").trim().split(/\r?\n/);
  const head = lines[0].split(",");
  return lines.slice(1).map(function (line) {
    const cells = line.split(",");
    return Object.fromEntries(head.map(function (key, i) { return [key, cells[i] == null ? "" : cells[i]]; }));
  });
}

test("the harbour files produce the known price list at overhead 800 and a 35 percent floor", function () {
  const cat = parse("catalog.csv");
  const sales = parse("sales.csv");
  const expected = parse("expected-prices.csv");
  const variants = {};
  cat.forEach(function (c) {
    variants[c.SKU] = {
      sku: c.SKU,
      product: c.Product_Name,
      color: c.Color,
      size: c.Size,
      cost: Number(c.Unit_Cost),
      price: Number(c.Retail_Price),
      sold: 0,
      rev: 0
    };
  });
  sales.forEach(function (s) {
    const v = variants[s.SKU];
    if (!v || !/^completed$/i.test(s.Status || "Completed")) return;
    const q = Number(s.Qty_Sold);
    v.sold += q;
    v.rev += q * Number(s.Unit_Price) - Number(s.Discount || 0);
  });
  const rows = Object.values(variants).sort(function (a, b) { return b.sold - a.sold || b.rev - a.rev; });
  const net = rows.reduce(function (sum, row) { return sum + row.rev; }, 0);
  assert.equal(net, 7700);
  const overheadShare = 800 / net;
  const products = {};
  rows.forEach(function (row) {
    const p = products[row.product] || (products[row.product] = { n: 0, cost: 0, price: 0 });
    p.n += 1;
    p.cost += row.cost;
    p.price += row.price;
  });
  Object.values(products).forEach(function (p) { p.cost /= p.n; p.price /= p.n; });

  assert.equal(rows.length, expected.length);
  rows.forEach(function (row, i) {
    const want = expected[i];
    const parent = products[row.product];
    const margin = ((parent.price * (1 - overheadShare) - parent.cost) / parent.price * 100).toFixed(1);
    const plan = planPrice({
      sold: row.sold,
      price: row.price,
      cost: row.cost,
      overheadShare: overheadShare,
      minMargin: 0.35,
      elasticity: -2,
      distinctPrices: 1
    });
    const words = plan.unsold || plan.reason === "keep" ? "Keep this price" : "Charge this";
    assert.equal(want.sku, row.sku);
    assert.equal(want.units_sold, String(row.sold));
    assert.equal(want.revenue, String(row.rev));
    assert.equal(want.margin_percent, margin);
    assert.equal(want.price_to_charge, String(plan.price));
    assert.equal(want.words, words);
    assert.equal(want.expected_units, plan.unsold ? "" : String(Math.round(plan.units)));
    assert.equal(want.profit_change, plan.unsold ? "" : String(Math.round(plan.gain)));
  });
});
