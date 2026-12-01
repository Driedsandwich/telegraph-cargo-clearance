# Fleet Budget

One router buys Telegraph intelligence for a simulated delivery rover, solar charging station and inspection drone. It checks expected value, quotas and a shared budget, then records why each machine proceeds or uses its fallback. Telegraph Hackathon Season II · Apps & Agents · Mission 11, Autonomous Systems.

## Try a fixture

Use Node.js 22 or later from the repository root. The app uses bundled code and needs no package installs. Start with the [Guardrails CLI](../../README.md#fleet-budget). It exits 0 with five simulated purchases and 0.05 test USDC in simulated spend. To try the other scenarios, run the block with `scenario=balanced` or change the first line to `scenario=tight-budget`.

```bash
scenario=balanced
scenario_dir=$(mktemp -d) &&
env -u TELEGRAPH_API_KEY -u BUDGET_PER_CALL_USD -u BUDGET_PER_RUN_USD -u BUDGET_PER_DAY_USD \
  FLEET_MODE=fixture FLEET_LEDGER_DIR="$scenario_dir" \
  node apps/fleet-budget/src/cli.js "apps/fleet-budget/examples/$scenario.json"
```

All three fixture CLI runs exit 0 with the default budget caps. The counts and charges below are synthetic.

| Fixture | Simulated purchases | Simulated spend (test USDC) | Expected decisions |
| --- | ---: | ---: | --- |
| [Balanced](examples/balanced.json) | 7 | 0.07 | All three machines get agreeing evidence. |
| [Tight budget](examples/tight-budget.json) | 2 | 0.02 | The rover buys its check. The station and drone hold when the shared run budget blocks theirs. |
| [Guardrails](examples/guardrails.json) | 5 | 0.05 | The rover takes the route. The station shows DISAGREE and waits to charge. The router refuses the drone's request on value, leaving it grounded with UNKNOWN. |

## Open the local console

```bash
env -u TELEGRAPH_API_KEY FLEET_MODE=fixture node apps/fleet-budget/server.js
```

Open `http://127.0.0.1:8787` in a browser, choose a scenario and select **Run fleet**. **Edit run input** shows the budget, quotas, sites and loss estimates. The server needs permission to listen on localhost and a free port. Run it in its own terminal, use Ctrl+C to stop it before switching apps, or set a different `PORT`. Fleet also accepts `HOST` to set the bind address. If localhost is unavailable, run the fixture CLI.

## Run a testnet purchase

For live use, follow the [testnet setup](../../docs/TUTORIAL.md#configure-a-testnet-run), keep the funded `TELEGRAPH_API_KEY` in the router environment, and choose the mode explicitly.

```bash
FLEET_MODE=testnet node apps/fleet-budget/src/cli.js apps/fleet-budget/examples/guardrails.json
```

Set the same mode on the server for the live console. Without an explicit mode, the CLI uses fixture and the server chooses testnet when the key is set, fixture otherwise. Use public locations. Live answers, costs and timings are unconfirmed.

## API and decisions

Send a JSON run input to `POST /api/run` with `Content-Type: application/json`, up to 16 KiB. The input includes `budgetUsd`, a scenario and each machine's settings, quota and estimated loss. The scenario selects the responses only in fixture mode. [Tight-budget request](examples/tight-budget.json) · [Input schema](schema/input.schema.json) · [Output schema](schema/output.schema.json)

A completed run returns HTTP 200 even if every machine holds. The response includes each action, verdict and reason, shared spend and available receipt rows. Invalid input returns 400. Operational errors return 500. The local server reads saved results at `GET /api/runs/<runId>`. The Vercel handler uses the same POST contract. Hosted execution is unconfirmed.

In the tight-budget fixture response, the station's router reason is `Shared run budget has 0.00 test USDC left. This check needs 0.03 test USDC.`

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

The ledger is `runs/<runId>.jsonl` under `FLEET_LEDGER_DIR`, the working directory by default locally and a temporary directory on Vercel. Read the input line, per-miner attempts and refusals, and closing response. Reservations reduce available budget separately.

After the [Guardrails CLI block](../../README.md#fleet-budget), run this in the same shell to compare successful fixture events with the closing budget.

```bash
fleet_run_id=$(node -p 'JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).runId' \
  "$fleet_demo_dir/result.json") &&
node - "$fleet_demo_dir/runs/$fleet_run_id.jsonl" <<'NODE'
const { readFileSync } = require('node:fs');
const rows = readFileSync(process.argv[2], 'utf8').trim().split('\n').map(JSON.parse);
const purchases = rows.filter((row) => row.ok === true);
const spent = purchases.reduce((sum, row) => sum + row.costUsd, 0);
console.log('Simulated purchases:', purchases.length);
console.log('Event spend:', spent.toFixed(2), 'test USDC');
console.log('Closing spend:', rows.at(-1).summary.budget.spentUsd.toFixed(2), 'test USDC');
NODE
```

Expect exit 0, `Simulated purchases: 5`, `Event spend: 0.05 test USDC` and `Closing spend: 0.05 test USDC`.

```bash
env -u TELEGRAPH_API_KEY node --test-name-pattern='^Fleet saves decisions and verifiable receipts without the free-form locations$' \
  apps/fleet-budget/test/fleet.test.js
```

Expect one pass and exit 0. The test asserts two matching hash lookups against injected responses for its own rover-only fixture. [Fleet ledger assertions](test/fleet.test.js#L316)

For a testnet hash lookup, use the same ledger directory and paste the testnet run ID at the prompt. This lookup requires testnet connectivity. [Audit guide](../../docs/TUTORIAL.md#audit-the-run)

```bash
read -r -p 'Fleet testnet run ID: ' run_id &&
node apps/fleet-budget/src/cli.js --verify-ledger "$run_id"
```

The actions are simulations. The sample sites, loss estimates and thresholds are demo inputs. Temperature alone drives the simulated drone rule. Live weather discovery requires a supported location and numeric temperature with units. An unfamiliar schema or insufficient miners holds the affected machine. Hosted accounting needs durable shared storage for persistence and coordination.

Authenticate hosted access and protect the purchase POST with server-side `RUN_TOKEN`. The bundled browser needs a trusted proxy to supply `X-Run-Token` when enabled. [Security setup](../../docs/TUTORIAL.md#configure-a-testnet-run) · [Submission draft](SUBMISSION_DRAFT.md)
