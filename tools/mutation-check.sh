#!/usr/bin/env bash
# Project: IT_SERVICES
# Version: 0.3.3
# Change ID: CHG-ITS-20261220-W3W4
# Date: 2026-12-20
# Purpose: the mutation checks. Each one breaks one guard in functions/api/pay/credit-order.js on purpose, runs the new test file,
#   and expects at least one test to FAIL. A mutation that leaves every test passing means that guard has no test.
#   The file is restored after each run. Exit 1 if a mutation is not applied, not detected, or the run gave no summary.
# Usage (repository root, clean checkout): bash tools/mutation-check.sh
set -u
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
run_mut "A claim-ownership check removed" 's/if ((ins?.meta?.changes ?? 0) > 0) { claim = placeholder; break; }/claim = placeholder; break;/'
run_mut "B stale-claim takeover disabled" 's/if (Date.now() - Number(prior.created_ms) >= CLAIM_STALE_MS) {/if (false) {/'
run_mut "C Razorpay timer removed" 's/const timer = setTimeout(() => ctl.abort(), rzpTimeoutMs);/const timer = 0;/'
run_mut "D reply without an order id is accepted (body-stall guard removed)" 's/^    if (!order || typeof order.id.*$/    \/\/ guard removed for the mutation check/'
exit $overall
