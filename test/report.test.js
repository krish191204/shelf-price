"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const ExcelJS = require("exceljs");
const { planPrice } = require("../public/advice.js");
const report = require("../public/report.js");

function parse(name) {
  const lines = fs.readFileSync(path.join(__dirname, "fixtures", "harbour", name), "utf8").trim().split(/\r?\n/);
  const head = lines[0].split(",");
  return lines.slice(1).map(function (line) {
    const cells = line.split(",");
    return Object.fromEntries(head.map(function (key, i) { return [key, cells[i] == null ? "" : cells[i]]; }));
  });
}

function harbourLines() {
  const variants = {};
  parse("catalog.csv").forEach(function (c) {
    variants[c.SKU] = {
      sku: c.SKU, product: c.Product_Name, color: c.Color, size: c.Size,
      cost: Number(c.Unit_Cost), price: Number(c.Retail_Price), sold: 0, rev: 0
    };
  });
  parse("sales.csv").forEach(function (s) {
    const row = variants[s.SKU];
    if (!row || !/^completed$/i.test(s.Status || "Completed")) return;
    const q = Number(s.Qty_Sold);
    row.sold += q;
    row.rev += q * Number(s.Unit_Price) - Number(s.Discount || 0);
  });
  const rows = Object.values(variants).sort(function (a, b) { return b.sold - a.sold || b.rev - a.rev; });
  const share = 800 / 7700;
  return rows.map(function (row, i) {
    const plan = planPrice({
      sold: row.sold, price: row.price, cost: row.cost,
      overheadShare: share, minMargin: 0.35, elasticity: -2
    });
    return {
      rank: i + 1, sku: row.sku, product: row.product, color: row.color, size: row.size,
      sold: row.sold, revenue: row.rev, price: row.price, cost: row.cost,
      marginNow: (row.price * (1 - share) - row.cost) / row.price,
      charge: plan.price, order: report.orderQty(plan),
      marginAt: plan.unsold ? null : plan.margin,
      gain: plan.unsold ? null : plan.gain,
      action: plan.unsold ? "Keep this price." : "Charge this."
    };
  });
}

function cellByLabel(ws, label) {
  let found = null;
  ws.eachRow(function (row) {
    row.eachCell(function (cell) {
      if (cell.value === label) found = row.getCell(cell.col + 1);
    });
  });
  return found;
}

test("an unsold size orders nothing, and a sold size orders the rounded expected sales", function () {
  assert.equal(report.orderQty({ unsold: true, units: 4, price: 45 }), 0);
  assert.equal(report.orderQty({ unsold: false, units: 22.6 }), 23);
  assert.equal(report.orderQty({ units: null }), 0);
});

