# Shelf Price

Live site: https://shelf-price-hl9vha6i1-krish191204s-projects.vercel.app

Shelf Price is a single-shop pricing desk for clothing. A shop signs in, answers three questions about overhead and margin, uploads a catalog and a sales log, and gets a ranked table plus one suggested price per product.

The program is one Node process. The browser is one page. Pricing is two separate calculations that are not allowed to overwrite each other.

## Shape

```
browser  public/index.html + public/stats.js
            |  static files, JSON under /api
            v
server   server.js          Express
            |
            +-- MongoDB database "shelfprice"     when Atlas accepts the connection
            +-- in-memory collections             when that connection fails
```

| File | Role |
| --- | --- |
| `server.js` | HTTP, passwords, sessions, and storage. No pricing math. |
| `public/index.html` | The whole screen, the rank table, restock quantities, and the spreadsheet. |
| `public/advice.js` | The price to charge for one size. |
| `public/report.js` | The formatted workbook. |
| `public/stats.js` | The fitted slope, used only when the sales file supports it. |
| `python/clean.py` | Turns an uploaded CSV into catalog or sales rows. |
| `config.js` | `MONGODB_URI`, `DB_NAME` (`shelfprice`), `PORT` (`3000`). The URI in this file wins over `MONGODB_URI` in the environment when the file value is non-empty. |

There is no build step and no front-end framework. ExcelJS is loaded from a CDN only when a spreadsheet is downloaded. Dependencies are Express 4, the MongoDB driver 6, ExcelJS 4 (for the workbook tests), and dotenv. Python 3 is used only to clean an upload.

## Startup

`npm start` runs `node server.js`.

1. The process exits immediately if `MONGODB_URI` is empty.
2. It tries `MongoClient.connect` with an 8 second server-selection timeout.
3. On success it uses database `shelfprice` and ensures indexes.
4. On failure it logs the error, builds in-memory collections with the same methods the routes use, and still calls `listen`. `GET /api/status` then returns `{ "storage": "memory" }`. A successful connection returns `{ "storage": "mongodb" }`.
5. Anything else thrown during startup prints `Could not start:` and exits.

Memory mode is process-local. Stopping the server drops those accounts and uploads. `/api/status` reports `memory` or `mongodb`.

Indexes, created on both backends (`createIndex` is a no-op in memory):

| Collection | Index |
| --- | --- |
| `shops` | unique `key` |
| `sessions` | `token`; `createdAt` expires after 7 days |
| `products` | `shopKey` |
| `sales` | `shopKey` |

## HTTP

JSON bodies are accepted up to 30mb. `public/` is served as static files, so `/`, `/index.html`, and `/stats.js` never touch the database.

| Method | Path | Auth | What it does |
| --- | --- | --- | --- |
| `GET` | `/api/status` | no | `memory` or `mongodb` |
| `POST` | `/api/signup` | no | Create a shop and a session |
| `POST` | `/api/login` | no | Check the password and open a session |
| `POST` | `/api/logout` | yes | Delete that session |
| `GET` | `/api/me` | yes | Shop name and settings |
| `PUT` | `/api/settings` | yes | Replace `oc`, `tg`, `min` |
| `PUT` | `/api/data` | yes | Replace that shop's catalog and sales |
| `GET` | `/api/data` | yes | Read them back |

Authenticated routes read `Authorization: Bearer <token>`. A missing or unknown token is `401`. A thrown handler is `500` with `{ "error": "Server error" }`.

## Accounts

The shop name is the account. The stored key is the name trimmed and lowercased, so `Check Shop` and `check shop` are the same shop. The display name keeps its original capitals and is cut at 80 characters.

Signup requires a non-empty key and a password of at least 6 characters. A taken key is `409`. The server draws a 16-byte salt and stores `scrypt` output as hex. The password string is not stored. Login recomputes scrypt and compares the hex. The page contains a SHA-256 `hash()` helper; nothing calls it.

A session token is 32 random bytes, hex encoded. The browser keeps it in `sessionStorage` under `sp_tok` and sends it on later requests. Logout deletes that one document. The TTL index removes sessions 7 days after `createdAt`.

The API never returns `salt` or `hash`. A shop payload is `{ name, set }`, and `set` is the settings object or `null`.

## Stored rows

`shops` holds `key`, `name`, `salt`, `hash`, `settings`, and `createdAt`. Settings are only three numbers: `oc` (overhead dollars), `tg` (target margin percent), `min` (lowest accepted margin percent). Each must be a finite number ≥ 0, and both percentages must be below 100. The overhead *share* used in pricing is not stored. The page computes it as overhead dollars divided by net sales.

