# Fleet budget

Fleet budget routes intelligence requests from a simulated delivery rover, solar charging station, and inspection drone through one router with a shared spending limit. The router cross-checks miner answers before the machines choose their actions over IPC and records all purchases, refusals, and failed attempts in a ledger.

Telegraph Hackathon Season II · Apps & Agents · Mission 11, Autonomous Systems.

## Prerequisites and setup

Use the workspace root and Node.js 22 or newer. The app uses built-in Node modules and the bundled `packages/core`.

Fixture mode runs offline with a fake transport and needs no account. For an actual testnet run, create an Anjoman account, claim test USDC from the faucet, deposit it into Telegraph escrow, and create an API key. Export the key as `TELEGRAPH_API_KEY` in the router's environment and set `FLEET_MODE=testnet`. Use public site names and locations because requests to Telegraph are public.

```sh
export TELEGRAPH_API_KEY='your-testnet-key'
export FLEET_MODE=testnet
```

## Run the CLI or console

Run these commands from the workspace root. Use `FLEET_MODE=fixture` for a deterministic offline demo even when your shell is configured for testnet.

```sh
FLEET_MODE=fixture node apps/fleet-budget/src/cli.js apps/fleet-budget/examples/guardrails.json
FLEET_MODE=fixture node apps/fleet-budget/server.js
npm test
```

