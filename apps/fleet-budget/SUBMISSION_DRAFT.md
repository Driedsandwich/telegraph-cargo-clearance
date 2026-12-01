# Fleet Budget submission draft

Telegraph Hackathon Season II · Apps & Agents · Mission 11, Autonomous Systems · Testnet

## Public summary

Fleet Budget lets a simulated rover, charging station and inspection drone share one budget for outside intelligence. A router checks estimated loss, quotas and spend before asking Telegraph miners. Each machine shows its action or fallback, with the reason and any reported charges. [Try the offline scenario](README.md#try-a-fixture)

## Reviewer access and video

- Working app or reviewer address and access steps [FILL: URL and instructions]
- Demo video [FILL: 2–5 minute video URL]
- Revision and reviewer contact [FILL: revision and contact]

In the video, show the three worker requests and the shared budget. Explain which request the router approves or refuses and which action the worker takes. Trace a live paid response from the typed ask through ledger and hash lookup. Show the station disagreement and the drone's value refusal in the guardrails fixture. Label fixture and live evidence on screen.

## Five business answers

1. **Who is it for?** Fleet engineers who design dispatch policies for different autonomous devices drawing on one budget for outside information. The trial unit is a shift simulation in which devices need a route ETA, a grid price or a site temperature. Real request frequency is unconfirmed.
2. **What improves?** The router exposes the bid, quota, loss estimate and fallback for each request. A replay of the same shift can compare spend and useful outcomes against a policy that buys every check, with the same inputs and thresholds [FILL: baseline, method and results].
3. **What works today?** Three Node.js child processes send requests over IPC. The router controls purchasing and logs attempts, valid reported charges and available hashes. Full agreement can support an action under the configured policy. In fixture mode this works offline and produces a reviewable run. Testnet mode uses named miners for route ETA, grid price and weather, subject to discovery and the app's gates. Live evidence belongs in the fields below.
4. **Why would an operator use or pay for it?** A fleet team could use a replay to tune what each machine is allowed to buy and inspect why a shift fell back. A pilot would test whether that helps control spend while preserving useful outcomes. Real operation needs calibrated loss estimates, validated machine safety policies and durable multi-instance accounting. This demo returns simulated actions.
5. **How can someone try it?** Use Node.js 22 or later and run `guardrails.json` in fixture mode. Inspect its station disagreement and drone refusal, or replay `tight-budget.json` to see how the shared budget is allocated. For a paid run, fund a testnet key and choose `FLEET_MODE=testnet` explicitly. The supplied draft lists Shintaku Era (Driedsandwich) as maintainer. [Run guide](README.md#try-a-fixture) · [Issue tracker](https://github.com/Driedsandwich/telegraph-receipts/issues)

## Limits and failure demo

- **Spend cap settings.** Each miner bid is 0.01 test USDC. Defaults are 0.03 per call, 0.30 per run and 2.00 per UTC day, overridden by `BUDGET_PER_CALL_USD`, `BUDGET_PER_RUN_USD` and `BUDGET_PER_DAY_USD`. The lower of the input budget and environment cap governs the run, with a quota per machine. The guardrails input requests 0.07 shared and quotas of 0.02, 0.03 and 0.02 for rover, station and drone. Record [FILL: effective caps and quotas for the recorded run]. The provider controls actual charges. Unknown charges reserve the bid. Above-cap or above-bid charges are logged in full and excluded from decisions. Both stop later purchases in the run. Daily tracking is process-local.
- **Key handling.** Keep `TELEGRAPH_API_KEY` in the router environment. Workers get empty environments. Keep the key and `RUN_TOKEN` out of browser code, logs, screenshots and the repository. Authenticate hosted access and use the run-token guard on purchase POSTs. [Setup](../../docs/TUTORIAL.md#configure-a-testnet-run)
- **Failure to show offline.** Run `FLEET_MODE=fixture node apps/fleet-budget/src/cli.js apps/fleet-budget/examples/guardrails.json`. Grid prices disagree, so the station shows DISAGREE and waits to charge. The drone's estimated loss fails the value gate, so the router refuses its request, returns UNKNOWN and keeps it grounded. Refusals and insufficient usable answers surface as UNKNOWN with the relevant fallback. The fixture uses synthetic charges and hashes. [Expected output](README.md#try-a-fixture)

## Run evidence and independent use

The three entries share miner selection, named-miner purchases, spending checks and the JSONL ledger. Fleet Budget adds IPC routing, value and quota gates, and machine-specific fallbacks. [Shared core](../../packages/core/README.md)

| Item | Submission field |
| --- | --- |
| Network and integration | Telegraph testnet, measured on 2026-12-01 UTC. Named-miner asks go to `backend.telegraphprotocol.com/engine/ask/:minerId` with an Anjoman API key and are paid from the account's escrow (test USDC claimed from the Anjoman faucet on Sepolia, then deposited). Each paid answer returns a signal hash (public at `devnode.telegraphprotocol.com/engine/v1/signal/:hash`, keccak256 commitment over the payload) and a receipt (`rail: escrow`, `settlement: epoch`, `chain: telegraph`, amount in micro-USDC). |
| Requests and answers | [FILL: redacted worker requests, typed provider requests, ranked miner list and chosen IDs] |
| Purchase evidence | [FILL: live purchase count and counting rule, signal hashes, receipt hashes and lookup results] |
| Ledger and result | [FILL: redacted JSONL, run ID, route/charge/flight actions, refusals and any unresolved charges] |
| Spend and timing | [FILL: total and per-machine test USDC, useful outcomes and cost per useful outcome if defined, and end-to-end time with measurement method] |
| Failure record | [FILL: guardrails result and ledger excerpts labelled fixture] |
| Independent testing or adoption | [FILL: reviewer or team, revision, case and shareable result, or “unconfirmed”] |

A 402 is an unpaid `payment_required` attempt with zero recorded charge and no receipt. Record it as a failure. Use matching signal and receipt hashes as evidence of completed purchase records. Label fixture hashes as synthetic. [Audit steps](../../docs/TUTORIAL.md#audit-the-run)
