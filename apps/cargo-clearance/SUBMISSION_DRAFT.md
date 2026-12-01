# Cargo Clearance submission draft

Telegraph Hackathon Season II · Apps & Agents · Mission 08, Commodities · Testnet

## Public summary

Cargo Clearance gives physical-commodity desks a first decision on one cargo ticket. It buys sanctions-match and shipping-corridor checks through Telegraph, returns CLEAR, HOLD or REJECT, and shows reported intelligence cost per ton. The decision links to the available signal and receipt hashes. Uncertain checks send the ticket to HOLD. [Try the sample](README.md#try-it)

## Reviewer access and video

- Working app or reviewer address and access steps [FILL: URL and instructions]
- Demo video [FILL: 2–5 minute video URL]
- Revision and reviewer contact [FILL: revision and contact]

In the video, start with the sample ticket and configured caps. Show the typed requests, miner answers, decision and spend per ton. Follow a completed purchase from its JSONL event to the signal and receipt hash lookup. Show the zero-ton refusal and an injected HOLD. Keep the testnet label and evidence type visible and redact credentials.

## Five business answers

1. **Who is it for?** A commodities-desk operations reviewer who needs to triage a ticket when the counterparty, vessel or corridor needs a check. The trial unit is one ticket. Actual review frequency and demand are unconfirmed.
2. **What improves?** The reviewer can see which check drove the result, what evidence is available and how the reported spend affects margin per ton. Measure review time, spend per ticket and escalation outcomes on the same tickets in the desk's existing workflow and in the app [FILL: comparison and observations].
3. **What works today?** The CLI and browser desk accept a ticket. The app checks the counterparty and optional vessel with three ranked miners per name and the corridor with two. It records attempts, reported charges and available hashes, then returns the decision and economics. The offline suite exercises those paths with injected replies. Live evidence belongs in the fields below.
4. **Why would a desk use or pay for it?** A desk could use it to prioritize manual review and set a budget for evidence on each ticket. A pilot would test whether the trace and cost visibility justify a per-ticket cost. Production use needs entity identifiers, validated screening coverage and freshness, a desk-approved escalation policy, and durable shared accounting. CLEAR is a desk decision. Legal clearance requires a separate review.
5. **How can someone try it?** Use Node.js 22 or later from the repository root. Run the zero-ton sample offline, then try `open-corridor.json` with a funded testnet key if available. Inspect the checks and their JSONL ledger. Report reproducible tickets through the issue tracker. The supplied draft lists Shintaku Era (Driedsandwich) as maintainer. [Run guide](README.md#try-it) · [Issue tracker](https://github.com/Driedsandwich/telegraph-receipts/issues)

## Limits and failure demo

- **Spend cap settings.** Each miner bid is 0.01 test USDC. The defaults are 0.03 per call, 0.30 per run and 2.00 per UTC day, overridden by `BUDGET_PER_CALL_USD`, `BUDGET_PER_RUN_USD` and `BUDGET_PER_DAY_USD`. Daily accounting is in process memory. Capture [FILL: caps used for the recorded run]. The provider controls actual charges. An unknown charge reserves the bid. An above-cap or above-bid charge is recorded in full and its answer is excluded. Both stop later purchases in the run.
- **Key handling.** Set `TELEGRAPH_API_KEY` only in the CLI or server environment. Keep the key and `RUN_TOKEN` out of the browser, repository, video and evidence bundle. Use public inputs and authenticate access to hosted runs and ledgers. Protect hosted purchase POSTs with the run-token guard. [Setup](../../docs/TUTORIAL.md#configure-a-testnet-run)
- **Failure to show offline.** Run `env -u TELEGRAPH_API_KEY node apps/cargo-clearance/cli.js apps/cargo-clearance/examples/zero-tons.json`. Expect REFUSED, exit 2, zero spend and no ledger. The offline disagreement test shows that a disputed corridor yields HOLD even when a sanctions check finds a match. A required check with missing evidence or too few usable answers yields UNKNOWN and HOLD. An agreed `unresolved` corridor also yields HOLD. [Offline tests](README.md#try-it)

## Run evidence and independent use

The three entries share miner selection, named-miner purchases, spending checks and the JSONL ledger. Cargo Clearance adds a ticket-specific check plan, HOLD priority and per-ton economics. [Shared core](../../packages/core/README.md)

| Item | Submission field |
| --- | --- |
| Network and integration | Telegraph testnet, measured on 2026-12-01 UTC. Named-miner asks go to `backend.telegraphprotocol.com/engine/ask/:minerId` with an Anjoman API key and are paid from the account's escrow (test USDC claimed from the Anjoman faucet on Sepolia, then deposited). Each paid answer returns a signal hash (public at `devnode.telegraphprotocol.com/engine/v1/signal/:hash`, keccak256 commitment over the payload) and a receipt (`rail: escrow`, `settlement: epoch`, `chain: telegraph`, amount in micro-USDC). |
| Requests and answers | [FILL: redacted typed requests, ranked miner list, chosen IDs and answers] |
| Purchase evidence | [FILL: live purchase count and counting rule, signal hashes, receipt hashes and lookup results] |
| Ledger and result | [FILL: redacted JSONL, run ID, decision, reason and any unresolved charges] |
| Spend and timing | [FILL: total test USDC, cost per ton, cost per useful check if defined, and end-to-end time with measurement method] |
| Failure record | [FILL: zero-ton output or injected HOLD evidence with source label] |
| Independent testing or adoption | [FILL: reviewer or team, revision, case and shareable result, or “unconfirmed”] |

A 402 is an unpaid `payment_required` attempt with zero recorded charge and no receipt. Record it as a failure. Report matching signal and receipt hashes for completed purchase evidence and label the scope of that lookup. Label any injected reply as test evidence. [Audit steps](../../docs/TUTORIAL.md#audit-the-run)
