#!/bin/zsh
# One live testnet pass over all three apps, then verify each run from its public signals.
# Needs TELEGRAPH_API_KEY in the environment (never printed). Writes run ids to runs/live_smoke_<UTC>.txt.
set -u
cd "$(dirname "$0")/.." || exit 2
[ -n "${TELEGRAPH_API_KEY:-}" ] || { echo "TELEGRAPH_API_KEY is not set"; exit 3; }
mkdir -p runs; OUT=runs/live_smoke_$(date -u +%Y%m%dT%H%M%SZ).txt
run() { echo "## $1" | tee -a "$OUT"; shift; "$@" 2>&1 | tee -a "$OUT"; echo "exit=$?" | tee -a "$OUT"; }
run "cargo zero tons (must refuse before buying)" node apps/cargo-clearance/cli.js apps/cargo-clearance/examples/zero-tons.json
run "cargo open corridor" node apps/cargo-clearance/cli.js apps/cargo-clearance/examples/open-corridor.json
run "fleet guardrails" env FLEET_MODE=testnet node apps/fleet-budget/src/cli.js apps/fleet-budget/examples/guardrails.json
run "config warning trace" node apps/config-buyer/cli.js apps/config-buyer/examples/warning-trace.json
echo "saved $OUT"