test("the harbour workbook states the price, the order, and is formatted", async function () {
  const lines = harbourLines();
  const orderUnits = lines.reduce(function (sum, line) { return sum + line.order; }, 0);
  const chargeGain = lines.reduce(function (sum, line) { return sum + (line.gain || 0); }, 0);
  const spec = {
    shop: "Harbour Check",
    date: "2026-12-01",
    span: "2026-11-02 to 2026-11-25",
    overhead: 800,
    overheadShare: 800 / 7700,
    target: 0.55,
    floor: 0.35,
    net: 7700,
    units: 48,
    products: 3,
    sizesCount: 6,
    chargeCount: lines.filter(function (line) { return line.order > 0 && line.charge !== line.price; }).length,
    chargeGain: chargeGain,
    orderUnits: orderUnits,
    note: "Order quantities are the expected sales at the price to charge.",
    lines: lines
  };
  const products = [[
    "Rank", "Product", "Category", "Units sold", "Net sales ($)", "Price ($)", "Cost ($)",
    "Overhead share ($)", "Profit ($)", "Margin", "Price check", "Suggested sale price ($)",
    "Est. units at sale price", "Est. profit change ($)", "Advice"
  ], [1, "Heavyweight Tee", "Tops", 34, 4060, 120, 40, 422, 2278, 0.563, "Healthy margin", 110, 39, 27, "Charge $110."]];
  const wb = report.start(ExcelJS);
  report.lead(wb, spec);
  report.grid(wb, "Products", products, { widths: [8, 28, 16, 12, 14, 12, 12, 18, 12, 12, 22, 22, 24, 20, 56] });
  report.grid(wb, "By size and color", [["SKU", "Order"], ["TEE-BLK-M", 23]]);
  report.grid(wb, "Price check", [["Product", "Note"], ["Heavyweight Tee", "Not enough price changes."]]);

  assert.deepEqual(wb.worksheets.map(function (ws) { return ws.name; }), [
    "Summary", "Prices", "Restock", "Products", "By size and color", "Price check"
  ]);

  const saved = await wb.xlsx.writeBuffer();
  const out = new ExcelJS.Workbook();
  await out.xlsx.load(saved);

  const summary = out.getWorksheet("Summary");
  assert.equal(summary.getCell("A1").value, "Shelf Price");
  assert.equal(summary.getCell("A1").font.bold, true);
  assert.equal(summary.getCell("A1").font.size, 28);
  assert.equal(cellByLabel(summary, "Shop name").value, "Harbour Check");
  assert.equal(cellByLabel(summary, "Net sales").value, 7700);
  assert.equal(cellByLabel(summary, "Net sales").numFmt, '"$"#,##0');
  assert.equal(cellByLabel(summary, "Units to order").value, 54);
  assert.equal(cellByLabel(summary, "Units to order").font.color.argb, "FF0071E3");
  assert.equal(cellByLabel(summary, "Units to order").font.bold, true);
  assert.equal(cellByLabel(summary, "Overhead share of sales").numFmt, "0.0%");
  assert.equal(summary.getCell("A4").fill.fgColor.argb, "FF1D1D1F");
  assert.equal(summary.getCell("A4").font.color.argb, "FFFFFFFF");

  const prices = out.getWorksheet("Prices");
  assert.equal(prices.getCell("A3").value, "Rank");
  assert.equal(prices.getCell("A3").fill.fgColor.argb, "FF1D1D1F");
  assert.equal(prices.getCell("A3").font.color.argb, "FFFFFFFF");
  assert.equal(prices.getCell("A3").font.bold, true);
  assert.equal(prices.views[0].state, "frozen");
  assert.ok(prices.autoFilter);
  const cols = {};
  prices.getRow(3).eachCell(function (cell, c) { cols[cell.value] = c; });
  assert.equal(cols["Price to charge"], 5);
  assert.equal(cols["Order"], 6);

  const want = {
    "TEE-BLK-M": { charge: 110, order: 23, sold: 20 },
    "HDY-GRY-M": { charge: 245, order: 11, sold: 10 },
    "TEE-BLK-L": { charge: 110, order: 9, sold: 8 },
    "TEE-WHT-M": { charge: 110, order: 7, sold: 6 },
    "HDY-GRY-L": { charge: 245, order: 4, sold: 4 },
    "CAP-BLK-OS": { charge: 45, order: 0, sold: 0 }
  };
  const seen = {};
  prices.eachRow(function (row, n) {
    if (n < 4) return;
    const sku = row.getCell(cols["SKU"]).value;
    if (!want[sku]) return;
    seen[sku] = true;
    const charge = row.getCell(cols["Price to charge"]);
    const order = row.getCell(cols["Order"]);
    assert.equal(charge.value, want[sku].charge, sku);
    assert.equal(order.value, want[sku].order, sku);
    assert.equal(row.getCell(cols["Units sold"]).value, want[sku].sold, sku);
    assert.equal(charge.font.color.argb, "FF0071E3");
    assert.equal(charge.font.bold, true);
    assert.equal(charge.fill.fgColor.argb, "FFE8F2FC");
    assert.equal(charge.numFmt, '"$"#,##0');
    assert.equal(order.font.color.argb, "FF0071E3");
    assert.equal(order.numFmt, "#,##0");
  });
  assert.deepEqual(Object.keys(seen).sort(), Object.keys(want).sort());

  const restock = out.getWorksheet("Restock");
  assert.equal(restock.getCell("A4").value, 23);
  assert.equal(restock.getCell("B4").value, "TEE-BLK-M");
  assert.equal(restock.getCell("A9").value, 0);
  assert.match(String(restock.getCell("H9").value), /Do not reorder/);
  const total = restock.getCell("A10");
  assert.equal(total.value, 54);
  assert.equal(total.font.bold, true);
  assert.equal(total.font.color.argb, "FF0071E3");
  assert.equal(restock.getCell("C10").value, "Total");

  const legacy = out.getWorksheet("Products");
  assert.equal(legacy.getCell("A1").value, "Rank");
  assert.equal(legacy.getCell("K1").value, "Price check");
  assert.equal(legacy.getCell("L1").value, "Suggested sale price ($)");
  assert.equal(legacy.getCell("A1").fill.fgColor.argb, "FF1D1D1F");
  assert.equal(legacy.getCell("L2").value, 110);
  assert.equal(legacy.getCell("L2").numFmt, '"$"#,##0');
  assert.equal(legacy.getCell("L2").font.color.argb, "FF0071E3");
  assert.equal(legacy.getColumn(15).width, 56);
});
