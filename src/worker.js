// Donghae site Worker: serves the static guide and a small PIN-protected API for the parts-order checklist.
// Orders that Claude adds live in src/orders.json (bundled, never served as a file); the warehouse ticks live in KV.
import INBOX from "./orders.json";
import { handleInvoice } from "./invoice.js";

const J = (d, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const ID = /^[A-Za-z0-9_-]{1,64}$/;

function pinOk(req, env) {
  const got = req.headers.get("x-pin") || "", want = String(env.ORDERS_PIN || "");
  if (!want || got.length !== want.length) return false;
  let r = 0; for (let i = 0; i < got.length; i++) r |= got.charCodeAt(i) ^ want.charCodeAt(i);
  return r === 0;
}
// Keep the warehouse ticks of an order already in KV; a brand-new order starts from the ticks given in the inbox.
const flagsFrom = (old, it, k) => {
  if (!old.items) return { a: !!it.a, p: !!it.p, s: !!it.s, loc: it.loc || "", locN: it.locN || "" };
  const used = old._used || (old._used = new Set());
  let j = old.items.findIndex((x, n) => !used.has(n) && x.pn === it.pn);
  if (j < 0 && !it.pn) j = k;
  const o = j >= 0 ? (used.add(j), old.items[j]) : {};
  return { a: !!(o.a || it.a), p: !!(o.p || it.p), s: !!(o.s || it.s), loc: o.loc || it.loc || "", locN: o.locN || it.locN || "" };
};

async function readAll(env) {
  const index = (await env.ORDERS.get("index", "json")) || { ids: [] };
  const inbox = (INBOX && INBOX.orders) || [];
  const ids = [...new Set([...inbox.map(o => o.id), ...index.ids])];
  const stored = await Promise.all(ids.map(id => env.ORDERS.get("o:" + id, "json")));
  const out = [];
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i], st = stored[i], ib = inbox.find(o => o.id === id);
    if (st && st.deleted) continue;
    if (ib && (!st || (ib.rev || 1) > (st.rev || 1))) {
      const base = st || {};
      const merged = { ...base, ...ib, track: base.track || ib.track || "", shipDate: base.shipDate || "", note: base.note || ib.note || "",
        items: (ib.items || []).map((it, k) => ({ pn: it.pn || "", name: it.name || "", spec: it.spec || "", qty: it.qty || "", dept: it.dept || "", ...flagsFrom(base, it, k) })) };
      delete base._used; delete merged._used;
      if (st) await env.ORDERS.put("o:" + id, JSON.stringify(merged));
      out.push({ id, ...merged });
    } else if (st) out.push({ id, ...st });
  }
  return out;
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(req);
    if (url.pathname === "/api/inv" || url.pathname.startsWith("/api/inv/")) return handleInvoice(req, env, url);
    if (!env.ORDERS || !env.ORDERS_PIN) return J({ error: "not_configured", kv: !!env.ORDERS, pin: !!env.ORDERS_PIN, vars: Object.keys(env).filter(k => k !== "ASSETS") }, 503);
    if (!pinOk(req, env)) { await new Promise(r => setTimeout(r, 400)); return J({ error: "pin" }, 401); }

    if (url.pathname === "/api/orders" && req.method === "GET") return J({ orders: await readAll(env) });

    // Bulk import from the 물품청구 export parsed in the browser: new vouchers are added,
    // existing ones only gain ticks (never lose them). Returns counts.
    if (url.pathname === "/api/import" && req.method === "POST") {
      const txt = await req.text();
      if (txt.length > 2000000) return J({ error: "too_large" }, 413);
      let body; try { body = JSON.parse(txt) } catch { return J({ error: "bad_json" }, 400) }
      const list = Array.isArray(body && body.orders) ? body.orders : null;
      if (!list) return J({ error: "bad_import" }, 400);
      const inbox = (INBOX && INBOX.orders) || [];
      const index = (await env.ORDERS.get("index", "json")) || { ids: [] };
      let added = 0, updated = 0, skipped = 0, indexChanged = false;
      for (const inc of list) {
        if (!inc || !ID.test(String(inc.id || "")) || !Array.isArray(inc.items)) { skipped++; continue; }
        const id = inc.id, st = await env.ORDERS.get("o:" + id, "json"), ib = inbox.find(o => o.id === id);
        if (st && st.deleted) { skipped++; continue; }
        let base = st;
        if (!base && ib) base = { ...ib, items: (ib.items || []).map(it => ({ pn: it.pn || "", name: it.name || "", spec: it.spec || "", qty: it.qty || "", dept: it.dept || "", a: !!it.a, p: !!it.p, s: !!it.s, loc: it.loc || "", locN: "" })) };
        if (!base) {
          const o = { ...inc }; delete o.id; o.rev = 1; o.updated = Date.now();
          o.items = inc.items.map(it => ({ pn: String(it.pn || ""), name: String(it.name || ""), spec: String(it.spec || ""), qty: String(it.qty || ""), dept: String(it.dept || ""), a: !!it.a, p: !!it.p, s: !!it.s, loc: "", locN: "" }));
          await env.ORDERS.put("o:" + id, JSON.stringify(o));
          if (!ib && !index.ids.includes(id)) { index.ids.push(id); indexChanged = true; }
          added++; continue;
        }
        let changed = !st; const used = new Set();
        for (const it of inc.items) {
          const j = base.items.findIndex((x, n) => !used.has(n) && x.pn === String(it.pn || ""));
          if (j < 0) continue; used.add(j);
          const b = base.items[j];
          for (const f of ["a", "p", "s"]) if (it[f] && !b[f]) { b[f] = true; changed = true; }
        }
        if (changed) {
          delete base.id; base.rev = Math.max(base.rev || 1, (ib && ib.rev) || 1); base.updated = Date.now();
          await env.ORDERS.put("o:" + id, JSON.stringify(base));
          updated++;
        }
      }
      if (indexChanged) await env.ORDERS.put("index", JSON.stringify(index));
      return J({ ok: true, added, updated, skipped });
    }

    const m = url.pathname.match(/^\/api\/orders\/([^/]+)$/);
    if (m && ID.test(m[1])) {
      const id = m[1];
      if (req.method === "PUT") {
        const txt = await req.text();
        if (txt.length > 100000) return J({ error: "too_large" }, 413);
        let o; try { o = JSON.parse(txt) } catch { return J({ error: "bad_json" }, 400) }
        if (!o || typeof o !== "object" || !Array.isArray(o.items)) return J({ error: "bad_order" }, 400);
        delete o.id; o.updated = Date.now();
        await env.ORDERS.put("o:" + id, JSON.stringify(o));
        const inInbox = ((INBOX && INBOX.orders) || []).some(x => x.id === id);
        if (!inInbox) {
          const index = (await env.ORDERS.get("index", "json")) || { ids: [] };
          if (!index.ids.includes(id)) { index.ids.push(id); await env.ORDERS.put("index", JSON.stringify(index)); }
        }
        return J({ ok: true, updated: o.updated });
      }
      if (req.method === "DELETE") {
        await env.ORDERS.put("o:" + id, JSON.stringify({ deleted: true, updated: Date.now() }));
        return J({ ok: true });
      }
    }
    return J({ error: "not_found" }, 404);
  }
};
