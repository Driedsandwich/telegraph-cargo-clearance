# Paying for answers you can check: receipts, cross-checks and budgets on Telegraph testnet

Telegraph is a network for buying answers from providers called miners, ranked for the kinds of questions they answer. These apps check bids before buying, record reported charges and available evidence, and compare eligible answers to return AGREE, DISAGREE or UNKNOWN. [Telegraph introduction](https://anjoman.ai/docs/introduction?utm_source=chatgpt.com)

This walkthrough uses Cargo Clearance. Its setup assumes the documented Anjoman API-key route with Ethereum Sepolia escrow; confirm [FILL: actual app network, chain identifier and payment route] before publishing or running it.  ([anjoman.ai](https://anjoman.ai/docs/using/api-keys?utm_source=chatgpt.com))

## 1. Prepare the example

Open the repository at [FILL: submitted revision]. Use Node.js `>=22` and npm from the repository root. The apps use built-in modules and bundled code, so you can run `npm test` directly. Use public or synthetic cargo data because Telegraph requests can appear in its public feed. [Repository](https://github.com/Driedsandwich/telegraph-receipts) · [Telegraph request documentation](https://anjoman.ai/docs/using/consume-intelligence?utm_source=chatgpt.com)

## 2. Create an account and get test USDC

Open [FILL: Anjoman account link] and sign in using email, Google or a wallet. Claim test USDC through [FILL: official faucet link], follow the wallet menu’s Deposit instructions for your account type, and confirm an Available balance under Account & Billing. Do not assume receiving faucet tokens automatically funds escrow.  ([anjoman.ai](https://anjoman.ai/docs/using/api-keys?utm_source=chatgpt.com), [anjoman.ai](https://anjoman.ai/dashboard/faucet?utm_source=chatgpt.com))

[SCREENSHOT: testnet funding and Available balance, with personal details hidden.]

## 3. Create and configure a key

Name a testnet key, optionally set its expiry, choose Create key and copy it immediately. Store it in the server-side environment as `TELEGRAPH_API_KEY`. The client sends it as an `Authorization: Bearer` credential. [API keys](https://anjoman.ai/dashboard/api-keys)

```bash
read -rsp 'Telegraph testnet API key: ' TELEGRAPH_API_KEY
printf '\n'
export TELEGRAPH_API_KEY
```

[SCREENSHOT: named key with its value completely hidden.]

## 4. Set limits and run one ticket

The client defaults to `https://backend.telegraphprotocol.com` for purchases and `https://devnode.telegraphprotocol.com` for public lookups. Cargo bids 0.01 test USDC per miner. Its caps default to 0.03 per call (`BUDGET_PER_CALL_USD`), 0.30 per run (`BUDGET_PER_RUN_USD`) and 2.00 per UTC day (`BUDGET_PER_DAY_USD`). The UTC-day check covers the current Cargo process.

The ticket includes commodity, positive tons, counterparty, ports, laycan, buy and sell prices in USD, and an optional vessel. Cargo subtracts test USDC at face value for its illustrative margin. [Complete sample ticket](../apps/cargo-clearance/examples/open-corridor.json)

```bash
# Requires a funded testnet key.
node apps/cargo-clearance/cli.js apps/cargo-clearance/examples/open-corridor.json
```

The CLI writes `runs/<run-id>.jsonl` under the working directory, or under `CARGO_LEDGER_DIR` when configured. Copy the ID from the output and inspect it with `cat "${CARGO_LEDGER_DIR:-.}/runs/<run-id>.jsonl"`.

Expect CLEAR, HOLD or REJECT, total intelligence spend, spend per ton, and margin per ton after intelligence. Record what happened, including HOLD; do not preselect a successful outcome.

## 5. Follow the shared core

The client sends the same typed question to several ranked miners. Cargo uses three miners for sanctions matching and two for corridor suspension. The API-key route supports a named-miner endpoint, `POST /engine/ask/{minerId}`; supplying identical typed parameters to several miners is different from asking a router to fill missing answer fields.  ([anjoman.ai](https://anjoman.ai/dashboard/api-keys?utm_source=chatgpt.com))

Inspect [FILL: selected Intent schemas and miner-ranking evidence]. Before each purchase, the app compares the bid to its caps. An unknown charge retains the bid in the budget, and a charge above a cap or the bid is recorded in full. Both stop later purchases in the run. A paid answer missing a receipt hash or signal hash is pending verification. DISAGREE or UNKNOWN produces a hold. AGREE indicates agreement among usable answers.

[SCREENSHOT: request, miners, cross-check and budget decision.]

## 6. Match the hashes recorded in the ledger

Run `node apps/cargo-clearance/cli.js --verify <run-id>` with the same ledger directory as the original run. The CLI retrieves each recorded signal from `GET /engine/v1/signal/{hash}` on the testnet node at `https://devnode.telegraphprotocol.com`. A row reports `verified` when the response identifies the same signal and reports the same set of receipt hashes as the ledger.

Missing ledger hashes or an unresolved charge produce `pending_verification`. A response with different or missing hashes produces `mismatch`. A 404 produces `not_found`, and other lookup failures produce `error`. Any of these results gives the CLI a nonzero exit code. Payload rehashing, receipt amounts and settlement proofs are outside this check.

Record [FILL: live purchase count], [FILL: total test USDC], [FILL: spend per ton] and [FILL: complete-run elapsed time]. Include confirmed charges for answers later rejected by the app.

[SCREENSHOT: hash comparison, result and observed totals.]

## 7. Reproduce a failure and contribute

Run these examples from the repository root without a live key. The zero-ton Cargo ticket exits 2 before any purchase. The Fleet fixture uses simulated purchases and demonstrates the charging station's safe action when grid-price answers disagree.

```bash
env -u TELEGRAPH_API_KEY node apps/cargo-clearance/cli.js apps/cargo-clearance/examples/zero-tons.json
demo_dir=$(mktemp -d)
env -u TELEGRAPH_API_KEY FLEET_MODE=fixture FLEET_LEDGER_DIR="$demo_dir" \
  node apps/fleet-budget/src/cli.js apps/fleet-budget/examples/guardrails.json
```

If authentication fails, check the key. If funds are unavailable, check Available balance. If payment status is uncertain after a timeout, reconcile it before repeating the purchase.

These are testnet demonstrations, with live measurements still to fill. Miner agreement can repeat a shared error, and append-only logging alone does not make records tamper-proof. Reproduce a case and report its request, result and redacted evidence at [FILL: feedback link]; maintenance contact: [FILL: maintainer].
