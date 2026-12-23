#!/usr/bin/env bash
# Project: IT_SERVICES
# Version: 0.3.3
# Change ID: CHG-ITS-20261220-W3W4
# Date: 2026-12-20
# Purpose: the base proof. Runs each test of one test file ALONE (bun test -t "<title>") and counts passes and fails.
#   Why one at a time: each title's pass or fail is counted on its own, so one title's result cannot hide another's.
#   The script EXITS 1 unless the counts equal the expected counts. When a fourth argument (a list file) is given, it also EXITS 1 unless
#   the set of passing titles equals that list (one title per line, tools/base-proof-pass.txt).
#   Titles are matched as substrings (bun test -t). The titles of the 0.3.3 test file were compared pairwise by hand (none is a substring of another).
# Usage (from the checkout that holds the code under test):
#   bash tools/base-proof.sh <test file> <expected pass> <expected fail> [file with the expected passing titles]
set -u
F="$1"; EXP_PASS="$2"; EXP_FAIL="$3"; EXP_LIST="${4:-}"
titles=$(grep -oE '^\s*test\("([^"\\]|\\.)*"' "$F" | sed -E 's/^\s*test\("//; s/"$//')
pass=0; fail=0; passed=()
while IFS= read -r t; do
  [ -z "$t" ] && continue
  # escape regex characters so the title is matched literally
  esc=$(printf '%s' "$t" | sed -E 's/[][\\.*^$+?(){}|/]/\\&/g')
  out=$(timeout 60 bun test --timeout 30000 -t "$esc" "$F" 2>&1)
  p=$(printf '%s\n' "$out" | grep -E '^ *[0-9]+ pass$' | tr -d ' ' | sed 's/pass//')
  f=$(printf '%s\n' "$out" | grep -E '^ *[0-9]+ fail$' | tr -d ' ' | sed 's/fail//')
  if [ "$p" = "1" ] && [ "$f" = "0" ]; then r=PASS; pass=$((pass+1)); passed+=("$t"); else r=FAIL; fail=$((fail+1)); fi
  echo "$r  $t"
done <<< "$titles"
echo "BASE-PROOF TOTAL: $((pass+fail)) tests, $pass pass, $fail fail (expected $EXP_PASS pass, $EXP_FAIL fail)"
ok=1
if [ "$pass" != "$EXP_PASS" ] || [ "$fail" != "$EXP_FAIL" ]; then ok=0; fi
if [ -n "$EXP_LIST" ]; then
  if ! diff <(printf '%s\n' "${passed[@]}" | LC_ALL=C sort) <(LC_ALL=C sort "$EXP_LIST") > /dev/null; then
    ok=0; echo "BASE-PROOF: THE PASSING TITLES DIFFER FROM $EXP_LIST"
  fi
fi
if [ "$ok" = "1" ]; then echo "BASE-PROOF: MATCHES THE EXPECTED SPLIT"; exit 0; fi
echo "BASE-PROOF: DOES NOT MATCH THE EXPECTED SPLIT"; exit 1
