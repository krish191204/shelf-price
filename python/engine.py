#!/usr/bin/env python3
"""Same cleaning and price math as the page, in one Python entry.

Cleaning is the existing clean.py. The price to charge matches public/advice.js.
The sales check matches public/stats.js. The order quantity matches public/report.js.
The page still uses those JavaScript files. This draft is checked against them
and is not wired into the screen, so a missing Python install cannot change a price.

stdin JSON:
  {"op":"clean","text":"..."}
  {"op":"plan", ...planPrice fields...}
  {"op":"check", ...evaluate fields...}
  {"op":"order","plan":{...}}
"""

import json
import math
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import clean as cleaner  # noqa: E402


def js_number(value):
    if isinstance(value, bool) or value is None:
        return float("nan")
    if isinstance(value, (int, float)):
        return float(value)
    if isinstance(value, str):
        try:
            return float(value.strip())
        except ValueError:
            return float("nan")
    return float("nan")


def finite(value):
    return isinstance(value, (int, float)) and math.isfinite(value)


def js_round(value):
    number = float(value)
    if number >= 0:
        return int(math.floor(number + 0.5))
    return int(math.ceil(number - 0.5))


def plan_price(opt):
    opt = opt or {}
    sold = js_number(opt.get("sold"))
    price = js_number(opt.get("price"))
    cost = js_number(opt.get("cost"))
    overhead = js_number(opt.get("overheadShare"))
    minimum = js_number(opt.get("minMargin"))
    raw_elasticity = js_number(opt.get("elasticity"))
    elasticity = raw_elasticity if finite(raw_elasticity) else -2.0
    fitted = bool(opt.get("fitted"))
    raw_distinct = js_number(opt.get("distinctPrices"))
    distinct = raw_distinct if finite(raw_distinct) else None

    def blank(reason):
        return {
            "price": None,
            "keep": False,
            "reason": reason,
            "floorMiss": False,
            "unsold": False,
            "elasticity": elasticity,
            "fitted": fitted,
            "distinctPrices": distinct,
            "curve": [],
            "now": None,
            "zeroAt": None,
            "units": None,
            "margin": None,
            "profit": None,
            "gain": None,
        }

    if not (price > 0) or not finite(cost) or not finite(overhead) or not finite(minimum):
        return blank("none")
    if not (sold > 0):
        return {
            "price": price,
            "keep": True,
            "reason": "keep",
            "floorMiss": False,
            "unsold": True,
            "elasticity": elasticity,
            "fitted": fitted,
            "distinctPrices": distinct,
            "curve": [],
            "now": None,
            "zeroAt": None,
            "units": 0,
            "margin": None,
            "profit": None,
            "gain": 0,
        }

    def at(candidate):
        units = sold * (1 + elasticity * (candidate - price) / price)
        margin = (candidate * (1 - overhead) - cost) / candidate if candidate > 0 else None
        profit = units * (candidate * (1 - overhead) - cost)
        clears = finite(margin) and margin + 1e-9 >= minimum
        return {"price": candidate, "units": units, "margin": margin, "profit": profit, "clears": clears}

    step = 5 if price >= 100 else 1
    limit = price * 1.5
    last = math.floor((limit - 1e-6) / step) * step
    curve = []
    best = None
    candidate = step
    while candidate <= last:
        row = at(candidate)
        if not (row["units"] > 0):
            break
        curve.append(row)
        if row["clears"] and (best is None or row["profit"] > best["profit"]):
            best = row
        candidate += step

    now = at(price)
    if now["units"] > 0 and not any(row["price"] == price for row in curve):
        curve.append(now)
        curve.sort(key=lambda row: row["price"])
        if now["clears"] and (best is None or now["profit"] > best["profit"]):
            best = now

    zero_at = price * (1 - 1 / elasticity) if elasticity < 0 else None
    base = {
        "elasticity": elasticity,
        "fitted": fitted,
        "distinctPrices": distinct,
        "curve": curve,
        "now": now,
        "zeroAt": zero_at,
    }
    if best is None:
        base.update({
            "price": price,
            "keep": True,
            "reason": "keep",
            "floorMiss": True,
            "unsold": False,
            "units": now["units"],
            "margin": now["margin"],
            "profit": now["profit"],
            "gain": 0,
        })
        return base
    keep = best["price"] == price
    base.update({
        "price": best["price"],
        "keep": keep,
        "reason": "keep" if keep else "charge",
        "floorMiss": False,
        "unsold": False,
        "units": best["units"],
        "margin": best["margin"],
        "profit": best["profit"],
        "gain": best["profit"] - now["profit"],
    })
    return base


