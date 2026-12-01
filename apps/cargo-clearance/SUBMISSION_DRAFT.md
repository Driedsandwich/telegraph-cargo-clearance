# Submission draft — Cargo Clearance

> Draft. Replace every [FILL: …] with measured values from a live testnet run before submitting.


**Project:** Cargo Clearance  
**Track:** Apps & Agents — testnet  
**Mission:** 08 — Commodities

#### Two-sentence description

Cargo Clearance lets a physical-commodity desk submit one cargo ticket and buy sanctions-match and corridor-suspension intelligence from several Telegraph miners before receiving CLEAR, HOLD or REJECT. Built for Mission 08, Commodities, it operates on testnet with test USDC, records the evidence and cost of each check, and holds tickets when the cross-check returns DISAGREE or UNKNOWN.

#### Public summary

Cargo Clearance helps a physical-commodity desk assess one cargo ticket and see how much the purchased intelligence adds to its cost. Built for Mission 08, Commodities, in the Apps & Agents track, the app buys sanctions-match checks from three Telegraph miners and a corridor-suspension check from two. It returns CLEAR, HOLD or REJECT, plus spend per ticket, intelligence cost per ton and margin per ton after intelligence. DISAGREE or UNKNOWN results lead to HOLD, and zero-ton tickets are refused before purchase. The run records miner attempts, reported costs, and the signal and receipt hashes available for each check. This entry uses testnet and test USDC. Try a sample or investigate a disagreement: https://github.com/Driedsandwich/telegraph-receipts/tree/main/apps/cargo-clearance.

#### 1. Who is it for, and how often do they have this problem?

The intended buyer is a physical-commodity trading desk; the immediate user is the person reviewing a cargo ticket. The proposed workflow is one assessment for each ticket that needs sanctions-match and corridor-suspension intelligence. Actual usage frequency and buyer demand have not yet been measured.

#### 2. What does it improve over today’s options?

The app combines purchased checks and their evidence with the ticket’s economics, so the reviewer can see the decision alongside intelligence cost per ton and its effect on margin. Provider disagreement is visible, and uncertain cases are held. A cost, speed or quality advantage over the desk’s current workflow remains unmeasured: [FILL: baseline, comparison method and observed results].

#### 3. What works today, with proof of Telegraph use, spending and latency?

The app autonomously purchases sanctions-match checks for the counterparty and, when supplied, the vessel from three miners, plus a corridor-suspension check from two, then returns a ticket decision and cost calculations. The app checks each estimated bid against its per-call, per-run and process-local UTC-day caps before purchase. The ledger stores valid reported charges and available signal and receipt hashes. An unknown charge keeps the bid reserved, and a charge above a cap or bid is logged in full and its answer excluded. Either case stops later purchases in the run. Run evidence belongs at [FILL: request and receipt bundle link], with [FILL: total test USDC per ticket], [FILL: intelligence cost per ton] and [FILL: measured end-to-end latency and timing method].

#### 4. Why would someone use or pay for it, and what remains before production?

A desk might pay for a repeatable ticket assessment that exposes the purchased evidence and its effect on margin, if testing shows useful answers at an acceptable cost. Before production, the project needs validated data freshness and coverage, match-quality testing, a documented CLEAR/HOLD/REJECT policy, and operational and mainnet security review. CLEAR is an application result and does not establish legal clearance; the margin display also needs a stated currency convention and is not a full cargo profit calculation.

#### 5. How can someone try it, and who maintains it?

Start with https://github.com/Driedsandwich/telegraph-receipts (README and docs/TUTORIAL.md), use Node.js `>=22`, configure 0.03 test USDC per call, 0.30 per run and 2.00 per UTC day (defaults, overridable with BUDGET_PER_CALL_USD, BUDGET_PER_RUN_USD and BUDGET_PER_DAY_USD), and run the supplied sample ticket on Telegraph testnet (devnode.telegraphprotocol.com), paying test USDC from an Anjoman escrow on Ethereum Sepolia (chain ID 11155111). Reproduce a zero-ton refusal and a disagreement or unknown result, then compare the decisions with the purchase records. The maintainer is Shintaku Era (GitHub user Driedsandwich), through the repository issue tracker; a useful first contribution is a reproducible ticket that exposes an incorrect match, missing evidence or an unexpected hold.

**Shared-code disclosure:** This app reuses the Telegraph client, pre-purchase budget checks, append-only purchase ledger and ranked-miner cross-check also used by Fleet Budget and Config Buyer.
