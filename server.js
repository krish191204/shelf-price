require("dotenv").config();
const express = require("express");
const crypto = require("crypto");
const path = require("path");
const { spawn } = require("child_process");
const { MongoClient } = require("mongodb");

const cfg = require("./config");
const URI = cfg.MONGODB_URI || process.env.MONGODB_URI;

const CAT = ["SKU","Product_Name","Category","Color","Size","Unit_Cost","Retail_Price"];
const SALES = ["Order_ID","Sale_Date","SKU","Qty_Sold","Unit_Price","Discount","Status"];
const clean = (rows, cols) => rows.slice(0, 200000).map(r => Object.fromEntries(cols.map(c => [c, String(r && r[c] != null ? r[c] : "").slice(0, 200)])));
const scrypt = (pw, salt) => new Promise((res, rej) => crypto.scrypt(pw, salt, 64, (e, k) => e ? rej(e) : res(k.toString("hex"))));
const keyOf = n => String(n || "").trim().toLowerCase();
function runClean(text) {
  return new Promise((resolve, reject) => {
    const child = spawn("python3", [path.join(__dirname, "python", "clean.py")]);
    let out = "", err = "", settled = false;
    const fail = e => { if (settled) return; settled = true; clearTimeout(timer); reject(e); };
    const ok = v => { if (settled) return; settled = true; clearTimeout(timer); resolve(v); };
    const timer = setTimeout(() => { child.kill(); fail(new Error("timeout")); }, 8000);
    child.stdout.on("data", d => { out += d; });
    child.stderr.on("data", d => { err += d; });
    child.on("error", fail);
    child.on("close", code => {
      if (code !== 0) return fail(new Error(err || "clean failed"));
      try { ok(JSON.parse(out)); } catch (e) { fail(e); }
    });
    child.stdin.write(JSON.stringify({ text: String(text || "") }));
    child.stdin.end();
  });
}
function takeAudit(a) {
  if (!a || typeof a !== "object") return null;
  const notes = (Array.isArray(a.notes) ? a.notes : []).slice(0, 500).map(n => ({
    stage: String(n && n.stage || "").slice(0, 40),
    row: Number.isFinite(+n.row) ? +n.row : null,
    code: String(n && n.code || "").slice(0, 40),
    detail: String(n && n.detail || "").slice(0, 200)
  }));
  const columns = {};
  if (a.columns && typeof a.columns === "object") {
    for (const [k, v] of Object.entries(a.columns).slice(0, 50)) columns[String(k).slice(0, 80)] = String(v).slice(0, 40);
  }
  const byCode = {};
  const src = a.dropped && a.dropped.byCode;
  if (src && typeof src === "object") {
    for (const [k, v] of Object.entries(src)) byCode[String(k).slice(0, 40)] = Number(v) || 0;
  }
  return { notes, columns, dropped: { total: notes.length, byCode } };
}

function memoryCollection() {
  const docs = [];
  const same = (doc, q) => Object.entries(q || {}).every(([k, v]) => doc[k] === v);
  const view = (doc, proj) => {
    const out = { ...doc };
    if (proj) for (const k of Object.keys(proj)) if (proj[k] === 0) delete out[k];
    return out;
  };
  return {
    createIndex: async () => {},
    insertOne: async doc => { docs.push({ ...doc }); },
    insertMany: async arr => { for (const doc of arr) docs.push({ ...doc }); },
    findOne: async q => { const doc = docs.find(d => same(d, q)); return doc ? { ...doc } : null; },
    deleteOne: async q => { const i = docs.findIndex(d => same(d, q)); if (i >= 0) docs.splice(i, 1); },
    deleteMany: async q => { for (let i = docs.length - 1; i >= 0; i--) if (same(docs[i], q)) docs.splice(i, 1); },
    updateOne: async (q, upd) => { const doc = docs.find(d => same(d, q)); if (doc && upd.$set) Object.assign(doc, upd.$set); },
    find: (q, opts) => ({ toArray: async () => docs.filter(d => same(d, q)).map(d => view(d, opts && opts.projection)) })
  };
}

