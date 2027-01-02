// Project IT_SERVICES. Version 0.3.1.5. Change CHG-ITS-20261229-001. Date 29 Dec 2026. Purpose: list the money that must be sent back
// because a customer was charged twice (owner: "Refund in full"). NOTHING here moves money: a person issues each refund in the Razorpay
// dashboard. A line disappears by itself once the ledger shows the refund.
//
// Two ways a double charge is known:
//   1. Moneypenny credit orders: Moneypenny says which payment bought nothing (credit_outbox dead with double_charge or order_already_paid).
//   2. Every other website: the same website payment reference captured twice. The earliest payment is kept, the later ones are listed.
// Payment tests are not sales and are never listed. An amount already refunded is taken off; a disputed payment is marked "do not refund".
import { MNP_HOST } from "./_lib.js";

/** Moneypenny's two "this payment bought nothing" answers. Used here and by the alert in _mnp.js. */
export const DOUBLE_CHARGE_ERRORS = "'double_charge','order_already_paid'";

export async function refundsDue(db) {
  const credit = (await db.prepare(`SELECT p.rzp_payment_id, p.rzp_order_id, p.site, p.currency, p.amount_minor, p.refunded_minor, p.captured_ms,
      (SELECT COUNT(*) FROM dispute d WHERE d.rzp_payment_id=p.rzp_payment_id) AS disputes
    FROM credit_outbox c JOIN payment p ON p.rzp_payment_id=c.rzp_payment_id
    WHERE c.status='dead' AND c.last_error IN (${DOUBLE_CHARGE_ERRORS}) AND p.amount_minor > p.refunded_minor`).all()).results ?? [];
  // among the payments of one website reference that are not fully refunded, the first one captured is the sale; the rest are extra
  const repeat = (await db.prepare(`SELECT p.rzp_payment_id, p.rzp_order_id, p.site, p.currency, p.amount_minor, p.refunded_minor, p.captured_ms,
      (SELECT COUNT(*) FROM dispute d WHERE d.rzp_payment_id=p.rzp_payment_id) AS disputes
    FROM payment p WHERE p.status='paid' AND p.is_test=0 AND p.site<>? AND p.site_payment_ref IS NOT NULL AND p.amount_minor > p.refunded_minor
      AND EXISTS (SELECT 1 FROM payment e WHERE e.site=p.site AND e.site_payment_ref=p.site_payment_ref AND e.status='paid' AND e.is_test=0 AND e.amount_minor > e.refunded_minor
        AND (COALESCE(e.captured_ms,0) < COALESCE(p.captured_ms,0) OR (COALESCE(e.captured_ms,0) = COALESCE(p.captured_ms,0) AND e.rzp_payment_id < p.rzp_payment_id)))`).bind(MNP_HOST).all()).results ?? [];
  const line = (r, why) => ({ ...r, due_minor: r.amount_minor - r.refunded_minor, why: r.disputes ? "DISPUTED: do not refund, answer the dispute instead" : why });
  return [
    ...credit.map((r) => line(r, "Charged twice: this payment bought no credits")),
    ...repeat.map((r) => line(r, "Same website payment paid twice: the earlier payment is kept")),
  ].sort((a, b) => (a.captured_ms ?? 0) - (b.captured_ms ?? 0));
}

/** The exact steps the owner follows; printed in the report above the list. */
export const REFUND_STEPS = "A person must do each refund; nothing is sent back automatically. (1) Sign in at dashboard.razorpay.com. (2) Open Transactions, then Payments, and search for the Payment id below. (3) Check the amount and that it shows Captured with no dispute. (4) Choose Refund, enter the Amount to refund shown below, and confirm. (5) Refund only the payment id listed, never the customer's other payment. Give no credits for it. (6) Tell the customer: the refund goes to the original payment method and the bank may take 5 to 7 working days to show it. Start it within 7 working days. The line disappears once the ledger sees the refund (usually within 30 minutes).";