`PUT /api/data` deletes that shop's `products` and `sales`, then inserts the new file. Another shop's rows are left alone. Before insert, `clean()` keeps at most 200,000 rows, keeps only the known columns, stringifies every cell, and cuts each cell at 200 characters. Catalog columns are `SKU`, `Product_Name`, `Category`, `Color`, `Size`, `Unit_Cost`, `Retail_Price`. Sales columns are `Order_ID`, `Sale_Date`, `SKU`, `Qty_Sold`, `Unit_Price`, `Discount`, `Status`. Each stored row also gets `shopKey` and `uploadedAt`. Sales are inserted in batches of 10,000. `GET /api/data` strips `_id`, `shopKey`, and `uploadedAt`, so the page sees the same shape it uploaded.

Numbers are strings in the database. The page parses them.

## The screen

`public/index.html` is one document: layout, then one script. Four sections share the page, and `show()` hides the other three.

1. **Log in / Sign up.** Shop name and password. Sign up also asks for a confirmation.
2. **Setup.** Three questions, one at a time: overhead dollars, target margin, lowest margin. The lowest margin cannot exceed the target. Saving calls `PUT /api/settings` and moves to upload. Defaults before a save are overhead `0`, target `55`, minimum `35`.
3. **Upload.** Both CSV files in one picker. The button stays disabled until a catalog and a sales log are both recognised.
4. **Dashboard.** Summary, the three settings (edited in place), the open product, and the rank table.

On load, a saved token calls `GET /api/me`. With settings and both files already stored, the dashboard opens. Without settings, setup opens. Without files, upload opens.

Editing a dashboard number updates the table immediately and writes settings after a 400ms pause. The overhead share `S.oh` is recalculated on every render from the current overhead dollars and the current net sales. It is not one of the saved fields.

## CSV

On upload, the browser sends the file text to `POST /api/clean`. `python/clean.py` reads it. The header can sit under a title line. A short fixed list maps ordinary names onto the fields above: `cost` and `unit cost` to `Unit_Cost`, `price` and `rrp` to `Retail_Price`, `qty` and `quantity` to `Qty_Sold`, plus `name`, `colour`, `date`, `order`, `discount`, and `status`. A row is dropped only as `total`, `blank`, `bad-number`, or, in the catalog, `duplicate`. A repeated catalog SKU keeps the later row. Repeated sales of the same SKU stay. The reasons are stored in `audits` and are not returned by `GET /api/data`.

If that script is missing, the page falls back to `parseCSV`. That fallback strips a leading BOM, understands quotes, and finds a header only when a cell is exactly `SKU` or `Order_ID`. `kind()` then labels a sales log by `Qty_Sold` and `SKU`, and a catalog by `Retail_Price`, `Unit_Cost`, and `SKU`.

Upload sends the parsed rows to `PUT /api/data` and, on success, renders from the rows still in memory. A later visit reloads them through `GET /api/data`.

## Two price calculations

The rank table and the product detail answer different questions. They read the same upload and the same three settings. They do not share a result.

The table label is lane A: `analyse()`, `marginAt()`, `bestDiscount()`, and `verdict()` in `public/index.html`. Those four functions are copied into `test/fixtures/frozen-pricing.json`. `test/legacy-pricing.test.js` fails if their source changes, and it fails if `ShelfStats` appears inside them. `render()` prints `v.st[0]` from `verdict()` and does not call `ShelfStats`.

The detail price is lane B: `ShelfStats.evaluate` in `public/stats.js`. It can replace the number in the open product. It cannot change the table label, the rank, or the spreadsheet columns that already existed.

### Lane A, the table

`num()` keeps digits, a dot, and a leading minus, and treats anything else as 0.

Catalog rows are skipped when the SKU is empty, the SKU matches `/total/i`, or the retail price is not positive. A repeated SKU keeps the later row.

A sale is kept when its SKU is in that catalog and the status is `completed`. A blank status counts as completed. Pending, returned, and cancelled rows are ignored. A negative quantity still changes units and revenue. `Discount` is subtracted once for the row, not once per unit. Revenue for a row is `quantity × (unit price, or the catalog price if the unit price is missing) − discount`.

Variants collapse by `Product_Name`, or by SKU when the name is empty. Units and revenue are summed. Cost and list price are an equal-weight average, one vote per SKU, including sizes that sold nothing. Category comes from the first variant seen. Products sort by units, then by revenue.

Overhead share `r` is `S.oh / 100`, and `S.oh` is `overhead dollars / net sales × 100` (0 when net sales are 0). Margin at a price is `(price × (1 − r) − cost) / price`.

`verdict()` checks in this order:

1. **Margin too low.** Margin at the list price is under `min`. The advice is to raise the price to the smallest $5 step that clears the floor, when that floor is computable.
2. **Selling slowly.** More than one product, and this one sold no more than 70% of the median product's units. The advice is the cheapest price, stepped at $5 when the list price is at least $100 and $1 otherwise, that still keeps `min`. If the list price is already on that floor, the label says so and does not invent a cut.
3. **Margin high.** Margin is more than 5 points above `tg`. `bestDiscount()` tries 5, 10, 15, 20, 25, and 30 percent off. Each 1% price cut is assumed to bring `ELAST` (2) percent more units. A cut is kept only when the stepped price is lower, the margin still clears `min`, and total profit rises. The best of those is the suggestion. If none qualifies, the label stays "Margin high" and the advice is to keep the price.
4. **Healthy margin.** None of the above.