const app = express();
let shops, sessions, products, sales, audits, memory = false;
let booted = null;
function boot() {
  if (booted) return booted;
  booted = (async () => {
    try {
      if (!URI) throw new Error("MONGODB_URI is empty");
      const client = await MongoClient.connect(URI, { serverSelectionTimeoutMS: 8000 });
      const db = client.db(cfg.DB_NAME || process.env.DB_NAME || "shelfprice");
      shops = db.collection("shops");
      sessions = db.collection("sessions");
      products = db.collection("products");
      sales = db.collection("sales");
      audits = db.collection("audits");
    } catch (e) {
      memory = true;
      shops = memoryCollection();
      sessions = memoryCollection();
      products = memoryCollection();
      sales = memoryCollection();
      audits = memoryCollection();
      console.error("MongoDB did not connect (" + e.message + "). The site is open anyway. Accounts and uploads stay in memory until this server stops.");
    }
    await shops.createIndex({ key: 1 }, { unique: true });
    await sessions.createIndex({ createdAt: 1 }, { expireAfterSeconds: 7 * 86400 });
    await sessions.createIndex({ token: 1 });
    await products.createIndex({ shopKey: 1 });
    await sales.createIndex({ shopKey: 1 });
    await audits.createIndex({ shopKey: 1 });
  })();
  return booted;
}
app.use((req, res, next) => { boot().then(() => next()).catch(e => { console.error(e); res.status(500).json({ error: "Server error" }); }); });
  app.use(express.json({ limit: "30mb" }));
  app.use(express.static(__dirname + "/public"));
  app.get("/api/status", (req, res) => res.json({ storage: memory ? "memory" : "mongodb" }));

  const wrap = fn => (req, res) => fn(req, res).catch(e => { console.error(e); res.status(500).json({ error: "Server error" }); });
  const shopOut = s => ({ name: s.name, set: s.settings || null });
  const newSession = async key => { const token = crypto.randomBytes(32).toString("hex"); await sessions.insertOne({ token, key, createdAt: new Date() }); return token; };
  const auth = async (req, res, next) => {
    const t = (req.headers.authorization || "").replace("Bearer ", "");
    const s = t && await sessions.findOne({ token: t });
    if (!s) return res.status(401).json({ error: "Please log in again." });
    req.key = s.key; req.token = t; next();
  };

  app.post("/api/signup", wrap(async (req, res) => {
    const { shop, password } = req.body || {}, key = keyOf(shop);
    if (!key || typeof password !== "string" || password.length < 6) return res.status(400).json({ error: "Enter a shop name and a password of at least 6 characters." });
    if (await shops.findOne({ key })) return res.status(409).json({ error: "That shop name is already taken. Try logging in." });
    const salt = crypto.randomBytes(16).toString("hex");
    const doc = { key, name: String(shop).trim().slice(0, 80), salt, hash: await scrypt(password, salt), settings: null, createdAt: new Date() };
    await shops.insertOne(doc);
    res.json({ token: await newSession(key), shop: shopOut(doc) });
  }));

  app.post("/api/login", wrap(async (req, res) => {
    const { shop, password } = req.body || {}, s = await shops.findOne({ key: keyOf(shop) });
    if (!s || typeof password !== "string" || await scrypt(password, s.salt) !== s.hash) return res.status(401).json({ error: "Shop name or password is wrong." });
    res.json({ token: await newSession(s.key), shop: shopOut(s) });
  }));

  app.post("/api/logout", auth, wrap(async (req, res) => { await sessions.deleteOne({ token: req.token }); res.json({ ok: true }); }));

  app.get("/api/me", auth, wrap(async (req, res) => res.json({ shop: shopOut(await shops.findOne({ key: req.key })) })));

  app.put("/api/settings", auth, wrap(async (req, res) => {
    const { oc, tg, min } = req.body || {}, n = v => (Number.isFinite(+v) && +v >= 0 ? +v : null);
    if (n(oc) === null || n(tg) === null || n(min) === null || tg >= 100 || min >= 100) return res.status(400).json({ error: "Invalid settings." });
    await shops.updateOne({ key: req.key }, { $set: { settings: { oc: +oc, tg: +tg, min: +min } } });
    res.json({ ok: true });
  }));

  app.post("/api/clean", auth, wrap(async (req, res) => {
    const text = req.body && req.body.text;
    if (typeof text !== "string") return res.status(400).json({ error: "Send the file text." });
    try { res.json(await runClean(text)); }
    catch (e) { res.status(503).json({ error: "Cleaner unavailable" }); }
  }));

  app.put("/api/data", auth, wrap(async (req, res) => {
    const { cat, sales: sl, audit } = req.body || {};
    if (!Array.isArray(cat) || !Array.isArray(sl)) return res.status(400).json({ error: "Send both the catalog and the sales log." });
    const now = new Date(), shopKey = req.key;
    await Promise.all([products.deleteMany({ shopKey }), sales.deleteMany({ shopKey }), audits.deleteMany({ shopKey })]);
    const kept = takeAudit(audit);
    if (kept) await audits.insertOne({ shopKey, uploadedAt: now, ...kept });
    const c = clean(cat, CAT).map(r => ({ ...r, shopKey, uploadedAt: now }));
    const s = clean(sl, SALES).map(r => ({ ...r, shopKey, uploadedAt: now }));
    if (c.length) await products.insertMany(c);
    for (let i = 0; i < s.length; i += 10000) await sales.insertMany(s.slice(i, i + 10000));
    res.json({ ok: true, products: c.length, sales: s.length });
  }));

  app.get("/api/data", auth, wrap(async (req, res) => {
    const proj = { projection: { _id: 0, shopKey: 0, uploadedAt: 0 } };
    res.json({ cat: await products.find({ shopKey: req.key }, proj).toArray(), sales: await sales.find({ shopKey: req.key }, proj).toArray() });
  }));

if (!process.env.VERCEL) {
  const port = cfg.PORT || process.env.PORT || 3000;
  boot().then(() => app.listen(port, () => console.log("Shelf Price running at http://localhost:" + port))).catch(e => { console.error("Could not start:", e.message); process.exit(1); });
}
module.exports = app;
