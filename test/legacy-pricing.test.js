"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const htmlPath = path.join(__dirname, "..", "public", "index.html");
const frozenPath = path.join(__dirname, "fixtures", "frozen-pricing.json");

function slice(src, start, end) {
  const i = src.indexOf(start);
  const j = src.indexOf(end, i + start.length);
  assert.ok(i >= 0 && j > i, "could not find " + start);
  return src.slice(i, j);
}

test("analyse, marginAt, bestDiscount, and verdict stay unchanged", function () {
  const src = fs.readFileSync(htmlPath, "utf8");
  const frozen = JSON.parse(fs.readFileSync(frozenPath, "utf8"));
  const found = {
    analyse: slice(src, "function analyse()", "function marginAt("),
    marginAt: slice(src, "function marginAt(", "function bestDiscount("),
    bestDiscount: slice(src, "function bestDiscount(", "function verdict("),
    verdict: slice(src, "function verdict(", "/* Render */")
  };
  assert.deepEqual(found, frozen);
  assert.equal(found.analyse.includes("ShelfStats"), false);
  assert.equal(found.marginAt.includes("ShelfStats"), false);
  assert.equal(found.bestDiscount.includes("ShelfStats"), false);
  assert.equal(found.verdict.includes("ShelfStats"), false);
});
