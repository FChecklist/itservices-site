// Project: IT_SERVICES | Version: 0.3.5 | Change ID: CHG-ITS-20261223-WO20 | Date: 2026-12-23
// Purpose (AUD-XCH-01): IT Services and Moneypenny must read the credit-order answers the same way.
// Moneypenny 0.5.9 (FChecklist/moneypenny PR 23, src/itservices-rail.js `inProgress`) treats ONE answer as "busy, try again later":
// HTTP 409 whose JSON body is exactly {"error":"in_progress"}. Every other 409 (and 400, 401, 403, 404, 422) is final: the order goes to
// Moneypenny's dead letters at once. So this route may give the busy answer ONLY while another call still holds the claim on the same
// payment_ref (a state a retry can change), and never for a refusal that a retry cannot change. These tests pin that.
// No live call, no real money: real migrations in an in-memory SQLite; Razorpay is a stand-in. Run: bun test
import { describe, expect, test, beforeEach, afterEach } from "bun:test";
import { readFileSync } from "node:fs";
import { makeD1 } from "./d1-sqlite.js";
import { json as itsJson, MNP_HOST } from "../functions/_lib.js";
import { onRequestPost as orderRoute } from "../functions/api/pay/credit-order.js";

// The one busy answer, written out here so the test does not depend on the code it checks.
const BUSY_STATUS = 409, BUSY_BODY = '{"error":"in_progress"}';
// Moneypenny's reading of an IT Services answer, copied from PR 23 (src/itservices-rail.js) so both sides are checked in one place.
const MNP_PERMANENT = new Set([400, 401, 403, 404, 409, 422]);
const mnpInProgress = (status, data) => status === 409 && data?.error === "in_progress";
const mnpIsFinal = (status, data) => MNP_PERMANENT.has(status) && !mnpInProgress(status, data);

describe("AUD-XCH-01: the busy answer on the wire", () => {
  test('json({ error: "in_progress" }, 409) is exactly HTTP 409 with the body {"error":"in_progress"}', async () => {
    const r = itsJson({ error: "in_progress" }, 409);
    expect(r.status).toBe(BUSY_STATUS);
    expect(await r.text()).toBe(BUSY_BODY);
    expect(r.headers.get("content-type")).toContain("application/json");
  });
  test("Moneypenny reads that answer as a wait (not final), and any other 409 as final", () => {
    expect(mnpIsFinal(BUSY_STATUS, JSON.parse(BUSY_BODY))).toBe(false);
    expect(mnpIsFinal(409, { error: "this payment_ref was used for a different order" })).toBe(true);
    expect(mnpIsFinal(409, { error: "In_progress" })).toBe(true); // matched exactly: any other spelling is final
    expect(mnpIsFinal(503, { error: "in_progress" })).toBe(false); // a 503 is always a wait, so a changed status would hide a refusal as a wait
  });
});

// Source pin: every place in credit-order.js that gives the busy answer must give it exactly, and only in the claim-wait branch
// (the branch that gives up after WAIT_TRIES while another call holds the claim; IT Services PR 14 adds it at about line 116).
const SRC = readFileSync(new URL("../functions/api/pay/credit-order.js", import.meta.url), "utf8");
const codeLines = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").split("\n").map((l) => l.replace(/(^|[^:])\/\/.*$/, "$1").trim()).filter(Boolean);
const EXACT = 'return json({ error: "in_progress" }, 409);';
function busyProblems(src) {
  const bad = [];
  for (const l of codeLines(src)) {
    const busyWord = /in[_ -]?progress/i.test(l), claimWait = /WAIT_TRIES\)\s*return\b/.test(l);
    if (!busyWord && !claimWait) continue;
    if (!claimWait) { bad.push("busy answer outside the claim-wait branch: " + l); continue; }
    if (!l.endsWith(EXACT)) bad.push("claim-wait answer is not exactly 409 {\"error\":\"in_progress\"}: " + l);
  }
  return bad;
}

