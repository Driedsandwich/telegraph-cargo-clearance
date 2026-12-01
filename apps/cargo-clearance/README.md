# Cargo Clearance

Review one physical-commodity ticket with sanctions-match and shipping-corridor checks bought through Telegraph. The desk shows CLEAR, HOLD or REJECT, the reason, and intelligence spend per metric ton. Telegraph Hackathon Season II · Apps & Agents · Mission 08, Commodities.

## Try it

Use Node.js 22 or later from the repository root. Run the offline checks with the bundled code.

```bash
env -u TELEGRAPH_API_KEY node apps/cargo-clearance/cli.js apps/cargo-clearance/examples/zero-tons.json
node --test apps/cargo-clearance/test/cargo.test.js
```

The zero-ton ticket returns `REFUSED` and exits 2 before discovery or purchase. It creates no ledger. The tests inject Telegraph replies.

| Ticket | Expected result with the corresponding test replies |
| --- | --- |
| [Open corridor](examples/open-corridor.json) | CLEAR with agreeing no-match and open-route answers. |
| [Sanctions screen](examples/sanctions-screen.json) | REJECT with an agreed counterparty match and a conclusive corridor check. |
| [Unresolved corridor](examples/unresolved-corridor.json) | HOLD even though both corridor answers agree on `unresolved`. |
| [Zero tons](examples/zero-tons.json) | REFUSED before any network request. |

For a testnet purchase, follow the account, funding and key setup in the [tutorial](../../docs/TUTORIAL.md#configure-a-testnet-run). Keep the funded `TELEGRAPH_API_KEY` in the CLI or server environment. Use public names, ports and dates. Telegraph requests contain the counterparty name, optional vessel name or dated corridor question. The local ledger keeps the full ticket and its buy and sell prices.

```bash
node apps/cargo-clearance/cli.js apps/cargo-clearance/examples/open-corridor.json
node apps/cargo-clearance/server.js
```

Choose the CLI or open the server at `http://127.0.0.1:8787` and submit a ticket. Set `PORT` to change the port. The static walkthrough is at `/mockup.html`. The live decision depends on returned evidence. Current listing status, route conditions, miner coverage and pricing are unconfirmed.

## API and decisions

Send a ticket as `application/json` to `POST /api/run`. Prices are USD per metric ton. Omit `vessel` or use an empty string if it is unknown. [Sample request](examples/open-corridor.json) · [Input schema](schema/input.schema.json) · [Output schema](schema/output.schema.json)

A completed decision returns HTTP 200 with `checks`, `economics` and a `runId`. A refused ticket returns 422 with no run ID and zero spend. Malformed JSON returns 400, a body over 16 KiB returns 413, and an unsupported media type returns 415. The standalone server also serves completed runs at `GET /api/runs/<runId>`. The Vercel run handler uses the same POST contract and needs access to the workspace's `packages/core`. Hosted execution is unconfirmed.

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

Use a writable `CARGO_LEDGER_DIR` for the run and the lookup. The standalone default is the working directory. The hosted handler defaults to a temporary directory. Open `runs/<runId>.jsonl` for the ticket, attempts, costs, hashes and closing decision.

```bash
node apps/cargo-clearance/cli.js --verify RUN_ID
```

A verified row matches the signal and full set of receipt hashes returned by the testnet node. Scope and statuses are in the [audit guide](../../docs/TUTORIAL.md#audit-the-run). Name-only screening and miner agreement have limited coverage. CLEAR is a desk result. Legal clearance, cargo origin, title and quality require separate evidence.

Use the server-side `RUN_TOKEN` guard and authenticate hosted access to both the app and its saved runs. The bundled browser needs a trusted proxy to supply `X-Run-Token` when the guard is active. [Security setup](../../docs/TUTORIAL.md#configure-a-testnet-run) · [Submission draft](SUBMISSION_DRAFT.md)