def order_qty(plan):
    if not plan or plan.get("unsold") or not finite(js_number(plan.get("units"))):
        return 0
    return max(0, js_round(js_number(plan["units"])))


_GAMMA = [
    0.99999999999980993,
    676.5203681218851,
    -1259.1392167224028,
    771.32342877765313,
    -176.61502916214059,
    12.507343278686905,
    -0.13857109526572012,
    9.984369654078963e-6,
    1.5056327351493116e-7,
]


def log_gamma(z):
    if z < 0.5:
        return math.log(math.pi / math.sin(math.pi * z)) - log_gamma(1 - z)
    z -= 1
    x = _GAMMA[0]
    for i in range(1, len(_GAMMA)):
        x += _GAMMA[i] / (z + i)
    t = z + 7.5
    return 0.5 * math.log(2 * math.pi) + (z + 0.5) * math.log(t) - t + math.log(x)


def betacf(a, b, x):
    qab = a + b
    qap = a + 1
    qam = a - 1
    c = 1.0
    d = 1 - qab * x / qap
    if abs(d) < 1e-30:
        d = 1e-30
    d = 1 / d
    h = d
    for m in range(1, 201):
        m2 = 2 * m
        aa = m * (b - m) * x / ((qam + m2) * (a + m2))
        d = 1 + aa * d
        if abs(d) < 1e-30:
            d = 1e-30
        c = 1 + aa / c
        if abs(c) < 1e-30:
            c = 1e-30
        d = 1 / d
        h *= d * c
        aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2))
        d = 1 + aa * d
        if abs(d) < 1e-30:
            d = 1e-30
        c = 1 + aa / c
        if abs(c) < 1e-30:
            c = 1e-30
        d = 1 / d
        delta = d * c
        h *= delta
        if abs(delta - 1) < 3e-14:
            break
    return h


def regularized_beta(x, a, b):
    if x <= 0:
        return 0
    if x >= 1:
        return 1
    ln_bt = log_gamma(a + b) - log_gamma(a) - log_gamma(b) + a * math.log(x) + b * math.log(1 - x)
    if not math.isfinite(ln_bt):
        return 0 if x < (a + 1) / (a + b + 2) else 1
    bt = math.exp(ln_bt)
    if x < (a + 1) / (a + b + 2):
        return bt * betacf(a, b, x) / a
    return 1 - bt * betacf(b, a, 1 - x) / b


def student_p(t, df):
    if not finite(t) or not (df > 0):
        return None
    at = abs(t)
    if at == 0:
        return 1
    x = df / (df + at * at)
    p = regularized_beta(x, df / 2, 0.5)
    if not finite(p):
        return None
    return min(1, max(0, p))


def cents(price):
    return js_round(price * 100)


def distinct_count(rows):
    return len({cents(row["price"]) for row in rows})


def quantile(sorted_values, q):
    if not sorted_values:
        return None
    pos = (len(sorted_values) - 1) * q
    lo = math.floor(pos)
    hi = math.ceil(pos)
    if lo == hi:
        return sorted_values[lo]
    weight = pos - lo
    return sorted_values[lo] * (1 - weight) + sorted_values[hi] * weight


def sample_sd(values):
    n = len(values)
    if n < 2:
        return 0
    mean = sum(values) / n
    ss = sum((value - mean) ** 2 for value in values)
    return math.sqrt(ss / (n - 1))


