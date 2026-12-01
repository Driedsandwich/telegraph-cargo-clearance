# Submission draft — Config Buyer

> Draft. Replace every [FILL: …] with measured values from a live testnet run before submitting.


**Project:** Config Buyer  
**Track:** Apps & Agents — testnet  
**Mission:** 10 — Model Economy

#### Two-sentence description

Config Buyer helps a coding assistant resolve a version-specific Node.js setting by buying answers from two Telegraph miners, mapping them only to allowed candidate settings, and checking the result in a disposable project copy. Built for Mission 10, Model Economy, on Telegraph testnet, it logs attempts, confirmed charges and available receipt hashes and reports test USDC spent per verified configuration, including failed answers, while disagreement or uncertainty puts the change on hold.

#### Public summary

When a coding assistant cannot settle a version-specific Node.js configuration fact locally, Config Buyer pays two Telegraph miners for answers and tests the resulting candidate in a disposable copy of a sample project. Miner text is never executed: each answer must map to an allowlisted setting, and disagreement or uncertainty puts the change on hold. The app logs attempted purchases and counts confirmed charges for unusable answers when reporting test USDC per verified configuration. This is an Apps & Agents hackathon entry for Mission 10, Model Economy, running on testnet. Run evidence: [FILL: report link]. Developers can try https://github.com/Driedsandwich/telegraph-receipts/tree/main/apps/config-buyer and contribute a documented configuration case or reproducible failure.

#### 1. Who is it for, and how often do they have this problem?

Config Buyer is intended for teams building coding assistants and developers automating Node.js project configuration. Its expected trigger is an unresolved, version-specific setting during setup, an upgrade or a repair. How often that happens in real development workflows has not yet been measured.

#### 2. What does it improve over today’s options?

It brings paid sourcing, comparison of miner answers, and a real local check into one recorded decision. Compared with relying on a single generated answer, a proposed change must map to an allowlisted setting and face a local check. Cost, speed and quality differences remain unmeasured: [FILL: comparison with local documentation lookup and a single-answer baseline].

#### 3. What works today, with proof of Telegraph use, spending and latency?

The app buys the same typed configuration question from two miners, maps their answers only to allowlisted candidates, and checks the resulting setting in a disposable copy of a sample project. It checks bids before purchase against per-call, per-run and UTC-day caps. Daily coordination is process-local, with totals restored from the local ledger. An unknown charge retains its reservation, and a charge above a cap or bid is logged in full and its answer excluded. Either case stops later purchases in the run. Live testnet evidence belongs at [FILL: requests, provider answers, receipts and local-check output link], with [FILL: total test USDC spent, including failed answers] and [FILL: end-to-end latency and measurement method]. Cost per verified configuration is [FILL: total spend divided by configurations passing the stated check; report “undefined—no verified configurations” if none passes].

#### 4. Why would someone use or pay for it, and what remains before production?

The intended value is a configuration decision backed by purchase records and a local check, provided that value exceeds the cost of buying and validating the answers. Before production, the project needs evidence across relevant Node.js versions and configuration cases, a review of local-check isolation, and measured reliability and mainnet costs. Passing a sample-project check establishes that result for that case; it does not establish correctness for every project.

#### 5. How can someone try it, and who maintains it?

Start with https://github.com/Driedsandwich/telegraph-receipts (README and docs/TUTORIAL.md), install Node.js `>=22` (no third-party runtime dependencies), and run the catalogue task "Set V8 old space to 128 MiB" (tasks/heap-limit.json) on Telegraph testnet (devnode.telegraphprotocol.com), paying test USDC from an Anjoman escrow on Ethereum Sepolia (chain ID 11155111). Set explicit per-call, per-run and daily budgets, then inspect the miner responses, receipts, candidate mapping and local-check output. The maintainer is Shintaku Era (GitHub user Driedsandwich), through the repository issue tracker; a useful first contribution is a version-specific case with an expected result and a reproducible check.

**Shared-code disclosure:** This app reuses the Telegraph client, pre-purchase budget checks, append-only purchase ledger and ranked-miner cross-check also used by Cargo Clearance and Fleet Budget.
**Remaining form fields to complete separately for each entry:**

- Team/contact: `[FILL: submission contact details]`
- Working app or reviewer access: `[FILL: link and access instructions]`
- Demo video: `[FILL: 2–5 minute video link]`
- Independent testing or adoption: `[FILL: documented evidence, or “not yet evidenced”]`
- Showcase permission: `[FILL: your selected permission option]`
- GitHub username used to star the required bounties repository: `[FILL: actual username and confirmation]`

The last field is also requested by the current official rules.  ([hackathon.telegraphprotocol.com](https://hackathon.telegraphprotocol.com/rules?utm_source=chatgpt.com))
