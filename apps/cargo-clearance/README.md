# Cargo Clearance

Review one physical-commodity ticket with sanctions-match and shipping-corridor checks bought through Telegraph. The desk shows CLEAR, HOLD or REJECT, the reason, and intelligence spend per metric ton. Telegraph Hackathon Season II · Apps & Agents · Mission 08, Commodities.

## Try it offline

Use Node.js 22 or later from the repository root. The zero-ton CLI prints `REFUSED`, `Tons must be a positive number.`, `runId: null` and zero spend, then exits **2** before discovery or ledger creation. The root guide has a Bash block that checks the expected exit code and a focused test that uses five injected replies to reach `CLEAR` and check the saved ledger. [Cargo CLI and CLEAR test](../../README.md#cargo-clearance)

| Ticket | Expected result in the offline checks |
| --- | --- |
| [Open corridor](examples/open-corridor.json) | CLEAR with agreeing no-match and open-route answers. |
| [Sanctions screen](examples/sanctions-screen.json) | REJECT with an agreed counterparty match and a conclusive corridor check. |
| [Unresolved corridor](examples/unresolved-corridor.json) | HOLD even though both corridor answers agree on `unresolved`. |
| [Zero tons](examples/zero-tons.json) | REFUSED before any network request. |

## Run a testnet purchase

For a testnet purchase, follow the account, funding and key setup in the [tutorial](../../docs/TUTORIAL.md#configure-a-testnet-run). Keep the funded `TELEGRAPH_API_KEY` in the CLI or server environment. Use public names, ports and dates. Telegraph requests contain the counterparty name, optional vessel name or dated corridor question. The ledger's opening row stores tonnage and buy and sell prices.

The CLI with `open-corridor.json` proceeds to miner discovery and requires testnet connectivity to complete a purchase. The live decision depends on returned evidence. Current listing status, route conditions, miner coverage and pricing are unconfirmed.

```bash
node apps/cargo-clearance/cli.js apps/cargo-clearance/examples/open-corridor.json
```

## Open the local console

```bash
node apps/cargo-clearance/server.js
```

In a browser, open `http://127.0.0.1:8787` or the static walkthrough at `/mockup.html`. The server needs permission to listen on localhost and a free port. Run it in its own terminal, stop it with Ctrl+C before starting another app on port 8787, or set a different `PORT`. [Offline fallback](../../README.md#cargo-clearance)

## API and decisions

Send a ticket as `application/json` to `POST /api/run`. Prices are USD per metric ton. Omit `vessel` or use an empty string if it is unknown. [Sample request](examples/open-corridor.json) · [Input schema](schema/input.schema.json) · [Output schema](schema/output.schema.json)

A completed decision returns HTTP 200 with `checks`, `economics` and a `runId`. With the run guard satisfied, submitting [zero-tons.json](examples/zero-tons.json) returns 422 with no run ID and zero spend. Malformed JSON returns 400, a body over 16 KiB returns 413, and an unsupported media type returns 415. The standalone server serves saved decisions at `GET /api/runs/<runId>` when a run ID and ledger exist. The Vercel run handler uses the same POST contract and needs access to the workspace's `packages/core`. Hosted execution is unconfirmed.

| Check | Typed request and comparison |
| --- | --- |
| Counterparty and optional vessel | Three distinct miners per name for `SANCTIONS_SCREENING_MATCH_GENERAL` with `{ name }`. Compare the boolean `matched`. |
| Shipping corridor | Two distinct miners for `EVENT_OUTCOME_RESOLUTION_GENERAL` with a dated `{ event }` about suspension or closure. Compare `outcome` as `yes`, `no` or `unresolved`. |

CLEAR requires every check to clear. REJECT requires conclusive checks and at least one agreed match or suspension. A required check with too few usable answers yields `UNKNOWN`. Missing evidence, `DISAGREE` and an agreed `unresolved` corridor also cause HOLD. HOLD takes priority if another check found a match. The response preserves each check's disposition and available evidence.

## Budget and economics

| Bid or cap | Default in test USDC | Environment variable |
| --- | ---: | --- |
| Bid per miner | 0.01 | Fixed |
| Per-call cap | 0.03 | `BUDGET_PER_CALL_USD` |
| Per-run cap | 0.30 | `BUDGET_PER_RUN_USD` |
| Per-UTC-day cap | 2.00 | `BUDGET_PER_DAY_USD` |

A ticket plans up to five asks, or eight with a vessel. The caps check bids before purchase. HTTP 402 is an unpaid attempt with zero charge and no receipt. An unknown charge reserves the bid. An above-cap or above-bid charge is logged in full and its answer excluded. Both stop later purchases in that run. Daily accounting is process-local and resets on restart. Actual charges come from the provider.

Spend per ton divides all valid reported charges, including those for unusable answers, by tonnage. The illustrative margin subtracts this amount at face value from sell price minus buy price. Cost per useful outcome divides total spend by the count of conclusive checks, and is `null` when the count is zero.

## Inspect the ledger

Use a writable `CARGO_LEDGER_DIR` for the run and the lookup. The standalone default is the working directory. The hosted handler defaults to a temporary directory. For a completed testnet run, use the same ledger settings and paste the CLI's `runId` at the prompt. The hash lookup requires testnet connectivity. The focused offline CLEAR test checks saved records and mock lookups.

```bash
read -r -p 'Cargo run ID: ' run_id &&
cat "${CARGO_LEDGER_DIR:-.}/runs/$run_id.jsonl" &&
node apps/cargo-clearance/cli.js --verify "$run_id"
```

A verified row matches the signal and full set of receipt hashes returned by the testnet node. Scope and statuses are in the [audit guide](../../docs/TUTORIAL.md#audit-the-run). Name-only screening and miner agreement have limited coverage. CLEAR is a desk result. Legal clearance, cargo origin, title and quality require separate evidence.

Use the server-side `RUN_TOKEN` guard and authenticate hosted access to both the app and its saved runs. The bundled browser needs a trusted proxy to supply `X-Run-Token` when the guard is active. [Security setup](../../docs/TUTORIAL.md#configure-a-testnet-run) · [Submission draft](SUBMISSION_DRAFT.md)