def iqr_keep(rows):
    prices = sorted(row["price"] for row in rows)
    q1 = quantile(prices, 0.25)
    q3 = quantile(prices, 0.75)
    iqr = q3 - q1
    lo = q1 - 1.5 * iqr
    hi = q3 + 1.5 * iqr
    kept = [row for row in rows if lo <= row["price"] <= hi]
    if distinct_count(kept) < 3:
        return {"rows": rows, "dropped": 0, "reverted": len(kept) != len(rows)}
    return {"rows": kept, "dropped": len(rows) - len(kept), "reverted": False}


def ols(rows):
    n = len(rows)
    if n < 3:
        return None
    xs = []
    ys = []
    for row in rows:
        x = math.log(row["price"])
        y = math.log(row["qty"])
        if not math.isfinite(x) or not math.isfinite(y):
            return None
        xs.append(x)
        ys.append(y)
    mx = sum(xs) / n
    my = sum(ys) / n
    sxx = syy = sxy = 0
    for i in range(n):
        dx = xs[i] - mx
        dy = ys[i] - my
        sxx += dx * dx
        syy += dy * dy
        sxy += dx * dy
    if not (sxx > 1e-12):
        return None
    b = sxy / sxx
    a = my - b * mx
    sse = syy - b * sxy
    if sse < 0 and sse > -1e-8:
        sse = 0
    if not (sse >= 0):
        return None
    df = n - 2
    variance = sse / df
    se = math.sqrt(variance / sxx)
    if not math.isfinite(se):
        return None
    if se == 0:
        t = 0 if b == 0 else float("inf")
        p = 1 if b == 0 else 0
    else:
        t = b / se
        p = student_p(t, df)
    if p is None:
        return None
    if syy <= 1e-12:
        r2 = 1 if sse <= 1e-8 else 0
    else:
        r2 = 1 - sse / syy
    if not math.isfinite(r2):
        return None
    return {"a": a, "b": b, "se": se, "t": t, "p": p, "r2": r2, "n": n}


def round_price(price, list_price):
    step = 5 if list_price >= 100 else 1
    return js_round(price / step) * step


def margin_at(price, cost, share):
    if not (price > 0):
        return None
    return (price * (1 - share) - cost) / price


def optimal_price(b, cost, share):
    return (b / ((b + 1) * (1 - share))) * cost


def describe(rows):
    prices = sorted(row["price"] for row in rows)
    qty = sum(row["qty"] for row in rows)
    realized = sum(row["price"] * row["qty"] for row in rows) / qty if qty > 0 else None
    return {
        "priceMin": prices[0],
        "priceMedian": quantile(prices, 0.5),
        "priceMax": prices[-1],
        "priceSd": sample_sd(prices),
        "realizedPrice": realized,
        "n": len(rows),
        "distinctPrices": distinct_count(rows),
    }


def sales_word(n):
    return "1 sale" if n == 1 else str(n) + " sales"


def price_word(n):
    return "1 price" if n == 1 else str(n) + " prices"


def sentences(reason, n, distinct):
    if reason == "ok":
        return "Based on how many you sold when the price changed, across " + sales_word(n) + " at " + price_word(distinct) + ". Your minimum margin still applies."
    if reason == "thin":
        return "This file doesn’t have enough price changes to see how sales reacted. The suggestion uses your overhead and margin settings."
    if reason == "inelastic":
        return "A lower price doesn’t look more profitable from these sales. The suggestion uses your overhead and margin settings."
    if reason == "margin":
        return "A price based on these sales would break your margin settings, so this keeps your current suggestion."
    return "The price changes in this file don’t show a clear pattern. The suggestion uses your overhead and margin settings."


