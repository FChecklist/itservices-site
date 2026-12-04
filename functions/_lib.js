// Shared helpers for the central payment service (IT Services by Rajat Agarwal).
export const STREAMS_OUT = ["refer_and_earn", "sales_team_commission", "sales_team_salary"];
const enc = new TextEncoder();
export const hex = (b) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, "0")).join("");
export const sha256 = async (s) => hex(await crypto.subtle.digest("SHA-256", enc.encode(s)));
export async function hmacHex(secret, data) {
  const k = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", k, typeof data === "string" ? enc.encode(data) : data));
}
export const same = (a, b) => { a = String(a ?? ""); b = String(b ?? ""); if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };
export const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
export async function readJson(request, max = 8192) { const t = await request.text(); if (t.length > max) return null; try { const v = JSON.parse(t); return v && typeof v === "object" ? v : null; } catch { return null; } }
const RZP = (env) => env.RAZORPAY_BASE_URL || "https://api.razorpay.com/v1";
const basic = (env) => "Basic " + btoa(`${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`);
export const razorpayReady = (env) => !!(env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET);
export async function rzpFetch(env, path, init = {}) {
  const r = await fetch(RZP(env) + path, { ...init, headers: { authorization: basic(env), "content-type": "application/json", ...(init.headers ?? {}) } });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data?.error?.description ?? `Razorpay refused the request (${r.status})`);
  return data;
}
/** The calling website, proven by its secret key (sha256 kept in site.key_hash). Returns the site row or null. */
export async function authSite(request, env, siteHost) {
  const key = request.headers.get("x-site-key") ?? "";
  if (!key || !siteHost || !env.DB) return null;
  const row = await env.DB.prepare("SELECT host, name, active, key_hash FROM site WHERE host=?").bind(String(siteHost)).first();
  if (!row || !row.active || !row.key_hash) return null;
  return same(await sha256(key), row.key_hash) ? row : null;
}
export const ownerOk = (request, env) => !!env.LEDGER_KEY && same(request.headers.get("authorization") ?? "", "Bearer " + env.LEDGER_KEY);

/** Short code of each website; txn_id = CODE-<the website's own payment id>. The same text is in Razorpay's order notes (A), the central ledger (B) and the website (C). */
export const SITE_CODES = { "corporate-tambola.pages.dev": "TAM", "corporate-bingo.pages.dev": "BNG", "corporate-tic-tac-toe.pages.dev": "TTT", "corporate-snakes-and-ladders.pages.dev": "SNL", "corporate-luck-by-chance.pages.dev": "LBC", "corporate-luckydraw.pages.dev": "LDR", "veridian-aios.com": "DPD", "rajat-agarwal-startup-coach.pages.dev": "COA", "itservices-rajat-agarwal.pages.dev": "ITS", "moneypenny.corporatetambola.com": "MNP" };
/** Moneypenny (the credit ledger): the only website allowed to open credit orders. Its payments carry the game id the credits were bought for. */
export const MNP_HOST = "moneypenny.corporatetambola.com";
/** The central website itself: its own payment tests are filed under it. */
export const ITS_HOST = "itservices-rajat-agarwal.pages.dev";
/** The websites a payment test may be started from (?from=). Anything else is filed as ITS. Site codes only, never typed-in text. */
export const TEST_FROM = ["COA", "IDX", "DPD", "ITS"];
export const testFromOf = (v) => { const s = String(v ?? "").trim().toUpperCase(); return TEST_FROM.includes(s) ? s : "ITS"; };
export const txnIdOf = (site, ref) => (SITE_CODES[site] && ref ? `${SITE_CODES[site]}-${String(ref).slice(0, 60)}` : null);

// The 139 mark (owner rulings 27 Nov, 2 Dec 2026): ONLY in Devanagari, a static symbol. It is never translated and is in no language file. First thing in every mail body.
export const MARK139_MAIL = `<div class="mark139 notranslate" lang="hi" translate="no" aria-hidden="true" style="position:absolute;top:0;left:0;right:0;margin:0;padding:1px 0 0;text-align:center;line-height:1;pointer-events:none;user-select:none;z-index:2147483647;font-family:'Noto Sans Devanagari','Mukta','Nirmala UI','Mangal','Kohinoor Devanagari','Devanagari Sangam MN',sans-serif;font-size:6px;font-weight:700;color:#0B2A6B"><span style="display:inline-block;border-bottom:.5px solid #7A1010;padding-bottom:.5px">१३९</span></div>`;
export const MARK139_TEXT = "१३९\n\n";
