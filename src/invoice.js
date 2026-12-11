// Invoice tab API (proforma invoices for equipment and spare parts).
// Records live in the same KV namespace as orders, under "inv:r:<id>"; a short summary is kept in the key's
// metadata so the history list needs a single KV list call. Customers live under "inv:cust".
import { SIGN, ORIG } from "./inv-assets.js";

const J = (d, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const CUST0 = [
  { id: "senok", c: "LK", name: "SENOK TRADE COMBINE (PVT) LTD", addr: "No.03 R A De Mel Mawatha,  Colombo 05, Sri Lanka", attn: "Ms. Shashika Dias", tel: "Tel : +9411247 2800 / Mob: +94 760095619", email: "sparesimports@senoksl.com" },
  { id: "senok2", c: "LK", name: "SENOK TRADE COMBINE(PRIVATE) LIMITED.,", addr: "3 R A De mel Mawatha Colombo 5", attn: "Mr. Geethanga", tel: "009470710943", email: "geethangadesilva60@gmail.com" }];

export function invPinOk(req, env) {
  const got = req.headers.get("x-pin") || "", want = String(env.INVOICE_PIN || env.ORDERS_PIN || "");
  if (!want || got.length !== want.length) return false;
  let r = 0; for (let i = 0; i < got.length; i++) r |= got.charCodeAt(i) ^ want.charCodeAt(i);
  return r === 0;
}
const cut = (s, n) => String(s ?? "").slice(0, n);
const summary = r => ({ id: r.id, status: r.status === "issued" ? "issued" : "draft", updated: +r.updated || 0, by: r.by ?? null, editedBy: r.editedBy ?? null,
  mode: r.mode === "pt" ? "pt" : "eq", ref: cut(r.ref, 40), date: cut(r.date, 10), country: cut(r.country, 4), customer: cut(r.customer, 90), desc: cut(r.desc, 90),
  total: +r.total || 0, sales: r.sales ?? null, model: cut(r.model, 30) });
const png = b64 => new Response(Uint8Array.from(atob(b64), c => c.charCodeAt(0)), { headers: { "content-type": "image/png", "cache-control": "private, no-store" } });

export async function handleInvoice(req, env, url) {
  if (!env.ORDERS || !(env.INVOICE_PIN || env.ORDERS_PIN)) return J({ error: "not_configured" }, 503);
  if (!invPinOk(req, env)) { await new Promise(r => setTimeout(r, 400)); return J({ error: "pin" }, 401); }
  const p = url.pathname, KV = env.ORDERS;

  if (p === "/api/inv/asset/sign") return png(SIGN);
  if (p === "/api/inv/asset/orig") return png(ORIG);

  // History: summaries of every invoice (no full content) + customers.
  if (p === "/api/inv" && req.method === "GET") {
    const items = []; let cursor;
    do { const r = await KV.list({ prefix: "inv:r:", cursor }); for (const k of r.keys) if (k.metadata) items.push(k.metadata); cursor = r.list_complete ? null : r.cursor; } while (cursor);
    items.sort((a, b) => b.updated - a.updated);
    const cust = (await KV.get("inv:cust", "json")) || CUST0;
    return J({ items, cust });
  }

  if (p === "/api/inv/cust" && req.method === "PUT") {
    let body; try { body = await req.json() } catch { return J({ error: "bad_json" }, 400) }
    if (!Array.isArray(body.cust) || body.cust.length > 2000) return J({ error: "bad" }, 400);
    const cust = body.cust.filter(c => c && ID.test(String(c.id || ""))).map(c => ({ id: c.id, c: cut(c.c, 4), name: cut(c.name, 200), addr: cut(c.addr, 300), attn: cut(c.attn, 120), tel: cut(c.tel, 120), email: cut(c.email, 120) }));
    await KV.put("inv:cust", JSON.stringify(cust));
    return J({ ok: true, cust });
  }

  const m = p.match(/^\/api\/inv\/r\/([^/]+)$/);
  if (m) {
    const id = m[1]; if (!ID.test(id)) return J({ error: "bad_id" }, 400);
    const key = "inv:r:" + id;
    if (req.method === "GET") { const r = await KV.get(key, "json"); return r ? J(r) : J({ error: "not_found" }, 404); }
    if (req.method === "DELETE") { await KV.delete(key); return J({ ok: true }); }
    if (req.method === "PUT") {
      const txt = await req.text(); if (txt.length > 500000) return J({ error: "too_large" }, 413);
      let body; try { body = JSON.parse(txt) } catch { return J({ error: "bad_json" }, 400) }
      const rec = body && body.rec; if (!rec || rec.id !== id || typeof rec.state !== "object") return J({ error: "bad" }, 400);
      const old = await KV.get(key, "json");
      // Someone else saved after this client opened the invoice: refuse unless the client explicitly chose to overwrite.
      if (old && !body.force && (+old.updated || 0) > (+body.base || 0) && old.editedBy !== rec.editedBy) return J({ error: "conflict", current: summary(old) }, 409);
      const now = Date.now();
      const out = { ...rec, updated: now, by: old ? old.by : rec.by };
      await KV.put(key, JSON.stringify(out), { metadata: summary(out) });
      return J({ ok: true, rec: summary(out) });
    }
  }
  return J({ error: "not_found" }, 404);
}
