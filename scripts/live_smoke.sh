#!/bin/bash
# Run four testnet CLI cases and compare their exit codes. Uses TELEGRAPH_API_KEY.
# Logs the CLI output and results to runs/live_smoke_<UTC>.txt.
set -uo pipefail
cd "$(dirname "$0")/.." || exit 2
[ -n "${TELEGRAPH_API_KEY:-}" ] || { echo "TELEGRAPH_API_KEY is not set"; exit 3; }
umask 077
mkdir -p runs || exit 1
OUT=runs/live_smoke_$(date -u +%Y%m%dT%H%M%SZ).txt
: > "$OUT" || exit 1
passed=0
failed=0

run() {
  local name=$1 expected=$2 heading result report
  local -a statuses
  shift 2
  printf '## %s\n' "$name" | tee -a "$OUT"
  heading=$?
  "$@" 2>&1 | tee -a "$OUT"
  statuses=("${PIPESTATUS[@]}")
  result=FAIL
  if (( statuses[0] == expected && statuses[1] == 0 && heading == 0 )); then
    result=PASS
  fi
  printf 'exit=%s expected=%s tee_exit=%s %s\n' "${statuses[0]}" "$expected" "${statuses[1]}" "$result" | tee -a "$OUT"
  report=$?
  if [[ $result == PASS && $report == 0 ]]; then
    ((passed += 1))
  else
    ((failed += 1))
  fi
}

run "cargo zero tons (must refuse before buying)" 2 node apps/cargo-clearance/cli.js apps/cargo-clearance/examples/zero-tons.json
run "cargo open corridor" 0 node apps/cargo-clearance/cli.js apps/cargo-clearance/examples/open-corridor.json
run "fleet guardrails" 0 env FLEET_MODE=testnet node apps/fleet-budget/src/cli.js apps/fleet-budget/examples/guardrails.json
run "config warning trace (expect VERIFIED)" 0 node apps/config-buyer/cli.js apps/config-buyer/examples/warning-trace.json
printf 'Summary: %s passed, %s failed\n' "$passed" "$failed" | tee -a "$OUT" || exit 1
printf 'saved %s\n' "$OUT"
((failed == 0))
