# Submission draft — Fleet Budget

> Draft. Replace every [FILL: …] with measured values from a live testnet run before submitting.


**Project:** Fleet Budget  
**Track:** Apps & Agents — testnet  
**Mission:** 11 — Autonomous Systems

#### Two-sentence description

Fleet Budget lets a router buy Telegraph intelligence for three simulated machines—a delivery rover, a solar charging station and an inspection drone—when the machine’s estimated loss avoided exceeds the total bid. Built for Mission 11, Autonomous Systems, it pays in test USDC on testnet, checks bids against a shared budget and per-machine quotas before purchase, logs attempts and reported charges, and keeps the API key out of child processes.

#### Public summary

Fleet Budget explores how machines can buy useful information without spending on every question. Built for Mission 11, Autonomous Systems, this Apps & Agents testnet entry runs a delivery rover, solar charging station and inspection drone as separate simulated processes. They request route ETA, grid power price and site temperature through one router. The router buys Telegraph answers in test USDC when the estimated loss avoided exceeds the bid and the bid fits the budget. A refusal or unusable answer leaves the machine at its safe default. Purchases and refusals enter an append-only ledger, and child processes never receive the API key. Run the simulation at https://github.com/Driedsandwich/telegraph-receipts/tree/main/apps/fleet-budget and contribute a reproducible case where buying an answer is not worthwhile.

#### 1. Who is it for, and how often do they have this problem?

The intended buyer is a team developing or operating autonomous devices with a limited budget for external information. The problem arises whenever a device can either buy an answer or choose a safe default. Actual frequency depends on the deployment and has not been measured here.

#### 2. What does it improve over today’s options?

Compared with a buy-every-answer policy, Fleet Budget refuses purchases when their estimated value does not cover their price or when a budget or quota blocks them. It centralizes purchasing and keeps the API key in the router. Savings, response-time differences and decision-quality differences remain unmeasured: [FILL: comparison results and method].

#### 3. What works today, with proof of Telegraph use, spending and latency?

The working testnet prototype routes the three simulated machines’ requests, checks bids against shared limits and per-machine quotas before purchase, and records attempts, valid reported charges and available evidence. The UTC-day budget is process-local. An unknown charge keeps the bid reserved, and a charge above a cap or bid is logged in full and its answer excluded. Either case stops later purchases in the run. The shared cross-check treats DISAGREE and UNKNOWN as a hold. Evidence belongs at [FILL: requests, miner identities, receipts and ledger link], alongside [FILL: total test USDC spent], [FILL: spend by machine] and [FILL: measured end-to-end latency and timing definition]. Live-run measurements are not available yet.

#### 4. Why would someone use or pay for it, and what remains before production?

An operator might pay for pre-purchase spending checks and an inspectable explanation of why a machine bought an answer or took its default. That value remains a hypothesis: production needs calibrated loss estimates, real-workload testing, and validation of defaults and failure handling. Budget enforcement under concurrent requests and restarts, hardware integration, and mainnet operating costs also need verification.

#### 5. How can someone try it, and who maintains it?

Follow https://github.com/Driedsandwich/telegraph-receipts (README and docs/TUTORIAL.md) and use Node.js `>=22` to run the router and all three simulated processes on Telegraph testnet (devnode.telegraphprotocol.com), paying test USDC from an Anjoman escrow on Ethereum Sepolia (chain ID 11155111). Set 0.03 test USDC per call, 0.30 per run and 2.00 per UTC day (defaults, overridable with BUDGET_PER_CALL_USD, BUDGET_PER_RUN_USD and BUDGET_PER_DAY_USD) and per-machine quotas from the scenario file (the guardrails example gives the rover 0.02, the charging station 0.03 and the drone 0.02 test USDC under a 0.07 shared budget), then compare the machine requests with the purchase and refusal ledger. Maintenance is by Shintaku Era (GitHub user Driedsandwich), through the repository issue tracker; developers can contribute a reproducible request trace or challenge an avoided-loss estimate through https://github.com/Driedsandwich/telegraph-receipts/issues.

**Shared-code disclosure:** This app reuses the Telegraph client, pre-purchase budget checks, append-only purchase ledger and ranked-miner cross-check also used by Cargo Clearance and Config Buyer.
