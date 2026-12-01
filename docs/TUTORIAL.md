# Reproduce and audit a Telegraph run

Use Node.js 22 or later and npm. Run the commands from the repository root at [FILL: submitted revision]. The apps use built-in Node.js modules and bundled code. The offline examples need no account or package installs.

## Reproduce a failure offline

Run `npm test` for the full suite. Run any of these shorter demonstrations on its own. The Fleet result below assumes the default budget caps.

### Cargo Clearance

```bash
env -u TELEGRAPH_API_KEY node apps/cargo-clearance/cli.js apps/cargo-clearance/examples/zero-tons.json
node --test --test-name-pattern='HOLD names the disagreement|Cargo holds answers' apps/cargo-clearance/test/cargo.test.js
```

The first command returns `REFUSED`, exits 2 and creates no ledger. Validation stops before miner discovery. The tests inject replies to show HOLD for conflicting corridor answers and for missing purchase hashes. [Cargo guide](../apps/cargo-clearance/README.md)

### Fleet Budget

```bash
fleet_demo_dir=$(mktemp -d)
env -u TELEGRAPH_API_KEY FLEET_MODE=fixture FLEET_LEDGER_DIR="$fleet_demo_dir" \
  node apps/fleet-budget/src/cli.js apps/fleet-budget/examples/guardrails.json
```

Expect `mode: fixture`. The rover takes the route, the station shows `DISAGREE` and waits to charge, and the router refuses the drone's request on value. The drone shows `UNKNOWN` and stays grounded. Inspect the simulated attempts and refusal in `$fleet_demo_dir/runs/`. The charges and hashes in this mode are synthetic. [Fleet guide](../apps/fleet-budget/README.md)

### Config Buyer

```bash
node --test --test-name-pattern='split answers can produce a proof|Config does not run a candidate' apps/config-buyer/test/config-buyer.test.js
```

The split-vote test runs a real local check with fake Telegraph replies. One candidate passes while the overall decision is HOLD. The missing-evidence test returns `UNKNOWN` and HOLD with no local trial. [Config guide](../apps/config-buyer/README.md)

## Configure a testnet run

1. Use the Anjoman testnet account and faucet instructions at [FILL: confirmed account and faucet URLs]. Claim test USDC, fund the escrow used by your key and check the available balance. Record [FILL: confirmed network, chain ID and escrow/payment route]. The external setup steps and chain are unconfirmed here.
2. Create a testnet API key. Read it into the app's server or CLI environment. The client uses bearer authentication for backend requests. Keep the key out of browser code, task inputs, repositories, screenshots and shared logs. Use public or synthetic inputs.
3. Set the bid-check limits in that same environment. Choose a writable ledger directory and keep it for the later lookup. Record the effective limits with the run.

```bash
read -rsp 'Telegraph testnet API key: ' TELEGRAPH_API_KEY
printf '\n'
export TELEGRAPH_API_KEY
export BUDGET_PER_CALL_USD=0.03
export BUDGET_PER_RUN_USD=0.30
export BUDGET_PER_DAY_USD=2.00
```

These are the code defaults, in test USDC. Each ask bids 0.01. Fleet also checks the input budget and each machine's quota. The caps check bids before dispatch. The provider controls actual charges. Unknown charges reserve the bid. Above-cap or above-bid charges are recorded in full and the answer is excluded. Both stop later purchases in that run. Daily coordination is process-local. Config Buyer can restore charges and reservations from its local ledger.

For hosted reviewer access, restrict the app and saved runs at the deployment boundary. Local and serverless spending POSTs accept the optional `RUN_TOKEN` guard. When enabled, an authenticated proxy can supply `X-Run-Token` for the bundled browser consoles. An empty token setting rejects all run POSTs. [App security summary](../README.md#control-testnet-spend)

## Run one sample on testnet

The configured public read endpoint is `https://devnode.telegraphprotocol.com`. Each app discovers ranked miners and sends `POST /engine/ask/{minerId}` to `https://backend.telegraphprotocol.com` with `intent`, `params` and `maxSpendUsd`. The browser's `POST /api/run` calls the app, which makes the provider requests.

Choose one command. These commands use the funded key and can place paid testnet requests.

| App | Command | What to expect |
| --- | --- | --- |
| Cargo | `node apps/cargo-clearance/cli.js apps/cargo-clearance/examples/open-corridor.json` | A ticket decision of CLEAR, HOLD or REJECT, with reasons, checks, spend per ton and illustrative margin. The sample name describes the test fixture. Live corridor and sanctions results remain unconfirmed. |
| Fleet | `FLEET_MODE=testnet node apps/fleet-budget/src/cli.js apps/fleet-budget/examples/guardrails.json` | Three simulated actions, approval or refusal reasons, reported spend and available evidence. The drone request in this input is refused on value. Live readings determine the other evidence-based actions. |
| Config | `node apps/config-buyer/cli.js apps/config-buyer/examples/warning-trace.json` | VERIFIED requires agreeing usable miner answers and a local pass. The warning-trace check expects a stack trace containing `at emitFixtureWarning`. HOLD exits 2 and includes the available purchase records, issues and any local checks. |

## Audit the run

1. Copy the run ID. Open `runs/<run-id>.jsonl` in the same data directory. Cargo uses `CARGO_LEDGER_DIR` and Fleet uses `FLEET_LEDGER_DIR`, both defaulting locally to the current directory. Config uses `CONFIG_BUYER_DATA_DIR`, defaulting to `apps/config-buyer`.
2. Match the input and closing result to the events. Record the intent, parameters, miner ID, attempt status, reported cost, signal hash and receipt hashes. The app's run ID ties the records together. Capture the ranked miner list separately when documenting selection. The ledgers do not store that list.
3. Treat HTTP 402 as `payment_required`, an unpaid attempt with zero recorded charge and no receipt. Keep it in the failure record. Tally miner events with valid reported charges (`ok: true`) separately from the subset with matching hashes. Count reported charges for unusable paid answers in spend. Record an unknown charge as unresolved and show its reservation separately. Reconcile it with the provider before repeating the purchase.
4. Substitute the run ID below and use the same ledger settings. These commands read public testnet signals. Fleet fixture hashes belong with the fixture evidence.

| App | Hash lookup command |
| --- | --- |
| Cargo | `node apps/cargo-clearance/cli.js --verify RUN_ID` |
| Fleet | `node apps/fleet-budget/src/cli.js --verify-ledger RUN_ID` |
| Config | `node apps/config-buyer/cli.js --verify-ledger RUN_ID` |

The lookup calls `GET /engine/v1/signal/{hash}`. A row is `verified` when the response identifies the same signal and the full receipt-hash set matches. An unresolved charge or missing local hashes yields `pending_verification`. A differing or incomplete lookup yields `mismatch`. A 404 yields `not_found`. Other lookup failures yield `error`. Each of those four statuses gives a nonzero exit. An empty result means there were no eligible rows. The check covers reported hashes. Receipt amounts, settlement and payload rehashing are outside its scope.

For the submission, capture [FILL: redacted typed requests, miner identities and ranking], [FILL: live purchase count and counting rule], [FILL: signal/receipt hashes, lookup outputs and redacted ledger], [FILL: total and app-specific test USDC spend] and [FILL: end-to-end elapsed time and measurement method]. For CLI timing, measure from command start to process exit and record the Node version. Label live, fixture and injected-test evidence at the point of use. Report a failure, including its reason and resulting decision. See each app's submission draft for its video and reviewer instructions.

The ledger records local run events. Durability, hosted execution, actual network coverage and independent adoption require separate evidence. Report a reproducible case with redacted input and output at [FILL: feedback link].