### Lane B, the open product

`productSales(name)` rebuilds the catalog with the same last-SKU-wins rule, maps each SKU to a product name, and collects sales whose SKU maps to the opened product. The status rule matches lane A. The regression does not use the catalog price as a stand-in. It uses `Unit_Price` and `Qty_Sold` from those rows. Cost and list price passed into the check are the averaged `p.cost` and `p.price` from lane A.

Inside `evaluate`:

- Rows with a non-numeric price or quantity are ignored.
- Quantity ≤ 0 is counted as `returnsDropped` and left out of the fit. A non-positive price is dropped and not counted as a return.
- Prices outside the 1.5 × IQR fence are dropped, unless that would leave fewer than 3 distinct prices rounded to the cent. In that case the untrimmed series is kept and `iqrReverted` is true only when rows would actually have been removed.
- The fit is ordinary least squares of `ln(quantity)` on `ln(price)`: slope `b`, intercept `a`, standard error, t statistic, two-tailed p-value, and R². The p-value is a Student t tail through the regularized incomplete beta function. This is closed form in the browser. There is no Python process.

The candidate price, with overhead share `r`, is

```
cost × b / ((b + 1) × (1 − r))
```

With `r = 0` that is `cost × b / (b + 1)`.

It is shown only when every gate passes, in this order: at least 8 sales and 3 distinct cent-prices; a finite standard error and `p ≤ 0.05`; `b < −1`; `r` in `[0, 1)`, cost and list price positive, and minimum margin in `[0, 1)`; the raw price finite, above cost, and at most 3× list, with margin at least the minimum (tolerance `1e-9`); the same after rounding. Rounding uses the $5 / $1 step from lane A, based on the list price. A rounded price that breaks the minimum margin comes back as reason `margin` and price `null`.

| Reason | Shown price | Sentence, in short |
| --- | --- | --- |
| `ok` | the rounded price | How sales moved when the price moved, and the minimum margin still applies |
| `thin` | none | Not enough price changes in the file |
| `inelastic` | none | A lower price does not look more profitable |
| `margin` | none | The sales-based price would break the margin settings |
| `no-pattern` or `unstable` | none | The price changes do not show a clear pattern |

`detail()` then picks one number. If the check is accepted, the large figure is the checked price and the sentence is the check's sentence. The lane A advice is not repeated. Otherwise the figure is lane A's discount price or slow-seller price when one exists, followed by lane A's advice and the check's sentence. If any returns were dropped, the page adds "Returns were left out of this check."

"How this price was checked" is a closed disclosure. It lists the sample (sales used, distinct prices, low, typical, high, spread, realized price, catalog price, revenue share) and the fit (`b`, standard error, p-value, R²). The fixed 2% demand guess is mentioned there only when lane A suggested a discount at least $0.50 away from the checked price.

## Spreadsheet

Download builds an `.xlsx` in the browser. Sheets, in order:

1. **Summary.** Shop, the dates in the file, the three settings, and how many units to order.
2. **Prices.** Every size: the price to charge, the order quantity, and the sentence from the product page.
3. **Restock.** The same order list, largest first, with a total.
4. **Products.** The original columns, including the lane A label. Those headers are fixed by `test/page.test.js`. The suggested price and the order follow the Prices sheet.
5. **By size and color.** One row per SKU, including the price to charge and the order.
6. **Price check.** One row per product: the sample, the fit, and the note. An empty checked price means the gates did not pass.

## Tests

`npm test` runs `node --test`.

| File | What it locks |
| --- | --- |
| `test/legacy-pricing.test.js` | The four lane A functions, byte for byte, against `test/fixtures/frozen-pricing.json` |
| `test/page.test.js` | `stats.js` is included, the disclosure and the Price check sheet exist, and `render()` still prints the lane A label |
| `test/advice.test.js` | The price to charge, including a floor the file cannot reach |
| `test/harbour.test.js` | A known catalog and sales file, and the price and order for each size |
| `test/report.test.js` | The workbook values and the header formatting |
| `test/clean.test.js` | The Python cleaner |
| `test/stats.test.js` | Known slope `b = −2`, overhead, IQR, a flat price, returns, a margin failure, a price above 3× list, and a few Student t probabilities |

`test/fixtures/catalog.csv` and `test/fixtures/sales.csv` are a two-product sample used by hand, not imported by the test runner.

## Run

1. Install Node.js LTS.
2. Put a `mongodb+srv://` connection string in `config.js` on `MONGODB_URI`. In Atlas, the cluster has to be awake and Network Access has to allow this computer.
3. From this folder, `npm install` then `npm start`.
4. Open http://localhost:3000.

If Atlas refuses the connection, the site still opens and `/api/status` reports `memory`. Signup then lasts until the process stops. Restart after Atlas is reachable; the process chooses storage only once, at startup.
