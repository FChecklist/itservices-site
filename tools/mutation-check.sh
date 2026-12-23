#!/usr/bin/env bash
# Project: IT_SERVICES
# Version: 0.3.3
# Change ID: CHG-ITS-20261220-W3W4
# Date: 2026-12-20
# Purpose: five mutation checks on functions/api/pay/credit-order.js. Each one breaks one guard on purpose, runs the new test file,
#   and counts the mutation as DETECTED when at least one test fails and the run prints a summary line.
#   Covered guards: A owner check on the recording INSERT, B stale-claim takeover, C Razorpay timer, D reply-without-order-id check,
#   E owner check on the claim release. Not covered: the kill switch, the status route, the sweep (they have tests only).
#   The script refuses to run on a dirty tree (tracked or untracked files), because it restores the file with git checkout after each run.
# Usage (repository root, clean checkout): bash tools/mutation-check.sh
set -u
# git status --porcelain lists tracked changes AND untracked files
if [ -n "$(git status --porcelain)" ]; then
  echo "refusing to run: the working tree has uncommitted or untracked changes (commit or stash them first)"; exit 1
fi
F=functions/api/pay/credit-order.js
T=test/credit-order-claim-dead-rows.test.js
overall=0
run_mut() {
  local name="$1" expr="$2"
  sed -i "$expr" "$F"
  if git diff --quiet -- "$F"; then
    echo "MUTATION $name: the sed did not change $F, so the check is invalid"; overall=1; return
  fi
  out=$(timeout 300 bun test --timeout 30000 "$T" 2>&1)
  rc=$?
  git checkout -- "$F"
  printf '%s\n' "$out" | grep -E '^\(fail\)' || true
  fails=$(printf '%s\n' "$out" | grep -E '^ *[0-9]+ fail$' | tr -d ' ' | sed 's/fail//')
  if [ -z "$fails" ]; then
    echo "MUTATION $name: NOT DETECTED CLEANLY: no summary line (exit $rc; the run hung or was killed)"; overall=1; return
  fi
  if [ "$fails" -ge 1 ]; then echo "MUTATION $name: DETECTED, $fails test(s) failed"; else echo "MUTATION $name: NOT DETECTED, all tests passed"; overall=1; fi
}
run_mut "A owner check on the recording INSERT removed" 's/ WHERE EXISTS (SELECT 1 FROM credit_order_claim/ WHERE 1=1 OR EXISTS (SELECT 1 FROM credit_order_claim/'
run_mut "B stale-claim takeover disabled" 's/if (held && Date.now() - Number(held.created_ms) >= CLAIM_STALE_MS) {/if (false) {/'
run_mut "C Razorpay timer removed" 's/const timer = setTimeout(() => ctl.abort(), rzpTimeoutMs);/const timer = 0;/'
run_mut "D reply without an order id is accepted (order-id guard removed)" 's/^    if (!order || typeof order.id.*$/    \/\/ guard removed for the mutation check/'
run_mut "E owner check on the claim release removed" 's/claim_id=?").bind(site.host, ref, id)/claim_id=?").bind(site.host, ref, "")/'
exit $overall
