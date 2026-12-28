import { json, readJson, hmacHex, same } from "../../_lib.js";
// Project IT_SERVICES, CHG-ITS-20261228-PAYTEST, 28 Dec 2026.
// POST /api/pay/webhook-seen   Body: { razorpay_order_id, razorpay_payment_id, razorpay_signature }.
// Used by the owner's Rs 1 test screens to show PASS or FAIL for "Razorpay's webhook arrived". READ ONLY: it changes nothing.
// Only someone who holds the signature Razorpay gave the payer's window for this payment gets an answer, and the answer is
// just yes or no and the event names. No amounts, names or other payments.
export async function onRequestPost({ request, env }) {
  const b = await readJson(request);
  if (!b) return json({ error: "bad request" }, 400);
  const oid = String(b.razorpay_order_id ?? ""), pid = String(b.razorpay_payment_id ?? "");
  if (!env.RAZORPAY_KEY_SECRET || !/^order_\w+$/.test(oid) || !/^pay_\w+$/.test(pid) || !same(await hmacHex(env.RAZORPAY_KEY_SECRET, `${oid}|${pid}`), b.razorpay_signature)) return json({ error: "not found" }, 404);
  const rows = (await env.DB.prepare("SELECT event, signature_ok FROM webhook_log WHERE rzp_payment_id=? ORDER BY id LIMIT 20").bind(pid).all()).results ?? [];
  const good = rows.filter((r) => r.signature_ok === 1);
  return json({ ok: true, received: good.length > 0, badSignature: good.length === 0 && rows.length > 0, events: [...new Set(good.map((r) => r.event))] });
}
export const onRequest = () => new Response("Not found", { status: 404 });
