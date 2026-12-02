"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const src = fs.readFileSync(path.join(__dirname, "..", "public", "index.html"), "utf8");

test("the page keeps the old report columns and adds the price check beside them", function () {
  assert.match(src, /src="stats\.js"/);
  assert.match(src, /src="report\.js"/);
  assert.match(src, /How this price was checked/);
  assert.match(src, /<h2>Restock<\/h2>/);
  assert.match(src, /units to order for the next period/);
  assert.match(src, /id="s-go"[^>]*>Update</);
  assert.match(src, /add\(priceCheck,"Price check"/);
  assert.match(src, /\["Rank","Product","Category","Units sold","Net sales \(\$\)","Price \(\$\)","Cost \(\$\)","Overhead share \(\$\)","Profit \(\$\)","Margin","Price check","Suggested sale price \(\$\)","Est\. units at sale price","Est\. profit change \(\$\)","Advice"\]/);
  const rank = src.slice(src.indexOf("function render()"), src.indexOf("function productSales("));
  assert.equal(rank.includes("ShelfStats"), false);
  assert.match(rank, /v\.st\[0\]/);
});
