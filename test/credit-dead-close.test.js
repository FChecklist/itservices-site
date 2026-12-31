// Project: IT_SERVICES. Change: audit ITS-13. Date: 2026-12-31. Purpose: a dead credit row can be closed, so the alert clears without SQL.
import { expect, test } from "bun:test";
import { makeD1 } from "./d1-sqlite.js";
import { onRequestPost as runRoute } from "../functions/api/pay/credit-outbox-run.js";
import { creditOutboxStatus } from "../functions/_mnp.js";

const RK = "recon-key";

test("a refunded row is not requeued; closing it clears the alert", async () => {
  const d = makeD1(), env = { DB: d.db, RECONCILE_KEY: RK };
  d.raw.query("INSERT INTO credit_outbox(rzp_payment_id,rzp_order_id,mp_order_id,payer_email,amount_minor,currency,status,attempts,next_ms,last_error,created_ms) VALUES('pay_R','order_R','ord_R','a@example.com',100,'INR','dead',0,0,'refunded_or_disputed',1)").run();
  const run = async (query) => {
    const res = await runRoute({ request: new Request("https://x/api/pay/credit-outbox-run" + query, { method: "POST", headers: { "x-reconcile-key": RK } }), env });
    return { status: res.status, body: await res.json() };
  };
  const again = await run("?requeue=1");
  expect(again.status).toBe(503);
  expect(d.raw.query("SELECT status, last_error FROM credit_outbox").get()).toEqual({ status: "dead", last_error: "refunded_or_disputed" });
  expect((await run("?close=pay_other")).body.closed).toBe(0);
  const closed = await run("?close=pay_R");
  expect(closed.status).toBe(200);
  expect(closed.body).toMatchObject({ ok: true, closed: 1, dead_total: 0, dead_rows: [] });
  expect((await run("?requeue=1")).status).toBe(200);
  expect(d.raw.query("SELECT status, last_error FROM credit_outbox").get()).toEqual({ status: "dead", last_error: "closed_by_owner" });
  expect(await creditOutboxStatus(d.db)).toMatchObject({ closed_total: 1, dead_total: 0, counts: { dead: 0 } });
});
