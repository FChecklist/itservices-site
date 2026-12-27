-- Migration 0016 | Project IT_SERVICES | Version 0.3.3 | Change ID CHG-ITS-20261220-W3W4 | Date 2026-12-20
-- Purpose: a claim table for credit orders. It is ADDITIVE: it creates one new table and changes nothing else.
--   There is no unique index on pay_order, no change to pay_order, and no placeholder rows in pay_order.
--   A claim is one row here, keyed by site and payment_ref (the primary key). credit-order.js inserts into this table to claim a payment_ref,
--   and writes a pay_order row only for a real Razorpay order.
-- Order: apply this file BEFORE the code that uses the claim table (0.4.2) is deployed; that code needs the table for every credit order.
-- Code older than that does not read this table, so it keeps working while the table exists.
-- Rollback: deploy the old code. The table is then unused and harmless. DROP TABLE IF EXISTS credit_order_claim; is optional.
-- Idempotent: IF NOT EXISTS makes a second run change nothing.
CREATE TABLE IF NOT EXISTS credit_order_claim (
  site TEXT NOT NULL,
  site_payment_ref TEXT NOT NULL,
  claim_id TEXT NOT NULL,
  created_ms INTEGER NOT NULL,
  PRIMARY KEY (site, site_payment_ref)
);
