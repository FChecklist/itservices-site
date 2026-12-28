// The read-only "did the webhook arrive?" answer used by the Rs 1 test screens. Test secret only; in-memory database.
import { describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { makeD1 } from "./d1-sqlite.js";
import { onRequestPost } from "../functions/api/pay/webhook-seen.js";

const KEY = "test_key_secret";
const sig = createHmac("sha256", KEY).update("order_A|pay_A").digest("hex");
const ask = async (d, body) => {
  const r = await onRequestPost({ request: new Request("https://x/api/pay/webhook-seen", { method: "POST", body: JSON.stringify(body) }), env: { DB: d.db, RAZORPAY_KEY_SECRET: KEY } });
  return { status: r.status, j: await r.json() };
};
const log = (d, ok, pid = "pay_A") => d.raw.query("INSERT INTO webhook_log(received_ms,event,rzp_payment_id,signature_ok,outcome) VALUES(1,'payment.captured',?,?,'x')").run(pid, ok);
const good = { razorpay_order_id: "order_A", razorpay_payment_id: "pay_A", razorpay_signature: sig };

describe("webhook-seen", () => {
  test("no webhook yet, then a bad one, then a good one", async () => {
    const d = makeD1();
    expect((await ask(d, good)).j).toMatchObject({ ok: true, received: false, badSignature: false });
    log(d, 0);
    expect((await ask(d, good)).j).toMatchObject({ received: false, badSignature: true });
    log(d, 1);
    expect((await ask(d, good)).j).toMatchObject({ received: true, badSignature: false, events: ["payment.captured"] });
  });
  test("without the payment's own signature there is no answer", async () => {
    const d = makeD1(); log(d, 1);
    for (const b of [{ ...good, razorpay_signature: "0".repeat(64) }, { ...good, razorpay_payment_id: "pay_B" }, {}]) expect((await ask(d, b)).status).toBe(404);
  });
});
