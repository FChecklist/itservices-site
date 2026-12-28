// Project IT_SERVICES. Version 0.3.1.3. Change CHG-ITS-20261228-002. Date 28 Dec 2026.
// Purpose: stored price variables must change nothing until CREDIT_PACKS_ON is "1". The price lists below are copied from the live commit d38af1e on purpose.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { makeD1 } from "./d1-sqlite.js";
import { MNP_HOST, sha256 } from "../functions/_lib.js";
import { onRequestPost } from "../functions/api/pay/credit-order.js";

const LIVE = {
  INR: { 3400: 239900, 5100: 349900, 6700: 469900, 8400: 589900, 10100: 709900, 16900: 1179900, 25300: 1769900, 42100: 2949900 },
  USD: { 3400: 3400, 5100: 5100, 6700: 6700, 8400: 8400, 10100: 10100, 16900: 16900, 25300: 25300, 42100: 42100 },
};
const OTHER = '{"100":100,"3400":100}';
const realFetch = globalThis.fetch;
let d, env, n;
beforeEach(async () => {
  d = makeD1(); n = 0;
  env = { DB: d.db, RAZORPAY_KEY_ID: "rzp_test_abc", RAZORPAY_KEY_SECRET: "test_secret_value" };
  d.raw.query("UPDATE site SET key_hash=?, active=1 WHERE host=?").run(await sha256("mk"), MNP_HOST);
  globalThis.fetch = async () => new Response(JSON.stringify({ id: "order_F" + ++n }), { status: 200 });
});
afterEach(() => { globalThis.fetch = realFetch; });

const order = async (currency, credits, amount_minor) => (await onRequestPost({ env, request: new Request("https://x/api/pay/credit-order", { method: "POST", headers: { "x-site-key": "mk" },
  body: JSON.stringify({ site: MNP_HOST, payment_ref: `r_${currency}_${credits}_${amount_minor}`, credits, amount_minor, currency, payer_email: "org@example.com" }) }) })).status;

const STORED = { "another price list": OTHER, "an empty list": "{}", "bad JSON": "not json", "a JSON array": "[1]" };
describe("price variables without CREDIT_PACKS_ON", () => {
  for (const [name, value] of Object.entries(STORED)) {
    for (const flag of [undefined, "", "0", "true", "1 ", 1]) {
      test(`${name}, flag ${JSON.stringify(flag)}: the built-in prices apply`, async () => {
        Object.assign(env, { CREDIT_PACKS: value, CREDIT_PACKS_USD: value, CREDIT_PACKS_ON: flag });
        for (const [cur, packs] of Object.entries(LIVE)) {
          for (const [credits, price] of Object.entries(packs)) {
            expect(await order(cur, Number(credits), price)).toBe(200);
            expect(await order(cur, Number(credits), price + 1)).toBe(400);
            expect(await order(cur, Number(credits), 100)).toBe(400);
          }
          expect(await order(cur, 100, 100)).toBe(400);
        }
      });
    }
  }
});

describe('price variables with CREDIT_PACKS_ON "1"', () => {
  test("each currency takes its own list; a broken value refuses every order", async () => {
    Object.assign(env, { CREDIT_PACKS_ON: "1", CREDIT_PACKS: OTHER, CREDIT_PACKS_USD: "not json" });
    expect(await order("INR", 100, 100)).toBe(200);
    expect(await order("INR", 5100, 349900)).toBe(400);
    expect(await order("USD", 3400, 3400)).toBe(503);
  });
});
