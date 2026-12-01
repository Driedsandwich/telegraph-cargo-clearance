# Cargo Clearance

Cargo Clearance screens a single physical-commodity ticket for counterparty and optional vessel sanctions matches and for the interruption of commercial shipping between its ports. It shows a desk decision, the measured testnet intelligence spend and margin impact, and the signal and receipts returned for each purchase.

Telegraph Hackathon Season II · Apps & Agents · Mission 08, Commodities — “P&L per unit of intelligence purchased, cargo and counterparty provenance with a receipt on every check.”

## Prerequisites and setup

Use Node.js `>=22` and npm for the workspace test command. The app has no npm dependencies.

1. Create an Anjoman account.
2. Claim test USDC from the faucet.
3. Deposit the test USDC into your Telegraph testnet escrow.
4. Create a testnet API key and set `TELEGRAPH_API_KEY` in your server or CLI environment.

```bash
read -rsp 'Telegraph testnet API key: ' TELEGRAPH_API_KEY
printf '\n'
export TELEGRAPH_API_KEY
```

Use **testnet only**. Core uses `https://devnode.telegraphprotocol.com` for public reads and `https://backend.telegraphprotocol.com` for purchases. Only the service uses the key. Telegraph questions are public. Use public company, vessel and port names and keep personal data and confidential cargo details out of the ticket. Only the screened names and the corridor question go to Telegraph. The local ledger includes the full ticket and its buy and sell prices.

## Run it

From the workspace root, run the zero-ton refusal offline or use a funded testnet key for a ticket that buys checks.

```sh
node apps/cargo-clearance/cli.js apps/cargo-clearance/examples/zero-tons.json
node apps/cargo-clearance/cli.js apps/cargo-clearance/examples/open-corridor.json
node apps/cargo-clearance/server.js
npm test
```

The desk listens at `http://127.0.0.1:8787` by default. Set `PORT` to change the port. The static sample is at `/mockup.html`. For the Vercel Node handler at `api/run.js`, use the app as the project root and include source files outside that directory so the function can load `packages/core`. If hosting the web UI in the same project, serve `web` as the static output. Restrict access to any hosted endpoint that can spend an account’s test balance.

Set `RUN_TOKEN` on the server to require a matching `X-Run-Token` header on `POST /api/run`. Unset it to use the default demo behavior.

The examples contain illustrative trade inputs. Current corridor conditions, the current listing status of PDVSA, and live miner answers are not yet verified. The tests simulate a match on the named public entity and an unresolved answer for a far-future laycan.

| Example | Scenario used offline |
| --- | --- |
| [open-corridor.json](examples/open-corridor.json) | A Rio Tinto iron ore ticket with a simulated open corridor and no match. |
| [sanctions-screen.json](examples/sanctions-screen.json) | A PDVSA crude oil ticket with a simulated counterparty match. |
| [zero-tons.json](examples/zero-tons.json) | A zero-ton ticket refused before any fetch. |
| [unresolved-corridor.json](examples/unresolved-corridor.json) | A future-dated ticket with a simulated unresolved corridor. |

## Call the API

Send one ticket as `application/json` to `POST /api/run`. Tons are metric tons and prices are USD per ton. Omit `vessel` or use an empty string when the vessel is unknown. The [input schema](schema/input.schema.json) and [output schema](schema/output.schema.json) use JSON Schema 2020-12. Load both together to resolve the output schema’s reference to the input schema.

```json
{
  "commodity": "Iron ore fines",
  "tons": 5000,
  "counterparty": "Rio Tinto",
  "loadPort": "Port Hedland",
  "dischargePort": "Qingdao",
  "laycanDate": "2026-11-27",
  "buyPriceUsd": 100,
  "sellPriceUsd": 112
}
```

HTTP 200 returns `network`, `runId`, the normalized `ticket`, `decision`, `reason`, `economics` and `checks`. Each check describes its step, intent, target and params, verdict and value, disposition and reason, and evidence rows. Rows carry the miner ID, field value and status, sanctions `matches` text when present, purchase or failure status, measured test USDC, signal URL and hashes. HTTP 422 returns the same shape with `decision: "REFUSED"`, a null `runId` and `ticket`, empty `checks`, and zero spend. Other HTTP errors have `{ "error": "<code>", "message": "<description>" }`. A malformed body returns 400, a body over 16 KiB returns 413, and an unsupported media type returns 415.

With five simulated purchases at 0.01 test USDC each, the HTTP 200 response has `network: "testnet"`, `decision: "CLEAR"`, two check objects and the following economics.

