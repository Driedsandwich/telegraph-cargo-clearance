# Config Buyer submission draft

Telegraph Hackathon Season II · Apps & Agents · Mission 10, Model Economy · Testnet

## Public summary

Config Buyer buys two Telegraph answers to a version-specific Node.js configuration question and checks an allowlisted setting in a disposable sample project. It shows what each answer cost, what the verifier observed and whether the run is VERIFIED or HOLD. The leaderboard includes reported charges for unusable answers. [Try the warning-trace task](README.md#try-it)

## Reviewer access and video

- Working app or reviewer address and access steps [FILL: URL and instructions]
- Demo video [FILL: 2–5 minute video URL]
- Revision and reviewer contact [FILL: revision and contact]

In the video, show the warning-trace question, actual Node version and spend caps. Trace the typed requests, miner answers, canonical candidate and local output. Match a live purchase event to its signal and receipt hashes. Show the split-vote HOLD with a local pass, or the missing-hash UNKNOWN that skips local execution. Label live and injected evidence and hide credentials.

## Five business answers

1. **Who is it for?** Developers of coding assistants and teams maintaining Node.js build or migration workflows. The trial unit is one unresolved flag or setting during setup, upgrade or repair. How often it occurs is unconfirmed.
2. **What improves?** The developer can trace a recommendation from the paid answers to the exact allowlisted setting and the local output that supports it. On the same tasks and Node version, compare time, verified results and test USDC spend with a local documentation lookup and a single-answer workflow [FILL: baseline, method and results].
3. **What works today?** The CLI and console buy the same research question from two ranked miners when the gates allow it. The app maps usable answers to bundled candidates and runs an approved check in a disposable copy. The offline suite uses fake Telegraph replies and real local checks. Live evidence belongs in the fields below.
4. **Why would a team use or pay for it?** A coding-assistant team could reserve paid queries for cases where a documented setup check would save debugging time or keep a bad flag out of a change. A pilot would measure that against purchase cost and verifier time. The proof covers one fixture on the recorded Node version. Production use needs broader coverage, isolation review and durable accounting.
5. **How can someone try it?** Use Node.js 22 or later from the repository root. Run the offline failure tests and then submit `{"taskId":"warning-trace"}` through the local console or run its CLI example with a funded testnet key. Inspect candidate mapping, verifier output and the ledger. The supplied draft lists Shintaku Era (Driedsandwich) as maintainer. [Run guide](README.md#try-it) · [Issue tracker](https://github.com/Driedsandwich/telegraph-receipts/issues)

## Limits and failure demo

- **Spend cap settings.** Each miner bid is 0.01 test USDC. Defaults are 0.03 per call, 0.30 per run and 2.00 per UTC day, overridden by `BUDGET_PER_CALL_USD`, `BUDGET_PER_RUN_USD` and `BUDGET_PER_DAY_USD`. Daily accounting is coordinated within one process and restores charges and reservations from its local ledger. Record [FILL: caps used for the recorded run]. The provider controls actual charges. An unknown charge reserves the bid. An above-cap or above-bid charge is logged in full and its answer excluded. Both stop later purchases in the run.
- **Key handling.** Keep `TELEGRAPH_API_KEY` in the CLI or server environment. The verifier runs with an empty environment and approved fixture commands. Keep the key and `RUN_TOKEN` out of questions, browsers, screenshots and shared evidence. Authenticate hosted access and protect purchase POSTs with the run-token guard. [Setup](../../docs/TUTORIAL.md#configure-a-testnet-run)
- **Failure to show offline.** Run the two focused tests in the run guide. The split vote returns DISAGREE and HOLD even when a candidate passes locally. With missing purchase hashes, the affected answer is pending verification, so the run returns UNKNOWN and HOLD with no local trial. A failed local check also leaves the run on HOLD. [Offline reproduction](README.md#try-it)

## Run evidence and independent use

The three entries share miner selection, named-miner purchases, spending checks and the JSONL ledger. Config Buyer adds allowlisted answer mapping, a local verifier and a cost-per-proof leaderboard. [Shared core](../../packages/core/README.md)

| Item | Submission field |
| --- | --- |
| Network and integration | Telegraph testnet, measured on 2026-12-01 UTC. Named-miner asks go to `backend.telegraphprotocol.com/engine/ask/:minerId` with an Anjoman API key and are paid from the account's escrow (test USDC claimed from the Anjoman faucet on Sepolia, then deposited). Each paid answer returns a signal hash (public at `devnode.telegraphprotocol.com/engine/v1/signal/:hash`, keccak256 commitment over the payload) and a receipt (`rail: escrow`, `settlement: epoch`, `chain: telegraph`, amount in micro-USDC). |
| Requests and answers | [FILL: redacted typed question and requests, ranked miner list, chosen IDs, answers and candidate mappings] |
| Purchase evidence | [FILL: live purchase count and counting rule, signal hashes, receipt hashes and lookup results] |
| Ledger and local proof | [FILL: redacted JSONL, run ID, decision, Node version, local output and any unresolved charges] |
| Spend and timing | [FILL: total test USDC including unusable paid answers, proof count, cost per verified configuration if defined, and end-to-end time with measurement method] |
| Failure record | [FILL: labelled split-vote or missing-hash run and its decision] |
| Independent testing or adoption | [FILL: reviewer or team, revision, case and shareable result, or “unconfirmed”] |

A 402 is an unpaid `payment_required` attempt with zero recorded charge and no receipt. Record it as a failure. Use a completed purchase record and matching hashes as purchase evidence. Report the local check and the overall decision separately. A passing check on HOLD counts toward the leaderboard's proof count. With zero proofs, report the ratio as undefined. [Audit steps](../../docs/TUTORIAL.md#audit-the-run)

## Other form fields from the existing draft

- Showcase permission [FILL: selected option]
- Bounties repository star [FILL: confirm the current form requirement and, if applicable, add username and confirmation]
