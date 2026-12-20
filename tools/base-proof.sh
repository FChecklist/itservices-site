#!/usr/bin/env bash
# Project: IT_SERVICES
# Version: 0.3.3
# Change ID: CHG-ITS-20261220-W3W4
# Date: 2026-12-20
# Purpose: the base proof. Runs each test of one test file ALONE (bun test -t "<title>") and counts passes and fails.
#   Why one at a time: each title's pass or fail is counted on its own. On the base commit the two timeout tests end with FAIL (the test's own
#   3-second race), and every title reaches a result (CI job 156199043661).
#   The script EXITS 1 unless the counts equal the expected counts given on the command line, so a green job means the expected split was seen.
#   Titles are matched as substrings (bun test -t). The 33 titles of the 0.3.3 file were checked (no title is a substring of another).
# Usage (from the checkout that holds the code under test):
#   bash tools/base-proof.sh <test file> <expected pass> <expected fail>
set -u
F="$1"; EXP_PASS="$2"; EXP_FAIL="$3"
titles=$(grep -oE '^\s*test\("([^"\\]|\\.)*"' "$F" | sed -E 's/^\s*test\("//; s/"$//')
pass=0; fail=0
while IFS= read -r t; do
  [ -z "$t" ] && continue
  # escape regex characters so the title is matched literally
  esc=$(printf '%s' "$t" | sed -E 's/[][\\.*^$+?(){}|/]/\\&/g')
  out=$(timeout 60 bun test --timeout 30000 -t "$esc" "$F" 2>&1)
  p=$(printf '%s\n' "$out" | grep -E '^ *[0-9]+ pass$' | tr -d ' ' | sed 's/pass//')
  f=$(printf '%s\n' "$out" | grep -E '^ *[0-9]+ fail$' | tr -d ' ' | sed 's/fail//')
  if [ "$p" = "1" ] && [ "$f" = "0" ]; then r=PASS; pass=$((pass+1)); else r=FAIL; fail=$((fail+1)); fi
  echo "$r  $t"
done <<< "$titles"
echo "BASE-PROOF TOTAL: $((pass+fail)) tests, $pass pass, $fail fail (expected $EXP_PASS pass, $EXP_FAIL fail)"
if [ "$pass" = "$EXP_PASS" ] && [ "$fail" = "$EXP_FAIL" ]; then
  echo "BASE-PROOF: MATCHES THE EXPECTED SPLIT"; exit 0
fi
echo "BASE-PROOF: DOES NOT MATCH THE EXPECTED SPLIT"; exit 1