describe("AUD-XCH-01: credit-order.js gives the busy answer only where a retry can change it", () => {
  test("the route's code has no busy answer that is not exactly 409 in_progress in the claim-wait branch", () => {
    expect(busyProblems(SRC)).toEqual([]);
  });
  test("the checker passes the PR 14 claim-wait line and catches each change of status, body or place", () => {
    const ok = 'if (tries >= WAIT_TRIES) return json({ error: "in_progress" }, 409);';
    expect(busyProblems(ok)).toEqual([]);
    for (const bad of [
      'if (tries >= WAIT_TRIES) return json({ error: "in_progress" }, 503);', // status changed
      'if (tries >= WAIT_TRIES) return json({ error: "busy" }, 409);', // body changed
      'if (tries >= WAIT_TRIES) return json({ error: "In_progress" }, 409);', // spelling changed
      'if (tries >= WAIT_TRIES) return json({ error: "in_progress", retry: true }, 409);', // extra field
      'if (prior.amount_minor !== amount) return json({ error: "in_progress" }, 409);', // a final refusal dressed as busy
    ]) expect([bad, busyProblems(bad).length]).toEqual([bad, 1]);
  });
  test("the header comment states the contract Moneypenny relies on", () => {
    const head = SRC.split("export async function")[0];
    expect(head).toContain('409 {"error":"in_progress"}');
    expect(head).toContain("Moneypenny");
    expect(head).toMatch(/every other 409[^\n]*final/i);
  });
});

// Behaviour: the route's refusals (things a retry cannot change) are never the busy answer.
const sha = async (s) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s))), (x) => x.toString(16).padStart(2, "0")).join("");
let d, env, seq, realFetch = globalThis.fetch;
const body = (o = {}) => ({ site: MNP_HOST, payment_ref: "ord_BUSY", mp_order_ref: "gp:G1:1", credits: 3400, amount_minor: 239900, currency: "INR", payer_email: "org@example.test", game_id: "G1", ...o });
const order = (b, key = "mk") => orderRoute({ request: new Request("https://x/api/pay/credit-order", { method: "POST", headers: { "x-site-key": key }, body: JSON.stringify(b) }), env });
const answer = async (r) => ({ status: r.status, data: JSON.parse(await r.text()) });
beforeEach(async () => {
  d = makeD1(); seq = 0;
  env = { DB: d.db, RAZORPAY_KEY_ID: "rzp_test_abc", RAZORPAY_KEY_SECRET: "test_secret_value" };
  d.raw.query("UPDATE site SET key_hash=?, active=1 WHERE host=?").run(await sha("mk"), MNP_HOST);
  globalThis.fetch = async (url, init = {}) => {
    if (String(url).endsWith("/v1/orders") && init.method === "POST") return new Response(JSON.stringify({ id: "order_B" + ++seq, ...JSON.parse(init.body) }), { status: 200, headers: { "content-type": "application/json" } });
    return new Response(JSON.stringify({ error: { description: "unexpected" } }), { status: 500 });
  };
});
afterEach(() => { globalThis.fetch = realFetch; });

describe("AUD-XCH-01: refusals are final and never busy", () => {
  test("a payment_ref reused for a different order: 409 with its own text, which Moneypenny treats as final", async () => {
    expect((await order(body())).status).toBe(200);
    for (const changed of [{ credits: 5100, amount_minor: 349900 }, { payer_email: "other@example.test" }, { currency: "USD", amount_minor: 3400 }]) {
      const a = await answer(await order(body(changed)));
      expect(a).toEqual({ status: 409, data: { error: "this payment_ref was used for a different order" } });
      expect(mnpIsFinal(a.status, a.data)).toBe(true);
    }
  });
  test("every other refusal (bad input, unknown pack, wrong price, wrong key, payments not set up) is not the busy answer", async () => {
    const seen = [];
    for (const bad of [{ currency: "EUR" }, { amount_minor: 99 }, { payer_email: "nope" }, { payment_ref: "a b" }, { credits: 999 }, { amount_minor: 239901 }]) seen.push(await answer(await order(body(bad))));
    seen.push(await answer(await order(body(), "wrong")));
    delete env.RAZORPAY_KEY_SECRET; seen.push(await answer(await order(body())));
    for (const a of seen) expect([a.status, a.data.error]).not.toEqual([409, "in_progress"]);
    expect(seen.map((a) => a.status)).toEqual([400, 400, 400, 400, 400, 400, 401, 503]);
  });
});