def evaluate(opt):
    opt = opt or {}
    rows_in = opt.get("rows") if isinstance(opt.get("rows"), list) else []
    cost = js_number(opt.get("cost"))
    list_price = js_number(opt.get("listPrice"))
    share = js_number(opt.get("overheadShare"))
    minimum = js_number(opt.get("minMargin"))
    product_revenue = js_number(opt.get("productRevenue"))
    total_revenue = js_number(opt.get("totalRevenue"))
    revenue_share = product_revenue / total_revenue if total_revenue > 0 and finite(product_revenue) else None

    returns_dropped = 0
    kept = []
    for raw in rows_in:
        raw = raw or {}
        price = js_number(raw.get("price"))
        qty = js_number(raw.get("qty"))
        if not finite(price) or not finite(qty):
            continue
        if qty <= 0:
            returns_dropped += 1
            continue
        if not (price > 0):
            continue
        kept.append({"price": price, "qty": qty})

    listed = list_price if finite(list_price) else None
    if not kept:
        return {
            "accepted": False,
            "price": None,
            "reason": "thin",
            "sentence": sentences("thin", 0, 0),
            "returnsDropped": returns_dropped,
            "n": 0,
            "distinctPrices": 0,
            "iqrReverted": False,
            "iqrDropped": 0,
            "b": None,
            "se": None,
            "t": None,
            "p": None,
            "r2": None,
            "priceMin": None,
            "priceMedian": None,
            "priceMax": None,
            "priceSd": None,
            "realizedPrice": None,
            "listPrice": listed,
            "revenueShare": revenue_share,
        }

    trimmed = iqr_keep(kept)
    used = trimmed["rows"]
    desc = describe(used)
    fit = ols(used) if len(used) >= 3 else None

    def result(reason, price):
        return {
            "accepted": reason == "ok",
            "price": price,
            "reason": reason,
            "sentence": sentences(reason, desc["n"], desc["distinctPrices"]),
            "returnsDropped": returns_dropped,
            "n": desc["n"],
            "distinctPrices": desc["distinctPrices"],
            "iqrReverted": trimmed["reverted"],
            "iqrDropped": trimmed["dropped"],
            "b": fit["b"] if fit else None,
            "se": fit["se"] if fit else None,
            "t": fit["t"] if fit else None,
            "p": fit["p"] if fit else None,
            "r2": fit["r2"] if fit else None,
            "priceMin": desc["priceMin"],
            "priceMedian": desc["priceMedian"],
            "priceMax": desc["priceMax"],
            "priceSd": desc["priceSd"],
            "realizedPrice": desc["realizedPrice"],
            "listPrice": listed,
            "revenueShare": revenue_share,
        }

    if desc["n"] < 8 or desc["distinctPrices"] < 3:
        return result("thin", None)
    if not fit or fit["p"] is None or not finite(fit["se"]) or not (fit["p"] <= 0.05):
        return result("no-pattern", None)
    if not (fit["b"] < -1):
        return result("inelastic", None)
    if not (share >= 0 and share < 1) or not (cost > 0) or not (list_price > 0) or not finite(minimum) or minimum < 0 or minimum >= 1:
        return result("unstable", None)

    raw = optimal_price(fit["b"], cost, share)
    if not finite(raw) or not (raw > cost) or not (raw <= list_price * 3):
        return result("unstable", None)
    raw_margin = margin_at(raw, cost, share)
    if not (raw_margin + 1e-9 >= minimum):
        return result("margin", None)

    rounded = round_price(raw, list_price)
    if not finite(rounded) or not (rounded > cost) or not (rounded <= list_price * 3):
        return result("unstable", None)
    rounded_margin = margin_at(rounded, cost, share)
    if not (rounded_margin + 1e-9 >= minimum):
        return result("margin", None)
    return result("ok", rounded)


def scrub(value):
    if isinstance(value, float) and not math.isfinite(value):
        return None
    if isinstance(value, dict):
        return {key: scrub(item) for key, item in value.items()}
    if isinstance(value, list):
        return [scrub(item) for item in value]
    return value


def main():
    raw = json.load(sys.stdin)
    if not isinstance(raw, dict):
        raw = {}
    op = raw.get("op")
    if op == "clean":
        out = cleaner.clean(raw.get("text") or "")
    elif op == "plan":
        out = plan_price(raw)
    elif op == "check":
        out = evaluate(raw)
    elif op == "order":
        out = {"qty": order_qty(raw.get("plan"))}
    else:
        out = {"error": "Send op clean, plan, check, or order."}
    json.dump(scrub(out), sys.stdout)


if __name__ == "__main__":
    main()
