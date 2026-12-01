"use strict";

// Spreadsheet for the shop owner.
// Summary, the price for every size, and the reorder quantities.
// Does not calculate prices. The page passes those in.

(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.ShelfReport = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const INK = "FF1D1D1F";
  const MUTE = "FF6E6E73";
  const WHITE = "FFFFFFFF";
  const PAPER = "FFFFFFFF";
  const ZEBR = "FFF5F5F7";
  const BLUE = "FF0071E3";
  const WASH = "FFE8F2FC";
  const LINE = "FFD2D2D7";
  const FONT = "Calibri";

  function orderQty(plan) {
    if (!plan || plan.unsold || !Number.isFinite(Number(plan.units))) return 0;
    return Math.max(0, Math.round(Number(plan.units)));
  }

  function solid(argb) {
    return { type: "pattern", pattern: "solid", fgColor: { argb: argb } };
  }

  function border() {
    const edge = { style: "thin", color: { argb: LINE } };
    return { top: edge, left: edge, bottom: edge, right: edge };
  }

  function start(ExcelJS) {
    const wb = new ExcelJS.Workbook();
    wb.creator = "Shelf Price";
    wb.lastModifiedBy = "Shelf Price";
    wb.created = new Date();
    wb.modified = new Date();
    wb.title = "Shelf Price report";
    return wb;
  }

  function kind(header) {
    const h = String(header).trim();
    if (/margin|revenue share|^r-squared$/i.test(h)) return "pct";
    if (/\$/.test(h) || /net sales|current price|^cost$|price to charge|profit change|overhead cost|extra profit/i.test(h)) return "money";
    if (/units|^order$|^rank$|sales used|different prices|^products$|^sizes$|sold in this file/i.test(h)) return "int";
    if (/^elasticity$|standard error|^p-value$/i.test(h)) return "num";
    return "text";
  }

  function focus(header) {
    return /price to charge|^order$|suggested sale price|est\. units at sale price/i.test(String(header));
  }

  function paint(cell, header, value, stripe) {
    const k = kind(header);
    const hot = focus(header);
    cell.value = value === "" || value == null ? null : value;
    cell.font = {
      name: FONT,
      size: 12,
      bold: hot,
      color: { argb: hot ? BLUE : INK }
    };
    cell.fill = solid(hot ? WASH : (stripe ? ZEBR : PAPER));
    cell.alignment = {
      vertical: "middle",
      horizontal: k === "text" ? "left" : "right",
      wrapText: k === "text"
    };
    cell.border = border();
    if (typeof cell.value === "number") {
      if (k === "pct") cell.numFmt = "0.0%";
      else if (k === "money") cell.numFmt = '"$"#,##0';
      else if (k === "int") cell.numFmt = "#,##0";
      else if (k === "num") cell.numFmt = "0.00";
    }
  }

  function pageSetup(ws, landscape) {
    ws.pageSetup = {
      orientation: landscape ? "landscape" : "portrait",
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      paperSize: 1,
      horizontalCentered: true,
      margins: { left: 0.5, right: 0.5, top: 0.6, bottom: 0.55, header: 0.25, footer: 0.25 }
    };
    ws.headerFooter = {
      oddFooter: "&LShelf Price&C&A&R&P"
    };
    ws.pageSetup.printTitlesRow = "1:1";
    ws.sheetProperties = { pageSetUpPr: { fitToPage: true } };
  }

  function summary(wb, spec) {
    const ws = wb.addWorksheet("Summary", {
      properties: { tabColor: { argb: INK }, defaultRowHeight: 22 },
      views: [{ showGridLines: false }]
    });
    ws.getColumn(1).width = 36;
    ws.getColumn(2).width = 64;
    pageSetup(ws, false);
    ws.pageSetup.printTitlesRow = undefined;

    ws.mergeCells("A1:B1");
    const title = ws.getCell("A1");
    title.value = "Shelf Price";
    title.font = { name: FONT, size: 28, bold: true, color: { argb: INK } };
    title.alignment = { vertical: "middle" };
    ws.getRow(1).height = 38;

    ws.mergeCells("A2:B2");
    const sub = ws.getCell("A2");
    sub.value = spec.shop + "  ·  what to charge, and what to reorder";
    sub.font = { name: FONT, size: 14, color: { argb: MUTE } };
    sub.alignment = { vertical: "middle" };
    ws.getRow(2).height = 22;

    let r = 4;
    function band(text) {
      ws.mergeCells(r, 1, r, 2);
      const cell = ws.getCell(r, 1);
      cell.value = text;
      cell.font = { name: FONT, size: 12, bold: true, color: { argb: WHITE } };
      cell.fill = solid(INK);
      cell.alignment = { vertical: "middle", indent: 1 };
      ws.getCell(r, 2).fill = solid(INK);
      ws.getRow(r).height = 24;
      r += 1;
    }
    function pair(label, value, fmt, hot) {
      const a = ws.getCell(r, 1);
      const b = ws.getCell(r, 2);
      a.value = label;
      b.value = value;
      a.font = { name: FONT, size: 12, color: { argb: MUTE } };
      b.font = { name: FONT, size: 14, bold: true, color: { argb: hot ? BLUE : INK } };
      a.alignment = { vertical: "middle", indent: 1 };
      b.alignment = { vertical: "middle" };
      if (fmt && typeof value === "number") b.numFmt = fmt;
      ws.getRow(r).height = 22;
      r += 1;
    }

    band("The shop");
    pair("Shop name", spec.shop);
    pair("Report date", spec.date);
    pair("Sales in the file", spec.span);
    r += 1;
    band("Your numbers");
    pair("Overhead cost", spec.overhead, '"$"#,##0');
    pair("Overhead share of sales", spec.overheadShare, "0.0%");
    pair("Target margin", spec.target, "0.0%");
    pair("Lowest margin accepted", spec.floor, "0.0%");
    r += 1;
    band("This file");
    pair("Net sales", spec.net, '"$"#,##0');
    pair("Units sold", spec.units, "#,##0");
    pair("Products", spec.products, "#,##0");
    pair("Sizes", spec.sizesCount, "#,##0");
    pair("Sizes with a better price", spec.chargeCount, "#,##0");
    pair("Extra profit", spec.chargeGain, '"$"#,##0');
    pair("Units to order", spec.orderUnits, "#,##0", true);
    r += 1;
    ws.mergeCells(r, 1, r + 2, 2);
    const note = ws.getCell(r, 1);
    note.value = spec.note;
    note.font = { name: FONT, size: 12, color: { argb: MUTE } };
    note.alignment = { wrapText: true, vertical: "top" };
    ws.getRow(r).height = 20;
    ws.getRow(r + 1).height = 20;
    ws.getRow(r + 2).height = 20;
    ws.pageSetup.fitToHeight = 1;
    return ws;
  }

  function table(wb, name, rows, opt) {
    opt = opt || {};
    const titleRows = opt.title ? 2 : 0;
    const headerRow = titleRows + 1;
    const ws = wb.addWorksheet(name, {
      properties: { tabColor: { argb: opt.tab || "FF6E6E73" }, defaultRowHeight: 20 },
      views: [{ state: "frozen", ySplit: headerRow, showGridLines: false, activeCell: "A" + (headerRow + 1) }]
    });
    pageSetup(ws, opt.landscape !== false);
    ws.pageSetup.printTitlesRow = "1:" + headerRow;
    const header = rows[0] || [];
    const widths = opt.widths || header.map(function (h) { return Math.min(42, Math.max(14, String(h).length + 2)); });
    widths.forEach(function (w, i) { ws.getColumn(i + 1).width = w; });

    if (opt.title) {
      ws.mergeCells(1, 1, 1, header.length);
      const t = ws.getCell(1, 1);
      t.value = opt.title;
      t.font = { name: FONT, size: 20, bold: true, color: { argb: INK } };
      t.alignment = { vertical: "middle" };
      ws.getRow(1).height = 30;
      ws.mergeCells(2, 1, 2, header.length);
      const s = ws.getCell(2, 1);
      s.value = opt.subtitle || "";
      s.font = { name: FONT, size: 12, color: { argb: MUTE } };
      s.alignment = { vertical: "middle", wrapText: false };
      ws.getRow(2).height = 20;
    }

    const head = ws.getRow(headerRow);
    head.height = 24;
    header.forEach(function (h, i) {
      const cell = head.getCell(i + 1);
      cell.value = h;
      cell.font = { name: FONT, size: 11, bold: true, color: { argb: WHITE } };
      cell.fill = solid(INK);
      cell.alignment = { vertical: "middle", horizontal: kind(h) === "text" ? "left" : "right", wrapText: true };
      cell.border = border();
    });

    for (let i = 1; i < rows.length; i++) {
      const src = rows[i];
      const row = ws.getRow(headerRow + i);
      const tall = src.some(function (v) { return typeof v === "string" && v.length > 48; });
      row.height = tall ? 36 : 22;
      header.forEach(function (h, c) {
        paint(row.getCell(c + 1), h, src[c], i % 2 === 0);
      });
    }

    const lastData = headerRow + Math.max(rows.length - 1, 1);
    if (rows.length > 1) {
      ws.autoFilter = {
        from: { row: headerRow, column: 1 },
        to: { row: lastData, column: header.length }
      };
    }
    return ws;
  }

  function priceRows(lines) {
    const header = ["Rank", "Product", "Color", "Size", "Price to charge", "Order", "Units sold", "Current price", "Profit change", "What to do", "SKU", "Net sales", "Cost", "Margin now", "Margin at new price"];
    return [header].concat(lines.map(function (line) {
      return [
        line.rank, line.product, line.color, line.size, line.charge, line.order,
        line.sold, line.price, line.gain, line.action, line.sku,
        line.revenue, line.cost, line.marginNow, line.marginAt
      ];
    }));
  }

  function restockRows(lines) {
    const header = ["Order", "SKU", "Product", "Color", "Size", "Sold in this file", "Price to charge", "Note"];
    const sorted = lines.slice().sort(function (a, b) {
      return b.order - a.order || b.sold - a.sold || String(a.sku).localeCompare(String(b.sku));
    });
    const body = sorted.map(function (line) {
      const note = line.order === 0 ? "No sales in this file. Do not reorder this size." : "";
      return [line.order, line.sku, line.product, line.color, line.size, line.sold, line.charge, note];
    });
    return [header].concat(body);
  }

  function lead(wb, spec) {
    summary(wb, spec);
    table(wb, "Prices", priceRows(spec.lines), {
      tab: BLUE,
      title: "Prices to charge",
      subtitle: "Every size and color. Blue is the price to charge, and the units to order for a period as long as this file (" + spec.span + ").",
      widths: [8, 24, 12, 10, 18, 12, 12, 15, 16, 56, 16, 14, 12, 14, 20]
    });
    const restock = table(wb, "Restock", restockRows(spec.lines), {
      tab: INK,
      title: "What to reorder",
      subtitle: "Order these quantities for the next period. The file covers " + spec.span + ". The order is the expected sales at the price to charge.",
      widths: [12, 16, 26, 14, 10, 18, 18, 52]
    });
    const units = spec.lines.reduce(function (sum, line) { return sum + line.order; }, 0);
    const sold = spec.lines.reduce(function (sum, line) { return sum + (Number(line.sold) || 0); }, 0);
    const total = restock.addRow([units, "", "Total", "", "", sold, "", ""]);
    total.height = 24;
    for (let c = 1; c <= 8; c++) {
      const cell = total.getCell(c);
      cell.font = { name: FONT, size: 12, bold: true, color: { argb: c === 1 ? BLUE : INK } };
      cell.fill = solid(WASH);
      cell.border = border();
      cell.alignment = { vertical: "middle", horizontal: c === 1 || c === 6 ? "right" : "left" };
      if (c === 1 || c === 6) cell.numFmt = "#,##0";
    }
    if (spec.lines.length) {
      const headerRow = 3;
      restock.autoFilter = {
        from: { row: headerRow, column: 1 },
        to: { row: headerRow + spec.lines.length, column: 8 }
      };
    }
    return wb;
  }

  function grid(wb, name, rows, opt) {
    return table(wb, name, rows, opt || {});
  }

  return { orderQty: orderQty, start: start, lead: lead, grid: grid };
});
