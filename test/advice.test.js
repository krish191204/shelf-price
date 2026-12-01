"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { planPrice } = require("../public/advice.js");

test("a hoodie with overhead at 79 percent of sales keeps its current price", function () {
  const out = planPrice({
    sold: 13,
    price: 560,
    cost: 190,
    overheadShare: 20000 / 25352,
    minMargin: 0.35
  });
  assert.equal(out.reason, "keep");
  assert.equal(out.price, 560);
  assert.equal(out.floorMiss, true);
  assert.ok(out.curve.length > 10);
  assert.ok(out.curve.every(function (row) { return row.units > 0 && row.clears === false; }));
  assert.ok(Math.abs(out.zeroAt - 840) < 1e-9);
  assert.equal(out.curve[out.curve.length - 1].price < 840, true);
});

test("the same hoodie at a 6 percent overhead share is priced at 520", function () {
  const out = planPrice({
    sold: 23,
    price: 560,
    cost: 190,
    overheadShare: 4000 / 64650,
    minMargin: 0.35
  });
  assert.equal(out.reason, "charge");
  assert.equal(out.price, 520);
  assert.ok(out.units > 23);
  assert.ok(out.margin >= 0.35);
  assert.ok(out.gain > 0);
  const marked = out.curve.find(function (row) { return row.price === 520; });
  assert.equal(marked.units, out.units);
});

test("the current price is kept when it is the profit peak", function () {
  const out = planPrice({
    sold: 10,
    price: 200,
    cost: 100,
    overheadShare: 0,
    minMargin: 0.1
  });
  assert.equal(out.reason, "keep");
  assert.equal(out.keep, true);
  assert.equal(out.price, 200);
});

test("a size with no sales has no curve", function () {
  const out = planPrice({
    sold: 0,
    price: 160,
    cost: 42,
    overheadShare: 0.06,
    minMargin: 0.35
  });
  assert.equal(out.reason, "keep");
  assert.equal(out.unsold, true);
  assert.equal(out.curve.length, 0);
  assert.equal(out.price, 160);
});

test("an accepted slope replaces the planning elasticity", function () {
  const out = planPrice({
    sold: 23,
    price: 560,
    cost: 190,
    overheadShare: 4000 / 64650,
    minMargin: 0.35,
    elasticity: -3,
    fitted: true,
    distinctPrices: 4
  });
  assert.equal(out.fitted, true);
  assert.equal(out.elasticity, -3);
  assert.equal(out.reason, "charge");
  assert.ok(out.price < 520);
  assert.ok(Math.abs(out.zeroAt - 560 * (1 + 1 / 3)) < 1e-6);
});
