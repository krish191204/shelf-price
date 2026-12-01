"use strict";

// Price shown on the rank row and the product page.
// Uses the same demand line as the discount math already in the page:
// units = sold * (1 + elasticity * (candidate - current) / current)
// with elasticity -2 unless a fitted slope is supplied.
// Does not replace analyse(), marginAt(), bestDiscount(), or verdict().

(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.ShelfAdvice = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  function planPrice(opt) {
    opt = opt || {};
    const sold = Number(opt.sold);
    const price = Number(opt.price);
    const cost = Number(opt.cost);
    const overheadShare = Number(opt.overheadShare);
    const minMargin = Number(opt.minMargin);
    const elasticity = Number.isFinite(Number(opt.elasticity)) ? Number(opt.elasticity) : -2;
    const fitted = !!opt.fitted;
    const distinctPrices = Number.isFinite(Number(opt.distinctPrices)) ? Number(opt.distinctPrices) : null;

    function blank(reason) {
      return {
        price: null,
        keep: false,
        reason: reason,
        floorMiss: false,
        unsold: false,
        elasticity: elasticity,
        fitted: fitted,
        distinctPrices: distinctPrices,
        curve: [],
        now: null,
        zeroAt: null,
        units: null,
        margin: null,
        profit: null,
        gain: null
      };
    }

    if (!(price > 0) || !Number.isFinite(cost) || !Number.isFinite(overheadShare) || !Number.isFinite(minMargin)) {
      return blank("none");
    }
    if (!(sold > 0)) {
      return {
        price: price,
        keep: true,
        reason: "keep",
        floorMiss: false,
        unsold: true,
        elasticity: elasticity,
        fitted: fitted,
        distinctPrices: distinctPrices,
        curve: [],
        now: null,
        zeroAt: null,
        units: 0,
        margin: null,
        profit: null,
        gain: 0
      };
    }

    function at(p) {
      const units = sold * (1 + elasticity * (p - price) / price);
      const margin = p > 0 ? (p * (1 - overheadShare) - cost) / p : null;
      const profit = units * (p * (1 - overheadShare) - cost);
      const clears = Number.isFinite(margin) && margin + 1e-9 >= minMargin;
      return { price: p, units: units, margin: margin, profit: profit, clears: clears };
    }

    const step = price >= 100 ? 5 : 1;
    const limit = price * 1.5;
    const last = Math.floor((limit - 1e-6) / step) * step;
    const curve = [];
    let best = null;
    for (let p = step; p <= last; p += step) {
      const row = at(p);
      if (!(row.units > 0)) break;
      curve.push(row);
      if (row.clears && (!best || row.profit > best.profit)) best = row;
    }

    const now = at(price);
    if (now.units > 0 && !curve.some(function (row) { return row.price === price; })) {
      curve.push(now);
      curve.sort(function (a, b) { return a.price - b.price; });
      if (now.clears && (!best || now.profit > best.profit)) best = now;
    }

    const zeroAt = elasticity < 0 ? price * (1 - 1 / elasticity) : null;
    const base = {
      elasticity: elasticity,
      fitted: fitted,
      distinctPrices: distinctPrices,
      curve: curve,
      now: now,
      zeroAt: zeroAt
    };

    if (!best) {
      return Object.assign(base, {
        price: price,
        keep: true,
        reason: "keep",
        floorMiss: true,
        unsold: false,
        units: now.units,
        margin: now.margin,
        profit: now.profit,
        gain: 0
      });
    }

    const keep = best.price === price;
    return Object.assign(base, {
      price: best.price,
      keep: keep,
      reason: keep ? "keep" : "charge",
      floorMiss: false,
      unsold: false,
      units: best.units,
      margin: best.margin,
      profit: best.profit,
      gain: best.profit - now.profit
    });
  }

  return { planPrice: planPrice };
});
