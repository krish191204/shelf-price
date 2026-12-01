"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { evaluate, studentP, roundPrice, optimalPrice } = require("../public/stats.js");

function series(b, prices, scale) {
  return prices.map(function (price) {
    return { price: price, qty: Math.exp(Math.log(scale) + b * Math.log(price)) };
  });
}

const eight = [10, 12, 15, 18, 20, 22, 25, 30];

test("student t two-tailed p-values match published points", function () {
  assert.ok(Math.abs(studentP(0, 10) - 1) < 1e-12);
  assert.ok(Math.abs(studentP(1, 1) - 0.5) < 1e-6);
  assert.ok(Math.abs(studentP(2.228, 10) - 0.05) < 0.0005);
  assert.ok(Math.abs(studentP(2.447, 6) - 0.05) < 0.0008);
  assert.ok(studentP(8, 20) < 0.001);
});

test("zero overhead recovers the textbook price on a known slope of -2", function () {
  const out = evaluate({
    rows: series(-2, eight, 10000),
    cost: 5,
    listPrice: 20,
    overheadShare: 0,
    minMargin: 0.35,
    productRevenue: 100,
    totalRevenue: 400
  });
  assert.equal(out.accepted, true);
  assert.equal(out.reason, "ok");
  assert.ok(Math.abs(out.b + 2) < 1e-8);
  assert.ok(out.r2 > 0.999999);
  assert.ok(out.p <= 0.05);
  assert.equal(optimalPrice(-2, 5, 0), 10);
  assert.equal(out.price, 10);
  assert.equal(out.n, 8);
  assert.equal(out.distinctPrices, 8);
  assert.equal(out.revenueShare, 0.25);
  assert.equal(out.sentence, "Based on how many you sold when the price changed, across 8 sales at 8 prices. Your minimum margin still applies.");
});

test("overhead share raises the profit-max price above the textbook price", function () {
  const out = evaluate({
    rows: series(-2, eight, 10000),
    cost: 5,
    listPrice: 20,
    overheadShare: 0.2,
    minMargin: 0.35
  });
  assert.ok(Math.abs(optimalPrice(-2, 5, 0.2) - 12.5) < 1e-9);
  assert.equal(out.accepted, true);
  assert.equal(out.price, 13);
});

test("an extreme price is left out when three or more prices remain", function () {
  const rows = series(-2, eight, 10000).concat([{ price: 200, qty: 1 }]);
  const out = evaluate({
    rows: rows,
    cost: 5,
    listPrice: 20,
    overheadShare: 0,
    minMargin: 0.35
  });
  assert.equal(out.iqrReverted, false);
  assert.equal(out.iqrDropped, 1);
  assert.equal(out.n, 8);
  assert.equal(out.accepted, true);
  assert.equal(out.price, 10);
});

test("IQR trim is discarded when it would leave fewer than three prices", function () {
  const out = evaluate({
    rows: [
      { price: 10, qty: 4 },
      { price: 10, qty: 5 },
      { price: 10, qty: 4 },
      { price: 10, qty: 6 },
      { price: 10, qty: 5 },
      { price: 10, qty: 4 },
      { price: 12, qty: 3 },
      { price: 1000, qty: 1 }
    ],
    cost: 5,
    listPrice: 20,
    overheadShare: 0,
    minMargin: 0.2
  });
  assert.equal(out.iqrReverted, true);
  assert.equal(out.iqrDropped, 0);
  assert.equal(out.n, 8);
  assert.equal(out.distinctPrices, 3);
});

test("one price falls back without a checked price", function () {
  const rows = [];
  for (let i = 0; i < 10; i++) rows.push({ price: 20, qty: 2 });
  const out = evaluate({
    rows: rows,
    cost: 5,
    listPrice: 20,
    overheadShare: 0,
    minMargin: 0.35
  });
  assert.equal(out.accepted, false);
  assert.equal(out.price, null);
  assert.equal(out.reason, "thin");
  assert.equal(out.distinctPrices, 1);
  assert.match(out.sentence, /doesn’t have enough price changes/);
});

test("returns are counted and kept out of the fit", function () {
  const rows = series(-2, eight, 10000).concat([
    { price: 20, qty: -2 },
    { price: 18, qty: 0 }
  ]);
  const out = evaluate({
    rows: rows,
    cost: 5,
    listPrice: 20,
    overheadShare: 0,
    minMargin: 0.35
  });
  assert.equal(out.returnsDropped, 2);
  assert.equal(out.n, 8);
  assert.equal(out.accepted, true);
  assert.ok(Math.abs(out.b + 2) < 1e-8);
});

test("a rounded price that breaks the minimum margin is refused", function () {
  const b = -9.845;
  const out = evaluate({
    rows: series(b, [90, 95, 100, 105, 110, 115, 120, 125], 1e12),
    cost: 92,
    listPrice: 100,
    overheadShare: 0,
    minMargin: 0.1
  });
  assert.equal(roundPrice(102.4, 100), 100);
  assert.equal(out.accepted, false);
  assert.equal(out.reason, "margin");
  assert.equal(out.price, null);
});

test("a wild slope above three times list price is refused", function () {
  const out = evaluate({
    rows: series(-1.1, [10, 12, 14, 16, 18, 20, 22, 24], 1000),
    cost: 10,
    listPrice: 10,
    overheadShare: 0,
    minMargin: 0
  });
  assert.ok(Math.abs(out.b + 1.1) < 1e-6);
  assert.ok(optimalPrice(out.b, 10, 0) > 30);
  assert.equal(out.accepted, false);
  assert.equal(out.reason, "unstable");
});
