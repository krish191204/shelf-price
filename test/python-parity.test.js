"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const { planPrice } = require("../public/advice.js");
const { evaluate, studentP } = require("../public/stats.js");
const { orderQty } = require("../public/report.js");

const root = path.join(__dirname, "..");
const engine = path.join(root, "python", "engine.py");

function py(payload) {
  const run = spawnSync("python3", [engine], { input: JSON.stringify(payload), encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout);
}

function near(actual, expected, eps, label) {
  if (expected == null && (actual == null)) return;
  assert.equal(typeof actual, "number", label);
  assert.ok(Math.abs(actual - expected) <= eps, label + ": " + actual + " vs " + expected);
}

function samePlan(input) {
  const js = planPrice(input);
  const pyPlan = py(Object.assign({ op: "plan" }, input));
  assert.equal(pyPlan.reason, js.reason);
  assert.equal(pyPlan.price, js.price);
  assert.equal(pyPlan.keep, js.keep);
  assert.equal(pyPlan.floorMiss, js.floorMiss);
  assert.equal(pyPlan.unsold, js.unsold);
  assert.equal(pyPlan.fitted, js.fitted);
  near(pyPlan.elasticity, js.elasticity, 1e-12, "elasticity");
  assert.equal(pyPlan.curve.length, js.curve.length);
  pyPlan.curve.forEach(function (row, i) {
    near(row.price, js.curve[i].price, 1e-9, "curve price");
    near(row.units, js.curve[i].units, 1e-8, "curve units");
    near(row.profit, js.curve[i].profit, 1e-6, "curve profit");
    assert.equal(row.clears, js.curve[i].clears);
  });
  if (js.units == null) assert.equal(pyPlan.units, null);
  else near(pyPlan.units, js.units, 1e-8, "units");
  if (js.gain == null) assert.equal(pyPlan.gain, null);
  else near(pyPlan.gain, js.gain, 1e-6, "gain");
  if (js.zeroAt == null) assert.equal(pyPlan.zeroAt, null);
  else near(pyPlan.zeroAt, js.zeroAt, 1e-8, "zeroAt");
  assert.equal(py({ op: "order", plan: pyPlan }).qty, orderQty(js));
}

function sameCheck(input) {
  const js = evaluate(input);
  const out = py(Object.assign({ op: "check" }, input));
  assert.equal(out.accepted, js.accepted);
  assert.equal(out.reason, js.reason);
  assert.equal(out.price, js.price);
  assert.equal(out.sentence, js.sentence);
  assert.equal(out.n, js.n);
  assert.equal(out.distinctPrices, js.distinctPrices);
  assert.equal(out.returnsDropped, js.returnsDropped);
  assert.equal(out.iqrDropped, js.iqrDropped);
  assert.equal(out.iqrReverted, js.iqrReverted);
  ["b", "se", "p", "r2", "revenueShare"].forEach(function (key) {
    if (js[key] == null) assert.equal(out[key], null, key);
    else near(out[key], js[key], 1e-8, key);
  });
}

function series(b, prices, scale) {
  return prices.map(function (price) {
    return { price: price, qty: Math.exp(Math.log(scale) + b * Math.log(price)) };
  });
}

const eight = [10, 12, 15, 18, 20, 22, 25, 30];

test("python plan prices match advice.js, including the order quantity", function () {
  samePlan({ sold: 13, price: 560, cost: 190, overheadShare: 20000 / 25352, minMargin: 0.35 });
  samePlan({ sold: 23, price: 560, cost: 190, overheadShare: 4000 / 64650, minMargin: 0.35 });
  samePlan({ sold: 10, price: 200, cost: 100, overheadShare: 0, minMargin: 0.1 });
  samePlan({ sold: 0, price: 160, cost: 42, overheadShare: 0.06, minMargin: 0.35 });
  samePlan({ sold: 23, price: 560, cost: 190, overheadShare: 4000 / 64650, minMargin: 0.35, elasticity: -3, fitted: true, distinctPrices: 4 });
  samePlan({ sold: 20, price: 120, cost: 40, overheadShare: 800 / 7700, minMargin: 0.35, elasticity: -2 });
});

test("python sales checks match stats.js on the published cases", function () {
  [[0, 10, 1], [1, 1, 0.5], [2.228, 10, 0.05], [2.447, 6, 0.05]].forEach(function (row) {
    const out = py({ op: "check", rows: [], cost: 1, listPrice: 1, overheadShare: 0, minMargin: 0 });
    assert.equal(out.reason, "thin");
    near(studentP(row[0], row[1]), row[2], row[0] === 0 ? 1e-12 : 0.0008, "student reference stays in javascript");
  });
  sameCheck({
    rows: series(-2, eight, 10000),
    cost: 5,
    listPrice: 20,
    overheadShare: 0,
    minMargin: 0.35,
    productRevenue: 100,
    totalRevenue: 400
  });
  sameCheck({
    rows: series(-2, eight, 10000),
    cost: 5,
    listPrice: 20,
    overheadShare: 0.2,
    minMargin: 0.35
  });
  sameCheck({
    rows: series(-2, eight, 10000).concat([{ price: 200, qty: 1 }]),
    cost: 5,
    listPrice: 20,
    overheadShare: 0,
    minMargin: 0.35
  });
  sameCheck({
    rows: [
      { price: 10, qty: 4 }, { price: 10, qty: 5 }, { price: 10, qty: 4 }, { price: 10, qty: 6 },
      { price: 10, qty: 5 }, { price: 10, qty: 4 }, { price: 12, qty: 3 }, { price: 1000, qty: 1 }
    ],
    cost: 5,
    listPrice: 20,
    overheadShare: 0,
    minMargin: 0.2
  });
  const flat = [];
  for (let i = 0; i < 10; i++) flat.push({ price: 20, qty: 2 });
  sameCheck({ rows: flat, cost: 5, listPrice: 20, overheadShare: 0, minMargin: 0.35 });
  sameCheck({
    rows: series(-2, eight, 10000).concat([{ price: 20, qty: -2 }, { price: 18, qty: 0 }]),
    cost: 5,
    listPrice: 20,
    overheadShare: 0,
    minMargin: 0.35
  });
  sameCheck({
    rows: series(-9.845, [90, 95, 100, 105, 110, 115, 120, 125], 1e12),
    cost: 92,
    listPrice: 100,
    overheadShare: 0,
    minMargin: 0.1
  });
  sameCheck({
    rows: series(-1.1, [10, 12, 14, 16, 18, 20, 22, 24], 1000),
    cost: 10,
    listPrice: 10,
    overheadShare: 0,
    minMargin: 0
  });
});

test("python harbour prices match the current advice.js prices", function () {
  function parse(name) {
    const lines = fs.readFileSync(path.join(root, "test/fixtures/harbour", name), "utf8").trim().split(/\r?\n/);
    const head = lines[0].split(",");
    return lines.slice(1).map(function (line) {
      const cells = line.split(",");
      return Object.fromEntries(head.map(function (key, i) { return [key, cells[i] == null ? "" : cells[i]]; }));
    });
  }
  const variants = {};
  parse("catalog.csv").forEach(function (row) {
    variants[row.SKU] = { sku: row.SKU, sold: 0, rev: 0, price: Number(row.Retail_Price), cost: Number(row.Unit_Cost) };
  });
  parse("sales.csv").forEach(function (row) {
    const item = variants[row.SKU];
    if (!item || !/^completed$/i.test(row.Status || "Completed")) return;
    const qty = Number(row.Qty_Sold);
    item.sold += qty;
    item.rev += qty * Number(row.Unit_Price) - Number(row.Discount || 0);
  });
  const rows = Object.values(variants).sort(function (a, b) { return b.sold - a.sold || b.rev - a.rev; });
  const share = 800 / rows.reduce(function (sum, row) { return sum + row.rev; }, 0);
  const expected = parse("expected-prices.csv");
  rows.forEach(function (row, i) {
    const input = { sold: row.sold, price: row.price, cost: row.cost, overheadShare: share, minMargin: 0.35, elasticity: -2 };
    samePlan(input);
    const js = planPrice(input);
    assert.equal(String(js.price), expected[i].price_to_charge);
    assert.equal(String(py(Object.assign({ op: "plan" }, input)).price), expected[i].price_to_charge);
  });
});

test("python cleaning is the same cleaner the server already runs", function () {
  ["test/fixtures/messy/catalog.csv", "test/fixtures/messy/sales.csv"].forEach(function (name) {
    const text = fs.readFileSync(path.join(root, name), "utf8");
    const direct = spawnSync("python3", [path.join(root, "python/clean.py")], { input: JSON.stringify({ text: text }), encoding: "utf8" });
    assert.equal(direct.status, 0, direct.stderr);
    assert.deepEqual(py({ op: "clean", text: text }), JSON.parse(direct.stdout));
  });
});
