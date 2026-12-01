# Fleet Budget

One router buys Telegraph intelligence for a simulated delivery rover, solar charging station and inspection drone. It checks expected value, quotas and a shared budget, then records why each machine proceeds or uses its fallback. Telegraph Hackathon Season II · Apps & Agents · Mission 11, Autonomous Systems.

## Try a fixture

Use Node.js 22 or later from the repository root. The app uses bundled code and needs no package installs. Choose the CLI or local console.

```bash
fleet_demo_dir=$(mktemp -d)
env -u TELEGRAPH_API_KEY FLEET_MODE=fixture FLEET_LEDGER_DIR="$fleet_demo_dir" \
  node apps/fleet-budget/src/cli.js apps/fleet-budget/examples/guardrails.json
env -u TELEGRAPH_API_KEY FLEET_MODE=fixture FLEET_LEDGER_DIR="$fleet_demo_dir" \
  node apps/fleet-budget/server.js
```

Open `http://127.0.0.1:8787`, choose a scenario and select **Run fleet**. **Edit run input** shows the budget, quotas, sites and loss estimates. Set `PORT` or `HOST` to change the local bind. Fixture charges and hashes are synthetic.

These results assume the default budget caps.

| Fixture | Expected decisions |
| --- | --- |
| [Balanced](examples/balanced.json) | All three machines get agreeing evidence. |
| [Tight budget](examples/tight-budget.json) | The rover buys its check. The station and drone hold when the shared run budget blocks theirs. |
| [Guardrails](examples/guardrails.json) | The rover takes the route. The station shows DISAGREE and waits to charge. The router refuses the drone's request on value, leaving it grounded with UNKNOWN. |

For live use, follow the [testnet setup](../../docs/TUTORIAL.md#configure-a-testnet-run), keep the funded `TELEGRAPH_API_KEY` in the router environment, and choose the mode explicitly.

```bash
FLEET_MODE=testnet node apps/fleet-budget/src/cli.js apps/fleet-budget/examples/guardrails.json
```

Set the same mode on the server for the live console. Without an explicit mode, the CLI uses fixture and the server chooses testnet when the key is set, fixture otherwise. Use public locations. Live answers, costs and timings are unconfirmed.

## API and decisions

Send a JSON run input to `POST /api/run` with `Content-Type: application/json`, up to 16 KiB. The input includes `budgetUsd`, a scenario and each machine's settings, quota and estimated loss. The scenario selects the responses only in fixture mode. [Tight-budget request](examples/tight-budget.json) · [Input schema](schema/input.schema.json) · [Output schema](schema/output.schema.json)

A completed run returns HTTP 200 even if every machine holds. The response includes each action, verdict and reason, shared spend and available receipt rows. Invalid input returns 400. Operational errors return 500. The local server reads saved results at `GET /api/runs/<runId>`. The Vercel handler uses the same POST contract. Hosted execution is unconfirmed.

The router starts three Node.js child processes with empty environments and serves them in rover, station, drone order over IPC. It keeps the key and owns purchasing. This order determines access to the shared budget. A check needs estimated loss strictly greater than the full bid, plus enough quota and run budget.

| Machine | Evidence required | Policy after agreement |
| --- | --- | --- |
| Rover | Two route durations within 120 seconds | Take the route at 0–1,800 seconds. |
| Station | Three grid prices within 5 USD/MWh | Charge at or below 65 USD/MWh. |
| Drone | Two temperatures within 2 °C or the Fahrenheit equivalent | Fly the simulated inspection at 5–35 °C. |

Refusal or insufficient usable evidence yields UNKNOWN. DISAGREE, UNKNOWN and failed checks lead to the machine's fallback. A confirmed action based on agreement counts as useful, including an agreed decision to wait. Cost per useful outcome uses all valid reported charges and is `null` when there are no useful outcomes.

## Budget and ledger

Each miner bid is 0.01 test USDC. The rover and drone each need a 0.02 total bid, and the station needs 0.03. Set `BUDGET_PER_CALL_USD`, `BUDGET_PER_RUN_USD` and `BUDGET_PER_DAY_USD` for caps defaulting to 0.03, 0.30 and 2.00 test USDC. The effective run cap is the lower of the environment cap and the input budget. The router also checks each machine's per-run quota. The UTC-day store is process-local and separates testnet and fixture charges.

HTTP 402 logs an unpaid attempt with zero recorded charge and no receipt. An unknown charge reserves the bid. An above-cap or above-bid charge is logged in full and its answer excluded. Both stop later purchases in the run. The provider controls actual charges.

The ledger is `runs/<runId>.jsonl` under `FLEET_LEDGER_DIR`, the working directory by default locally and a temporary directory on Vercel. Read the input line, per-miner attempts and refusals, and closing response. Sum reported charges on successful event rows to reconcile `budget.spentUsd`. Reservations reduce available budget separately.

```bash
node apps/fleet-budget/src/cli.js --verify-ledger RUN_ID
```

Use the same ledger directory and a testnet run ID. See what this lookup verifies in the [audit guide](../../docs/TUTORIAL.md#audit-the-run).

The actions are simulations. The sample sites, loss estimates and thresholds are demo inputs. Temperature alone drives the simulated drone rule. Live weather discovery requires a supported location and numeric temperature with units. An unfamiliar schema or insufficient miners holds the affected machine. Hosted accounting needs durable shared storage for persistence and coordination.

Authenticate hosted access and protect the purchase POST with server-side `RUN_TOKEN`. The bundled browser needs a trusted proxy to supply `X-Run-Token` when enabled. [Security setup](../../docs/TUTORIAL.md#configure-a-testnet-run) · [Submission draft](SUBMISSION_DRAFT.md)
