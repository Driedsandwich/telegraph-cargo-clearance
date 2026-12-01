# Paying for answers you can check: receipts, cross-checks and budgets on Telegraph testnet

Telegraph is a network for buying answers from providers called miners, ranked for the kinds of questions they answer. These apps turn purchased intelligence into decisions and keep the evidence. They share a client, hard budgets per call/run/day, an append-only receipt ledger and a comparison returning AGREE, DISAGREE or UNKNOWN.  ([anjoman.ai](https://anjoman.ai/docs/introduction?utm_source=chatgpt.com))

This walkthrough uses Cargo Clearance. Its setup assumes the documented Anjoman API-key route with Ethereum Sepolia escrow; confirm [FILL: actual app network, chain identifier and payment route] before publishing or running it.  ([anjoman.ai](https://anjoman.ai/docs/using/api-keys?utm_source=chatgpt.com))

## 1. Prepare the example

Open [FILL: repository link] at [FILL: submitted revision]. Install [FILL: runtime and version] and [FILL: package manager], then run [FILL: dependency-install command] from [FILL: project directory]. Use public or synthetic cargo data: Telegraph’s documentation says requests can appear in its public feed.  ([anjoman.ai](https://anjoman.ai/docs/using/consume-intelligence?utm_source=chatgpt.com))

## 2. Create an account and get test USDC

Open [FILL: Anjoman account link] and sign in using email, Google or a wallet. Claim test USDC through [FILL: official faucet link], follow the wallet menu’s Deposit instructions for your account type, and confirm an Available balance under Account & Billing. Do not assume receiving faucet tokens automatically funds escrow.  ([anjoman.ai](https://anjoman.ai/docs/using/api-keys?utm_source=chatgpt.com), [anjoman.ai](https://anjoman.ai/dashboard/faucet?utm_source=chatgpt.com))

[SCREENSHOT: testnet funding and Available balance, with personal details hidden.]

## 3. Create and configure a key

Open [FILL: API keys page link], name a key, optionally set its expiry, choose Create key and copy it immediately. Store it in the server-side environment setting [FILL: exact key variable]; hide it from screenshots and logs. The client sends it as an `Authorization: Bearer` credential.  ([anjoman.ai](https://anjoman.ai/docs/using/api-keys?utm_source=chatgpt.com))

[SCREENSHOT: named key with its value completely hidden.]

## 4. Set limits and run one ticket

Configure [FILL: API base URL], [FILL: verified testnet configuration], [FILL: per-call cap], [FILL: per-run cap] and [FILL: daily cap], all with explicit test-USDC units. Identify the ledger at [FILL: ledger location] and its inspection command at [FILL: command].

Run [FILL: exact Cargo Clearance command with sample request]. The sample must supply commodity, positive tons, counterparty, ports, laycan, buy and sell prices, and an optional vessel: [FILL: complete reproducible sample]. Record the price currency and [FILL: demo conversion convention]. Label any conversion from test USDC as a demo assumption; it does not establish production economics.

Expect CLEAR, HOLD or REJECT, total intelligence spend, spend per ton, and margin per ton after intelligence. Record what happened, including HOLD; do not preselect a successful outcome.

## 5. Follow the shared core

The client sends the same typed question to several ranked miners. Cargo uses three miners for sanctions matching and two for corridor suspension. The API-key route supports a named-miner endpoint, `POST /engine/ask/{minerId}`; supplying identical typed parameters to several miners is different from asking a router to fill missing answer fields.  ([anjoman.ai](https://anjoman.ai/dashboard/api-keys?utm_source=chatgpt.com))

Inspect [FILL: selected Intent schemas and miner-ranking evidence]. The guard limits spending before purchases, and the ledger keeps the resulting evidence. DISAGREE or UNKNOWN produces a hold; AGREE does not establish that the answer is true.

[SCREENSHOT: request, miners, cross-check and budget decision.]

## 6. Check receipts against the result

Open [FILL: run evidence link]. Match requests, answers, signal hashes and receipts to the ledger. Retrieve each signal with `GET /engine/v1/signal/{hash}` at [FILL: node URL], then recompute its hash using the documented payload format and [FILL: exact verification command]. Hash the recorded payload, not just the displayed answer.  ([anjoman.ai](https://anjoman.ai/docs/using/x402-inference?utm_source=chatgpt.com))

Match receipt amounts and provider identities; the receipt’s miner registration ID and the response’s routing ID may differ. For escrow, retrieve `GET /v1/blocks/{epochId}/deliveries/{receiptHash}` at the node root after the epoch is recorded, then run [FILL: receipt-proof verification command] to check inclusion against the accepted block. An epoch not yet recorded means pending evidence; escrow has no transaction hash for each individual purchase.  ([anjoman.ai](https://anjoman.ai/docs/using/x402-inference?utm_source=chatgpt.com), [anjoman.ai](https://anjoman.ai/docs/using/escrow-inference?utm_source=chatgpt.com))

Deduplicate by receipt hash and sum actual charges, including answers later rejected by the app. Report [FILL: total test USDC], [FILL: spend per ton] and [FILL: complete-run elapsed time]; the provider’s `duration_ms` excludes routing and shaping.  ([anjoman.ai](https://anjoman.ai/docs/using/engine-ask?utm_source=chatgpt.com))

[SCREENSHOT: receipt reconciliation, result and observed totals.]

## 7. Reproduce a failure and contribute

Repeat with zero tons and confirm refusal before any purchase. Use [FILL: documented disagreement or unknown case] to demonstrate HOLD; identify injected failures as test fixtures. If authentication fails, check the key; if funds are unavailable, check Available balance; if payment status is uncertain after a timeout, reconcile it before repeating the purchase.

These are testnet demonstrations, with live measurements still to fill. Miner agreement can repeat a shared error, and append-only logging alone does not make records tamper-proof. Reproduce a case and report its request, result and redacted evidence at [FILL: feedback link]; maintenance contact: [FILL: maintainer].
