#!/usr/bin/env python3
"""Turn one shop CSV into the catalog or sales rows the page already uses.

JSON in on stdin: {"text": "..."}
JSON out: {"kind": "cat"|"sales"|null, "rows": [...], "audit": {...}}
"""

import json
import re
import sys

CAT_FIELDS = ["SKU", "Product_Name", "Category", "Color", "Size", "Unit_Cost", "Retail_Price"]
SALES_FIELDS = ["Order_ID", "Sale_Date", "SKU", "Qty_Sold", "Unit_Price", "Discount", "Status"]

CAT_ALIAS = {
    "sku": "SKU",
    "product name": "Product_Name",
    "product": "Product_Name",
    "name": "Product_Name",
    "category": "Category",
    "color": "Color",
    "colour": "Color",
    "size": "Size",
    "unit cost": "Unit_Cost",
    "cost": "Unit_Cost",
    "retail price": "Retail_Price",
    "price": "Retail_Price",
    "rrp": "Retail_Price",
}
SALES_ALIAS = {
    "order id": "Order_ID",
    "order": "Order_ID",
    "sale date": "Sale_Date",
    "date": "Sale_Date",
    "sku": "SKU",
    "qty sold": "Qty_Sold",
    "qty": "Qty_Sold",
    "quantity": "Qty_Sold",
    "unit price": "Unit_Price",
    "price": "Unit_Price",
    "discount": "Discount",
    "status": "Status",
}

TOTAL = re.compile(r"^\s*(grand\s*|sub\s*)?totals?\b", re.I)
NUMBER = re.compile(r"-?\d+(?:\.\d+)?")


def norm(value):
    return re.sub(r"[^a-z0-9]+", " ", str(value or "").strip().lower()).strip()


def parse_csv(text):
    rows = []
    row = []
    field = []
    quoted = False
    s = str(text or "").lstrip("\ufeff")
    i = 0
    n = len(s)

    def push_field():
        row.append("".join(field))
        field.clear()

    def push_row():
        if any(cell.strip() for cell in row):
            rows.append(row[:])
        row.clear()

    while i < n:
        c = s[i]
        if quoted:
            if c == '"':
                if i + 1 < n and s[i + 1] == '"':
                    field.append('"')
                    i += 1
                else:
                    quoted = False
            else:
                field.append(c)
        elif c == '"':
            quoted = True
        elif c == ",":
            push_field()
        elif c == "\n" or c == "\r":
            if c == "\r" and i + 1 < n and s[i + 1] == "\n":
                i += 1
            push_field()
            push_row()
        else:
            field.append(c)
        i += 1
    push_field()
    push_row()
    return rows


def parse_num(raw):
    s = str(raw or "").strip().replace(",", "")
    s = re.sub(r"[$£€]", "", s).strip()
    if NUMBER.fullmatch(s):
        return s
    return None


def map_header(cells, aliases):
    mapping = {}
    labels = {}
    for i, cell in enumerate(cells):
        key = aliases.get(norm(cell))
        if key and key not in mapping:
            mapping[key] = i
            labels[str(cell).strip()] = key
    return mapping, labels


def choose_header(grid):
    best = None
    for index, cells in enumerate(grid):
        sales_map, sales_labels = map_header(cells, SALES_ALIAS)
        cat_map, cat_labels = map_header(cells, CAT_ALIAS)
        choices = []
        if "SKU" in sales_map and "Qty_Sold" in sales_map:
            choices.append(("sales", len(sales_map), sales_map, sales_labels))
        if "SKU" in cat_map and "Unit_Cost" in cat_map and "Retail_Price" in cat_map:
            choices.append(("cat", len(cat_map), cat_map, cat_labels))
        if not choices:
            continue
        kind, score, mapping, labels = max(choices, key=lambda item: (item[1], item[0] == "sales"))
        candidate = (score, index, kind, mapping, labels)
        if best is None or candidate[0] > best[0]:
            best = candidate
    return best


def cell(cells, mapping, field):
    i = mapping.get(field)
    if i is None or i >= len(cells):
        return ""
    return str(cells[i]).strip()


def is_total(cells, sku):
    if TOTAL.search(sku or ""):
        return True
    return any(TOTAL.search(str(c)) for c in cells)


def blank(kind, data):
    if kind == "cat":
        return not data["SKU"] and not data["Product_Name"]
    return not data["SKU"]


def numbers_ok(kind, data):
    if kind == "cat":
        cost = parse_num(data["Unit_Cost"])
        price = parse_num(data["Retail_Price"])
        if cost is None or price is None:
            return None
        data["Unit_Cost"] = cost
        data["Retail_Price"] = price
        return data
    qty = parse_num(data["Qty_Sold"])
    price = parse_num(data["Unit_Price"])
    if qty is None or price is None:
        return None
    discount = data["Discount"]
    if str(discount).strip() == "":
        discount = "0"
    else:
        discount = parse_num(discount)
        if discount is None:
            return None
    data["Qty_Sold"] = qty
    data["Unit_Price"] = price
    data["Discount"] = discount
    return data


def note(row_number, code, detail):
    return {"stage": "clean", "row": row_number, "code": code, "detail": detail}


def clean(text):
    grid = parse_csv(text)
    chosen = choose_header(grid)
    audit = {"notes": [], "columns": {}, "dropped": {"total": 0, "byCode": {}}}
    if not chosen:
        return {"kind": None, "rows": [], "audit": audit}
    score, header_index, kind, mapping, labels = chosen
    fields = CAT_FIELDS if kind == "cat" else SALES_FIELDS
    audit["columns"] = labels
    kept = []
    for offset, cells in enumerate(grid[header_index + 1:]):
        row_number = header_index + offset + 2
        data = {field: cell(cells, mapping, field) for field in fields}
        sku = data["SKU"]
        if is_total(cells, sku):
            audit["notes"].append(note(row_number, "total", "Total row"))
            continue
        if blank(kind, data):
            audit["notes"].append(note(row_number, "blank", "Empty row"))
            continue
        numbered = numbers_ok(kind, data)
        if numbered is None:
            audit["notes"].append(note(row_number, "bad-number", "Price or quantity is not a number"))
            continue
        kept.append({"n": row_number, "data": numbered})

    if kind == "cat":
        folded = []
        by_sku = {}
        for item in kept:
            sku = item["data"]["SKU"]
            prev = by_sku.get(sku)
            if prev is not None:
                same = prev["data"]["Unit_Cost"] == item["data"]["Unit_Cost"] and prev["data"]["Retail_Price"] == item["data"]["Retail_Price"]
                if not same:
                    audit["notes"].append(note(prev["n"], "duplicate", "Repeated SKU with a different cost or price; kept the later row"))
                folded = [row for row in folded if row["data"]["SKU"] != sku]
            by_sku[sku] = item
            folded.append(item)
        kept = folded

    by_code = {}
    for item in audit["notes"]:
        by_code[item["code"]] = by_code.get(item["code"], 0) + 1
    audit["dropped"] = {"total": len(audit["notes"]), "byCode": by_code}
    return {"kind": kind, "rows": [item["data"] for item in kept], "audit": audit}


def main():
    raw = json.load(sys.stdin)
    text = raw.get("text") if isinstance(raw, dict) else ""
    json.dump(clean(text or ""), sys.stdout)


if __name__ == "__main__":
    main()
