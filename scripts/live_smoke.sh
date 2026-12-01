#!/bin/bash
# Run four testnet CLI cases and check their exit codes and recorded purchase evidence.
# Logs the CLI output and results to runs/live_smoke_<UTC>.txt.
set -uo pipefail
cd "$(dirname "$0")/.." || exit 2
[ -n "${TELEGRAPH_API_KEY:-}" ] || { echo "TELEGRAPH_API_KEY is not set"; exit 3; }
umask 077
mkdir -p runs || exit 1
OUT=runs/live_smoke_$(date -u +%Y%m%dT%H%M%SZ).txt
: > "$OUT" || exit 1
case_files=$(mktemp -d runs/.live-smoke.XXXXXX) || exit 1
trap 'rm -rf -- "$case_files"' EXIT
passed=0
failed=0

run() {
  local name=$1 expected=$2 check=$3 heading result report cli_exit evidence
  local -a statuses
  shift 3
  printf '## %s\n' "$name" | tee -a "$OUT"
  heading=$?
  "$@" > "$case_files/stdout" 2> "$case_files/stderr"
  cli_exit=$?
  cat "$case_files/stdout" "$case_files/stderr" | tee -a "$OUT"
  statuses=("${PIPESTATUS[@]}")
  evidence=missing
  if node scripts/check_smoke_result.mjs "$check" "$case_files/stdout"; then
    evidence=ok
  fi
  result=FAIL
  if (( cli_exit == expected && statuses[0] == 0 && statuses[1] == 0 && heading == 0 )) && [[ $evidence == ok ]]; then
    result=PASS
  fi
  printf 'evidence=%s\nexit=%s expected=%s tee_exit=%s %s\n' "$evidence" "$cli_exit" "$expected" "${statuses[1]}" "$result" | tee -a "$OUT"
  report=$?
  if [[ $result == PASS && $report == 0 ]]; then
    ((passed += 1))
  else
    ((failed += 1))
  fi
}

run "cargo zero tons (must refuse before buying)" 2 cargo-refusal node apps/cargo-clearance/cli.js apps/cargo-clearance/examples/zero-tons.json
run "cargo open corridor" 0 cargo-purchases node apps/cargo-clearance/cli.js apps/cargo-clearance/examples/open-corridor.json
run "fleet guardrails" 0 fleet-purchases env FLEET_MODE=testnet node apps/fleet-budget/src/cli.js apps/fleet-budget/examples/guardrails.json
run "config warning trace (expect VERIFIED)" 0 config-purchases node apps/config-buyer/cli.js apps/config-buyer/examples/warning-trace.json
printf 'Summary: %s passed, %s failed\n' "$passed" "$failed" | tee -a "$OUT" || exit 1
printf 'saved %s\n' "$OUT"
((failed == 0))
