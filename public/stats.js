"use strict";

// Sales check for one product. This does not replace analyse(), marginAt(),
// bestDiscount(), or verdict(). Those still decide the rank-table label.
//
// Fit ln(quantity) = a + b ln(price) on the shop's own sales rows.
// When overhead takes a share r of the shelf price, the profit-max price is
// P* = cost * b / ((b + 1) * (1 - r)). With r = 0 that is cost * b / (b + 1).

(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.ShelfStats = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  function logGamma(z) {
    const p = [
      0.99999999999980993,
      676.5203681218851,
      -1259.1392167224028,
      771.32342877765313,
      -176.61502916214059,
      12.507343278686905,
      -0.13857109526572012,
      9.984369654078963e-6,
      1.5056327351493116e-7
    ];
    if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
    z -= 1;
    let x = p[0];
    for (let i = 1; i < p.length; i++) x += p[i] / (z + i);
    const t = z + 7.5;
    return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(x);
  }

  function betacf(a, b, x) {
    const max = 200;
    const eps = 3e-14;
    const qab = a + b;
    const qap = a + 1;
    const qam = a - 1;
    let c = 1;
    let d = 1 - qab * x / qap;
    if (Math.abs(d) < 1e-30) d = 1e-30;
    d = 1 / d;
    let h = d;
    for (let m = 1; m <= max; m++) {
      const m2 = 2 * m;
      let aa = m * (b - m) * x / ((qam + m2) * (a + m2));
      d = 1 + aa * d;
      if (Math.abs(d) < 1e-30) d = 1e-30;
      c = 1 + aa / c;
      if (Math.abs(c) < 1e-30) c = 1e-30;
      d = 1 / d;
      h *= d * c;
      aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2));
      d = 1 + aa * d;
      if (Math.abs(d) < 1e-30) d = 1e-30;
      c = 1 + aa / c;
      if (Math.abs(c) < 1e-30) c = 1e-30;
      d = 1 / d;
      const del = d * c;
      h *= del;
      if (Math.abs(del - 1) < eps) break;
    }
    return h;
  }

  function regularizedBeta(x, a, b) {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    const lnBt = logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x);
    if (!Number.isFinite(lnBt)) return x < (a + 1) / (a + b + 2) ? 0 : 1;
    const bt = Math.exp(lnBt);
    if (x < (a + 1) / (a + b + 2)) return bt * betacf(a, b, x) / a;
    return 1 - bt * betacf(b, a, 1 - x) / b;
  }

  function studentP(t, df) {
    if (!Number.isFinite(t) || !(df > 0)) return null;
    const at = Math.abs(t);
    if (at === 0) return 1;
    const x = df / (df + at * at);
    const p = regularizedBeta(x, df / 2, 0.5);
    if (!Number.isFinite(p)) return null;
    return Math.min(1, Math.max(0, p));
  }

  function cents(price) {
    return Math.round(price * 100);
  }

  function distinctCount(rows) {
    return new Set(rows.map(function (r) { return cents(r.price); })).size;
  }

  function quantile(sorted, q) {
    if (!sorted.length) return null;
    const pos = (sorted.length - 1) * q;
    const lo = Math.floor(pos);
    const hi = Math.ceil(pos);
    if (lo === hi) return sorted[lo];
    const w = pos - lo;
    return sorted[lo] * (1 - w) + sorted[hi] * w;
  }

  function sampleSd(values) {
    const n = values.length;
    if (n < 2) return 0;
    const mean = values.reduce(function (a, b) { return a + b; }, 0) / n;
    const ss = values.reduce(function (a, v) { return a + (v - mean) * (v - mean); }, 0);
    return Math.sqrt(ss / (n - 1));
  }

  function iqrKeep(rows) {
    const prices = rows.map(function (r) { return r.price; }).sort(function (a, b) { return a - b; });
    const q1 = quantile(prices, 0.25);
    const q3 = quantile(prices, 0.75);
    const iqr = q3 - q1;
    const lo = q1 - 1.5 * iqr;
    const hi = q3 + 1.5 * iqr;
    const kept = rows.filter(function (r) { return r.price >= lo && r.price <= hi; });
    if (distinctCount(kept) < 3) {
      return { rows: rows, dropped: 0, reverted: kept.length !== rows.length };
    }
    return { rows: kept, dropped: rows.length - kept.length, reverted: false };
  }

  function ols(rows) {
    const n = rows.length;
    if (n < 3) return null;
    const xs = [];
    const ys = [];
    for (let i = 0; i < n; i++) {
      const x = Math.log(rows[i].price);
      const y = Math.log(rows[i].qty);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
      xs.push(x);
      ys.push(y);
    }
    const mean = function (arr) { return arr.reduce(function (a, b) { return a + b; }, 0) / arr.length; };
    const mx = mean(xs);
    const my = mean(ys);
    let sxx = 0;
    let syy = 0;
    let sxy = 0;
    for (let i = 0; i < n; i++) {
      const dx = xs[i] - mx;
      const dy = ys[i] - my;
      sxx += dx * dx;
      syy += dy * dy;
      sxy += dx * dy;
    }
    if (!(sxx > 1e-12)) return null;
    const b = sxy / sxx;
    const a = my - b * mx;
    let sse = syy - b * sxy;
    if (sse < 0 && sse > -1e-8) sse = 0;
    if (!(sse >= 0)) return null;
    const df = n - 2;
    const variance = sse / df;
    const se = Math.sqrt(variance / sxx);
    if (!Number.isFinite(se)) return null;
    let t;
    let p;
    if (se === 0) {
      t = b === 0 ? 0 : Infinity;
      p = b === 0 ? 1 : 0;
    } else {
      t = b / se;
      p = studentP(t, df);
    }
    if (p == null) return null;
    let r2;
    if (syy <= 1e-12) r2 = sse <= 1e-8 ? 1 : 0;
    else r2 = 1 - sse / syy;
    if (!Number.isFinite(r2)) return null;
    return { a: a, b: b, se: se, t: t, p: p, r2: r2, n: n };
  }

  function roundPrice(price, listPrice) {
    const step = listPrice >= 100 ? 5 : 1;
    return Math.round(price / step) * step;
  }

  function marginAt(price, cost, r) {
    if (!(price > 0)) return null;
    return (price * (1 - r) - cost) / price;
  }

  function optimalPrice(b, cost, r) {
    return (b / ((b + 1) * (1 - r))) * cost;
  }

  function describe(rows) {
    const prices = rows.map(function (r) { return r.price; }).sort(function (a, b) { return a - b; });
    const qty = rows.reduce(function (s, r) { return s + r.qty; }, 0);
    const realized = qty > 0 ? rows.reduce(function (s, r) { return s + r.price * r.qty; }, 0) / qty : null;
    return {
      priceMin: prices[0],
      priceMedian: quantile(prices, 0.5),
      priceMax: prices[prices.length - 1],
      priceSd: sampleSd(prices),
      realizedPrice: realized,
      n: rows.length,
      distinctPrices: distinctCount(rows)
    };
  }

  function salesWord(n) {
    return n === 1 ? "1 sale" : n + " sales";
  }

  function priceWord(n) {
    return n === 1 ? "1 price" : n + " prices";
  }

  function sentences(reason, n, distinct) {
    if (reason === "ok") {
      return "Based on how many you sold when the price changed, across " + salesWord(n) + " at " + priceWord(distinct) + ". Your minimum margin still applies.";
    }
    if (reason === "thin") {
      return "This file doesn’t have enough price changes to see how sales reacted. The suggestion uses your overhead and margin settings.";
    }
    if (reason === "inelastic") {
      return "A lower price doesn’t look more profitable from these sales. The suggestion uses your overhead and margin settings.";
    }
    if (reason === "margin") {
      return "A price based on these sales would break your margin settings, so this keeps your current suggestion.";
    }
    return "The price changes in this file don’t show a clear pattern. The suggestion uses your overhead and margin settings.";
  }

  function evaluate(opt) {
    opt = opt || {};
    const rowsIn = Array.isArray(opt.rows) ? opt.rows : [];
    const cost = Number(opt.cost);
    const listPrice = Number(opt.listPrice);
    const r = Number(opt.overheadShare);
    const minMargin = Number(opt.minMargin);
    const productRevenue = Number(opt.productRevenue);
    const totalRevenue = Number(opt.totalRevenue);
    const revenueShare = totalRevenue > 0 && Number.isFinite(productRevenue) ? productRevenue / totalRevenue : null;

    let returnsDropped = 0;
    const kept = [];
    for (let i = 0; i < rowsIn.length; i++) {
      const raw = rowsIn[i] || {};
      const price = Number(raw.price);
      const qty = Number(raw.qty);
      if (!Number.isFinite(price) || !Number.isFinite(qty)) continue;
      if (qty <= 0) {
        returnsDropped += 1;
        continue;
      }
      if (!(price > 0)) continue;
      kept.push({ price: price, qty: qty });
    }

    const list = Number.isFinite(listPrice) ? listPrice : null;
    if (!kept.length) {
      return {
        accepted: false,
        price: null,
        reason: "thin",
        sentence: sentences("thin", 0, 0),
        returnsDropped: returnsDropped,
        n: 0,
        distinctPrices: 0,
        iqrReverted: false,
        iqrDropped: 0,
        b: null,
        se: null,
        t: null,
        p: null,
        r2: null,
        priceMin: null,
        priceMedian: null,
        priceMax: null,
        priceSd: null,
        realizedPrice: null,
        listPrice: list,
        revenueShare: revenueShare
      };
    }

    const trimmed = iqrKeep(kept);
    const used = trimmed.rows;
    const desc = describe(used);
    const fit = used.length >= 3 ? ols(used) : null;

    function result(reason, price) {
      return {
        accepted: reason === "ok",
        price: price,
        reason: reason,
        sentence: sentences(reason, desc.n, desc.distinctPrices),
        returnsDropped: returnsDropped,
        n: desc.n,
        distinctPrices: desc.distinctPrices,
        iqrReverted: trimmed.reverted,
        iqrDropped: trimmed.dropped,
        b: fit ? fit.b : null,
        se: fit ? fit.se : null,
        t: fit ? fit.t : null,
        p: fit ? fit.p : null,
        r2: fit ? fit.r2 : null,
        priceMin: desc.priceMin,
        priceMedian: desc.priceMedian,
        priceMax: desc.priceMax,
        priceSd: desc.priceSd,
        realizedPrice: desc.realizedPrice,
        listPrice: list,
        revenueShare: revenueShare
      };
    }

    if (desc.n < 8 || desc.distinctPrices < 3) return result("thin", null);
    if (!fit || fit.p == null || !Number.isFinite(fit.se) || !(fit.p <= 0.05)) return result("no-pattern", null);
    if (!(fit.b < -1)) return result("inelastic", null);
    if (!(r >= 0 && r < 1) || !(cost > 0) || !(listPrice > 0) || !Number.isFinite(minMargin) || minMargin < 0 || minMargin >= 1) {
      return result("unstable", null);
    }

    const raw = optimalPrice(fit.b, cost, r);
    if (!Number.isFinite(raw) || !(raw > cost) || !(raw <= listPrice * 3)) return result("unstable", null);
    const rawMargin = marginAt(raw, cost, r);
    if (!(rawMargin + 1e-9 >= minMargin)) return result("margin", null);

    const rounded = roundPrice(raw, listPrice);
    if (!Number.isFinite(rounded) || !(rounded > cost) || !(rounded <= listPrice * 3)) return result("unstable", null);
    const roundedMargin = marginAt(rounded, cost, r);
    if (!(roundedMargin + 1e-9 >= minMargin)) return result("margin", null);

    return result("ok", rounded);
  }

  return {
    evaluate: evaluate,
    studentP: studentP,
    roundPrice: roundPrice,
    optimalPrice: optimalPrice
  };
});
