# Telegraph Receipts

> **Cargo Clearance entry** (Mission 08 Commodities, Telegraph Hackathon Season II, Apps track). The app lives in [`apps/cargo-clearance`](apps/cargo-clearance). It shares `packages/core` with two sibling entries, so this repository carries the same workspace as [telegraph-receipts](https://github.com/Driedsandwich/telegraph-receipts). Demo video: [cargo-clearance.mp4](https://github.com/Driedsandwich/telegraph-receipts/releases/download/demo-videos-h2/cargo-clearance.mp4).

Three Telegraph Hackathon Season II Apps & Agents entries use testnet intelligence to make decisions with traceable costs. Each app asks named miners, checks the answers it can use, and records purchase attempts, reported charges and available evidence.

| App | Mission | What to inspect |
| --- | --- | --- |
| [Cargo Clearance](apps/cargo-clearance/README.md) | 08 · Commodities | A cargo ticket decision, the check behind it and intelligence cost per ton. [Submission draft](apps/cargo-clearance/SUBMISSION_DRAFT.md) |
| [Config Buyer](apps/config-buyer/README.md) | 10 · Model Economy | A Node.js setting, its local verifier output and cost per verified configuration. [Submission draft](apps/config-buyer/SUBMISSION_DRAFT.md) |
| [Fleet Budget](apps/fleet-budget/README.md) | 11 · Autonomous Systems | Three simulated machine decisions, their fallbacks and the spend from one shared budget. [Submission draft](apps/fleet-budget/SUBMISSION_DRAFT.md) |

## Try it offline

Run these Bash blocks from the repository root with Node.js 22 or later, `env -u`, `mktemp` and a writable temporary directory. Use npm for the full suite. The examples use bundled code and need no API key, account, network access or package installs. The results below were checked on Node.js 26.13.0 with npm 11.20.0. The earlier reviewer run also passed the full suite on Node.js 22.23.4 for its reviewed revision.

### Fleet Budget

```bash
fleet_demo_dir=$(mktemp -d) &&
env -u TELEGRAPH_API_KEY -u BUDGET_PER_CALL_USD -u BUDGET_PER_RUN_USD -u BUDGET_PER_DAY_USD \
  FLEET_MODE=fixture FLEET_LEDGER_DIR="$fleet_demo_dir" \
  node apps/fleet-budget/src/cli.js apps/fleet-budget/examples/guardrails.json > "$fleet_demo_dir/result.json" &&
cat "$fleet_demo_dir/result.json"
```

The CLI exits **0** and prints JSON with `mode: "fixture"`, five simulated purchases in `receipts`, `budget.spentUsd: 0.05` and `budget.remainingUsd: 0.02` in test USDC. The rover shows `AGREE` and `Take route now`. The station shows `DISAGREE` and `Wait to charge`. The drone request is refused with router code `value`, leaving it at `UNKNOWN` and `Keep drone grounded`. Charges and hashes are synthetic. The ledger is under `$fleet_demo_dir/runs/` and named with the JSON `runId`. [Read the fixture ledger](apps/fleet-budget/README.md#budget-and-ledger)

### Cargo Clearance

```bash
cargo_status=0
env -u TELEGRAPH_API_KEY node apps/cargo-clearance/cli.js apps/cargo-clearance/examples/zero-tons.json ||
  cargo_status=$?
printf 'Cargo CLI exit: %s\n' "$cargo_status"
test "$cargo_status" -eq 2
```

The CLI prints `decision: "REFUSED"`, `reason: "Tons must be a positive number."`, `runId: null` and `economics.totalCostTestUsdc: 0`. It exits **2** before discovery, purchase or ledger creation. The Bash block captures that expected exit and succeeds.

```bash
env -u TELEGRAPH_API_KEY node --test-name-pattern='^CLEAR buys three sanctions and two corridor answers through the core picker$' \
  apps/cargo-clearance/test/cargo.test.js
```

Expect **1 pass, 0 failures**, exit **0**. The named test asserts a `CLEAR` decision, five simulated buys (three sanctions and two corridor), 0.05 test USDC in simulated charges, a saved ledger closing with `CLEAR` and five matching hash lookups against injected responses. The runner prints the test result. [Cargo CLEAR assertions](apps/cargo-clearance/test/cargo.test.js#L85)

### Config Buyer

```bash
config_demo_dir=$(mktemp -d) && (
  config_status=0
  env -u TELEGRAPH_API_KEY -u BUDGET_PER_CALL_USD -u BUDGET_PER_RUN_USD -u BUDGET_PER_DAY_USD \
    CONFIG_BUYER_DATA_DIR="$config_demo_dir" \
    node apps/config-buyer/cli.js apps/config-buyer/examples/warning-trace.json > "$config_demo_dir/result.json" ||
    config_status=$?
  cat "$config_demo_dir/result.json" &&
  printf 'Config CLI exit: %s\n' "$config_status" &&
  test "$config_status" -eq 2
)
```

The CLI exits **2** with `decision: "HOLD"`, `verdict: "UNKNOWN"`, issue code `missing_key`, `totalCostUsd: 0`, `purchases: []` and `checks: []`. It writes a ledger with `start` and `close` rows under `$config_demo_dir/runs/`. The Bash block captures that expected exit and succeeds.

```bash
env -u TELEGRAPH_API_KEY node --test-name-pattern='^each catalogue verifier has one passing candidate and checks real output$' \
  apps/config-buyer/test/config-buyer.test.js
```

Expect **1 pass, 0 failures**, exit **0**. The test runs the bundled verifier in local Node.js child processes and asserts one passing candidate for each of the five catalogue tasks, including `--trace-warnings` for `warning-trace`. The runner prints the test result. [Config verifier assertions](apps/config-buyer/test/config-buyer.test.js#L97)

### Full test suite

```bash
env -u TELEGRAPH_API_KEY npm test
```

Expect exit **0**. The default runner reported six passing test files and zero failures. The browser consoles require a browser and permission to listen on localhost. All three servers default to port 8787. Stop the current server before switching apps, or set a different `PORT` and use a separate terminal for each server. Use the CLI and tests above when localhost is unavailable. [Tutorial](docs/TUTORIAL.md)

## Follow the evidence

All three apps reuse the same Telegraph client, ranked-miner selection, budget gate, cross-check and JSONL ledger. They send the same typed request to each selected miner for a check. The cross-check returns `AGREE`, `DISAGREE` or `UNKNOWN`. Too few usable answers produce `UNKNOWN`. Responses with missing signal or receipt hashes are marked `pending_verification` and excluded from the comparison. Agreement describes the selected answers. Source independence and correctness require separate evidence. [Shared core](packages/core/README.md)

When the ranked list is longer than the requested count, the picker keeps the leading miners except for one slot. The run ID selects that slot from outside the top group. Record the live ranking separately if you want to reproduce the selection.

HTTP 402 is an unpaid attempt with zero recorded charge and no receipt. Use successful response records and matching signal and receipt hashes as purchase evidence. The verifier checks reported hashes against the testnet node. Settlement, receipt amounts and answer accuracy require separate evidence. [Evidence walkthrough](docs/TUTORIAL.md#audit-the-run)

## Control testnet spend

- Each miner bid is 0.01 test USDC. Default bid-check caps are 0.03 per call, 0.30 per run and 2.00 per UTC day. Decimal overrides accept up to six fractional digits. Fleet also applies the requested run budget and per-machine quotas.
- The provider charges the account. An unknown charge reserves the bid. A reported charge above a cap or the bid is recorded in full and its answer is excluded. Both stop later purchases in that run.
- Cargo and Fleet keep daily totals in process memory. Fleet separates fixture and testnet totals. Config also restores charges and reservations from its local ledger. Account-wide limits require coordination across processes and hosts.
- Keep `TELEGRAPH_API_KEY` in the CLI or server environment. Use public inputs for Telegraph and redact keys, run tokens and private information from shared evidence. A server-side `RUN_TOKEN` protects `POST /api/run` with a matching `X-Run-Token` header. The bundled browsers need an authenticated proxy to supply that header. [Setup and limits](docs/TUTORIAL.md#configure-a-testnet-run)

Live spend, timings, receipt evidence and reviewer access belong in the [FILL] fields of each submission draft.

## License

MIT. [License](LICENSE)
