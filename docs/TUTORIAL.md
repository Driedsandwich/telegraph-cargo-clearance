# Reproduce and audit a Telegraph run

Use Node.js 22 or later and npm. Run the commands from the repository root. The final submission revision is unconfirmed [FILL: submitted revision]. The apps use built-in Node.js modules and bundled code. The offline examples need Bash, `env -u`, `mktemp` and writable temporary space.

## Reproduce a failure offline

Start with the [root guide](../README.md#try-it-offline) for the three keyless CLI blocks and full test suite. The Cargo refusal and Config HOLD each exit 2. The blocks check that exit code so they can run in a Bash session with `set -e`. Fleet exits 0 and writes five fixture purchase rows and a drone refusal. Use the app guides to [sum the Fleet fixture ledger](../apps/fleet-budget/README.md#budget-and-ledger) or [check the Config HOLD ledger](../apps/config-buyer/README.md#budget-and-evidence).

For more failure cases, run these tests with injected responses.

```bash
env -u TELEGRAPH_API_KEY node --test-name-pattern='HOLD names the disagreement|Cargo holds answers' \
  apps/cargo-clearance/test/cargo.test.js
```

Cargo reports two passing tests and exits 0. The tests assert HOLD for conflicting corridor answers and for missing purchase hashes.

```bash
env -u TELEGRAPH_API_KEY node --test-name-pattern='split answers can produce a proof|Config does not run a candidate' \
  apps/config-buyer/test/config-buyer.test.js
```

Config reports two passing tests and exits 0. The split-vote test runs a real local check with fake Telegraph replies. One candidate passes while the overall decision is HOLD. The missing-evidence test asserts `UNKNOWN` and HOLD with no local trial.

## Configure a testnet run

1. Create an Anjoman account at https://anjoman.ai/, claim test USDC at https://anjoman.ai/dashboard/faucet (5 USDC per account every 24 hours, no real value), deposit it to escrow from the same page (**Add to escrow**), and create a key at https://anjoman.ai/dashboard/api-keys. Calls made with the key are paid from the escrow balance; `GET /engine/escrow/balance` with the key shows `effectiveBalance` and `unbilled`. Receipts come back with `rail: escrow`, `settlement: epoch` and `chain: telegraph`.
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
4. Use the command for your app and paste the testnet run ID when prompted. Run it with the same ledger directory settings. The commands read public testnet signals and require connectivity. Fleet fixture hashes belong with the fixture evidence. [Cargo lookup](../apps/cargo-clearance/README.md#inspect-the-ledger) · [Fleet lookup](../apps/fleet-budget/README.md#budget-and-ledger) · [Config lookup](../apps/config-buyer/README.md#budget-and-evidence)

For rows with lookup evidence, the verifier calls `GET /engine/v1/signal/{hash}`. A row is `verified` when the response identifies the same signal and the full receipt-hash set matches. An unresolved charge or missing local hashes yields `pending_verification`. A differing or incomplete lookup yields `mismatch`. A 404 yields `not_found`. Other lookup failures yield `error`. Each of those four statuses gives a nonzero exit. An empty result `[]` exits 0 with zero hashes checked, as in the Config HOLD ledger. The check covers reported hashes. Receipt amounts, settlement and payload rehashing are outside its scope.

For the submission, capture [FILL: redacted typed requests, miner identities and ranking], [FILL: live purchase count and counting rule], [FILL: signal/receipt hashes, lookup outputs and redacted ledger], [FILL: total and app-specific test USDC spend] and [FILL: end-to-end elapsed time and measurement method]. For CLI timing, measure from command start to process exit and record the Node version. Label live, fixture and injected-test evidence at the point of use. Report a failure, including its reason and resulting decision. See each app's submission draft for its video and reviewer instructions.

The ledger records local run events. Durability, hosted execution, actual network coverage and independent adoption require separate evidence. Report a reproducible case with redacted input and output at [FILL: feedback link].