```json
{
  "deskMarginUsdPerTon": 12,
  "totalCostTestUsdc": 0.05,
  "costPerTonTestUsdc": 0.00001,
  "marginAfterIntelligencePerTon": 11.99999,
  "usefulOutcomes": 2,
  "costPerUsefulOutcomeTestUsdc": 0.025
}
```

The standalone server’s `GET /api/runs/<runId>` returns the original completed response from its ledger, or 404 if it has no completed run with that ID. The Vercel handler exposes POST only.

## Decisions and spending

The app plans and runs the checks automatically. It uses core `pickMiners` to select three distinct miners for each sanctions screen and two for the corridor. If too few are available for a check, the app skips its purchases and holds it. Core `crossCheck` compares `matched` as a boolean and `outcome` as `yes`, `no` or `unresolved`. All required answers must be usable and agree. An agreed match or shipping suspension yields REJECT when all checks are conclusive. Any failed, budget-refused, unknown, disputed or unresolved required check yields HOLD, even when another check finds a match. The decision reason names the first check that caused the decision, and the check list shows all dispositions. CLEAR requires every necessary check to clear. Invalid tickets, including zero or negative tons, are refused before discovery or any purchase.

Before each ask, core `Budget` compares the app’s 0.01 test USDC bid per miner with the configured caps. A ticket makes up to five asks without a vessel or eight with one. At the estimate these would total 0.05 or 0.08 test USDC.

| Cap | Default | Environment variable |
| --- | ---: | --- |
| Per call | 0.03 | `BUDGET_PER_CALL_USD` |
| Per run | 0.30 | `BUDGET_PER_RUN_USD` |
| Per UTC day | 2.00 | `BUDGET_PER_DAY_USD` |

Total spend sums confirmed costs from Telegraph, including a paid response whose field was unavailable or unusable. A 402 appears as an unpaid attempt at zero cost. Intelligence per ton is total spend divided by tons and displayed to six decimals. Margin after intelligence subtracts that per-ton spend from sell minus buy, using test USDC at face value for the demo. A useful outcome is a fully agreed, resolved check that supports CLEAR or REJECT. Cost per useful outcome is total spend divided by that count and is unavailable when the count is zero.

## Verify a run from its ledger

Run the app or CLI with the same `CARGO_LEDGER_DIR` to share its ledgers. The standalone default is the current directory and the handler defaults to the instance’s temp directory. Core writes `runs/<runId>.jsonl` under that directory, with the normalized ticket, miner attempts, costs, signal and receipt hashes, and the completed result as its closing summary.

```sh
node apps/cargo-clearance/cli.js --verify <run-id>
```

The CLI reports each eligible ledger line and its signal lookup status. A line is `verified` when the returned signal and receipt hashes match the ledger. Pending, mismatched or unavailable evidence gives exit code 1. The check covers reported hashes.

## Known limitations

- The daily cap is shared within a process and resets when it restarts. Serverless instances have separate caps and ephemeral ledgers. Durable shared spend and ledger storage would be needed for a multi-instance desk.
- The app keeps an unknown charge’s bid reserved in the daily budget and stops purchases for that run. It also stops when a reported charge exceeds a cap or the bid, logs the full amount, and excludes that answer. The provider controls the actual charge.
- The desk compares miner answers. Name-only screening lacks entity identifiers such as IMO numbers, and agreement cannot establish source independence, cargo origin, title, or assayed quality.
- Live testnet pricing, miner coverage, receipts, response times and hosted behavior are not yet verified. The test suite uses fake fetches. Sequential asks can exceed a hosted function’s execution time.

## Commercial answers

| Question | Draft answer |
| --- | --- |
| Who is it for? | Physical-commodity trading desks and operations reviewers who need a first decision on a cargo ticket. |
| What does it improve? | It puts the check that affected the decision, the purchased evidence and the recorded spend per ton on one screen. Time saved per ticket and charge per useful outcome in live use are [TO FILL AFTER LIVE RUN]. |
| What works today? | The offline suite exercises screening, corridor resolution, conservative decisions, cost accounting, API responses and ledger verification with simulated Telegraph replies. Live coverage and receipt success are [TO FILL AFTER LIVE RUN]. |
| Why adopt it and what remains before production? | Try it as a desk-review aid to see whether evidence and spend are easier to review together. Production would need independent screening validation, entity identifiers, access controls and durable shared accounting. Live comparison against the desk’s review process is [TO FILL AFTER LIVE RUN]. |
| How can someone try it and who maintains it? | Start with `npm test` and the zero-ton CLI example, then use a funded Anjoman testnet key for a sample ticket. Maintained by Shintaku Era (GitHub user Driedsandwich) through the repository issue tracker. |