Open [the local console](http://127.0.0.1:8787), choose a scenario, and select **Run fleet**. **Edit run input** exposes the budget, quotas, public sites, and loss estimates. The server binds to `127.0.0.1` by default. Override `PORT` or `HOST` as needed.

| Fixture | Outcome |
| --- | --- |
| [Balanced shift](examples/balanced.json) | All three obtain agreeing evidence. Seven purchases cost $0.07 in simulated test USDC. |
| [Tight budget](examples/tight-budget.json) | The rover spends $0.02. The station and drone hold when the router refuses their checks. |
| [Guardrails](examples/guardrails.json) | The rover takes the route. Three grid prices disagree and the station waits. The drone stays grounded following a refusal on value. Five purchases cost $0.05. |

## JSON API

Send `Content-Type: application/json` to `POST /api/run`. The request below is the tight-budget fixture. The same POST contract is available through [the Vercel Node handler](api/run.js), which imports the shared router from the workspace. Use the local server for the console and saved-run GET endpoint.

```json
{
  "budgetUsd": 0.02,
  "scenario": "tight-budget",
  "machines": {
    "rover": {
      "origin": "Port of Long Beach",
      "destination": "Long Beach Convention Center",
      "quotaUsd": 0.02,
      "estimatedLossUsd": 0.45
    },
    "station": {
      "node_or_zone": "CAISO SP15",
      "interval_start": "2026-07-15T17:00:00Z",
      "quotaUsd": 0.03,
      "estimatedLossUsd": 0.30
    },
    "drone": {
      "site": "Long Beach Airport, CA",
      "quotaUsd": 0.02,
      "estimatedLossUsd": 0.25
    }
  }
}
```

A completed run returns HTTP 200, including runs where every machine holds. An excerpt from the tight-budget fixture is shown below. A full response contains three machine records and a receipt for each confirmed purchase.

```json
{
  "runId": "13d7f05f-4f8c-4b82-bb6f-baacf82ced42",
  "network": "testnet",
  "mode": "fixture",
  "scenario": "tight-budget",
  "budget": { "requestedUsd": 0.02, "limitUsd": 0.02, "spentUsd": 0.02, "remainingUsd": 0 },
  "usefulOutcomes": 1,
  "costPerUsefulOutcomeUsd": 0.02,
  "machines": [
    {
      "id": "station",
      "router": {
        "status": "refused",
        "code": "per_run",
        "reason": "Shared run budget has $0.00 left. This check needs $0.03."
      },
      "action": "Wait to charge",
      "verdict": "UNKNOWN",
      "value": null,
      "costUsd": 0
    }
  ]
}
```

`GET /api/runs/:id` on the local server returns the full saved response or HTTP 404. Invalid POST input returns HTTP 400. Internal errors return HTTP 500. Error responses have one string field, `error`. See the [input schema](schema/input.schema.json) and [output schema](schema/output.schema.json) for the full machine contract. `scenario` selects the mock responses in fixture mode and labels the run in either mode. Input budget, quota, and loss values use decimal USD with up to six fractional digits.

## Decisions, spending, and costs

The router starts three distinct Node child processes, with empty environments, then serves their requests in rover, station, drone order. Each process sends its intent, public parameters, decision, safe action, and estimated loss. The router approves a check if the supplied loss estimate is strictly greater than the maximum total bid and the check fits the machine quota and remaining run budget. A quota is expressed in USD per machine per run. The router owns the shared core `Budget`, Telegraph client, and ledger.

| Machine | Required agreement | Simulated action threshold |
| --- | --- | --- |
| Rover | Two numeric `duration` values within 120 seconds | Take the route for a duration from 0 to 1,800 seconds. |
| Station | Three numeric `lmp_usd_per_mwh` values within 5 USD/MWh | Charge from the grid at or below 65 USD/MWh. |
| Drone | Two temperatures within 2 °C or the Fahrenheit equivalent | Fly the inspection from 5 to 35 °C. |

A refusal, failed purchase, unknown field, or disagreement holds the machine at its safe action. The explanation identifies the affected input. A useful outcome is an action backed by full agreement, including a decision to wait when the agreed readings fall outside the action threshold. Cost per useful outcome is the total confirmed cost divided by that count, or `null` when the count is zero.

This app is **testnet only**. Fixture charges are simulated. The bid is $0.01 in test USDC per miner, up to $0.02 for the rover or drone and $0.03 for the station. Each paid request goes through the core budget guard. Confirmed charges use the service's returned cost. HTTP 402 is a ledger failure with zero cost and no receipt row.

| Cap | Environment | Default |
| --- | --- | --- |
| Per call | `BUDGET_PER_CALL_USD` | $0.03 |
| Per run | `BUDGET_PER_RUN_USD` | $0.30 |
| Per UTC day, in this router process | `BUDGET_PER_DAY_USD` | $2.00 |

The run cap is the lower of the requested run budget and the environment limit. The daily cap applies to each miner purchase and can interrupt a check partway through. A mid-check interruption leaves the machine at its safe action and preserves any earlier receipts.

## Audit a run from its ledger

Copy the run ID from the CLI or console's **Run JSON** link. The core writes `runs/<runId>.jsonl` beneath `FLEET_LEDGER_DIR`, which defaults to the current working directory locally and a temporary directory on Vercel. Read the start line for inputs, the event lines for per-miner charges and refusal reasons, and the close line for the response. Compare the sum of successful event charges to `budget.spentUsd`.

From the workspace root, use the core's `verifyRun` for real testnet receipts. It performs public signal lookups and reports their status and ledger line numbers.

```sh
RUN_ID='replace-with-testnet-run-id' node --input-type=module <<'JS'
import { Ledger } from './packages/core/src/ledger.js';
import { Telegraph } from './packages/core/src/telegraph.js';
import { ledgerDirectory } from './apps/fleet-budget/src/run.js';

const ledger = new Ledger(ledgerDirectory());
console.log(await ledger.verifyRun(process.env.RUN_ID, new Telegraph()));
JS
```

The fixture hashes are synthetic and can be checked offline with the test fake fetch. The console links signal hashes to the Telegraph testnet node. Core verification checks that each referenced signal resolves.

## Known limitations

- The app produces simulated choices for all three machines. Flight decisions consider temperature alone. Sites, thresholds, and loss estimates come from the demo configuration and policies. Fixture answers are fixed for each scenario.
- The live intent shapes, route duration units, miner coverage, and actual prices are unconfirmed. The rover accepts numeric seconds as its simulation convention. For weather, the router reads the public intent metadata and accepts a supported string location parameter and a numeric Celsius or Fahrenheit result. An unfamiliar schema or an unavailable miner list holds the machine.
- The order is fixed for reproducibility. Budget access follows that order, and a failed check requires a new run. The core day-spend store is in memory and Vercel ledger storage is ephemeral. Shared durable storage and an authenticated deployment boundary are needed for multi-instance live use.
- Spending relies on Telegraph honoring the per-miner `maxSpendUsd` bid. If Telegraph reports a charge above the bid, the app records the full cost, holds the affected machine, and stops buying for that run. The core budget can account for an overage after confirmation.
- Hosted Vercel execution and browser rendering remain unverified. The handler is exercised locally with the offline transport.

## Commercial answers · draft

1. **Who is it for?** Operators and developers of small fleets that share a budget for outside information across different machine types.
2. **What does it improve?** It makes intelligence spend and fallback decisions visible in one run. Baseline spend, avoided losses, and changes in completion rate are [TO FILL AFTER LIVE RUN].
3. **What works today?** Three simulated workers exchange requests and decisions over IPC. The offline console, CLI, JSON endpoint, budget gates, cross-checks, and receipt ledger are exercised locally.
4. **Why adopt it and what remains before production?** It offers one place to set spending limits and inspect the evidence behind a decision. Live miner coverage, prices, latency, durable accounting, access control, and machine-specific safety checks still need validation. Measured operating costs and latency are [TO FILL AFTER LIVE RUN].
5. **How can someone try it, and who maintains it?** Start with the fixture commands above and use an Anjoman testnet account when ready to measure a live run. The repository owner can designate a maintainer before any pilot. A named owner and support arrangement are [TO FILL AFTER LIVE RUN].
