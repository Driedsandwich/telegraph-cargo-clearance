# Telegraph Receipts

Three Telegraph Hackathon Season II Apps & Agents entries use testnet intelligence to make decisions with traceable costs. Each app asks named miners, checks the answers it can use, and records purchase attempts, reported charges and available evidence.

| App | Mission | What to inspect |
| --- | --- | --- |
| [Cargo Clearance](apps/cargo-clearance/README.md) | 08 · Commodities | A cargo ticket decision, the check behind it and intelligence cost per ton. [Submission draft](apps/cargo-clearance/SUBMISSION_DRAFT.md) |
| [Config Buyer](apps/config-buyer/README.md) | 10 · Model Economy | A Node.js setting, its local verifier output and cost per verified configuration. [Submission draft](apps/config-buyer/SUBMISSION_DRAFT.md) |
| [Fleet Budget](apps/fleet-budget/README.md) | 11 · Autonomous Systems | Three simulated machine decisions, their fallbacks and the spend from one shared budget. [Submission draft](apps/fleet-budget/SUBMISSION_DRAFT.md) |

## Try it offline

Use Node.js 22 or later and npm. From the repository root, run `npm test` with the bundled code. The tests use fake Telegraph responses and need no credentials or package installs. The tutorial gives a short reproduction for each app, then walks through testnet setup and evidence collection. [Tutorial](docs/TUTORIAL.md)

## Follow the evidence

All three apps reuse the same Telegraph client, ranked-miner selection, budget gate, cross-check and JSONL ledger. They send the same typed request to each selected miner for a check. The cross-check returns `AGREE`, `DISAGREE` or `UNKNOWN`. Too few usable answers produce `UNKNOWN`. Responses with missing signal or receipt hashes are marked `pending_verification` and excluded from the comparison. Agreement describes the selected answers. Source independence and correctness require separate evidence. [Shared core](packages/core/README.md)

When the ranked list is longer than the requested count, the picker keeps the leading miners except for one slot. The run ID selects that slot from outside the top group. Record the live ranking separately if you want to reproduce the selection.

HTTP 402 is an unpaid attempt with zero recorded charge and no receipt. Use successful response records and matching signal and receipt hashes as purchase evidence. The verifier checks reported hashes against the testnet node. Settlement, receipt amounts and answer accuracy require separate evidence. [Evidence walkthrough](docs/TUTORIAL.md#audit-the-run)

## Control testnet spend

- Each miner bid is 0.01 test USDC. Default bid-check caps are 0.03 per call, 0.30 per run and 2.00 per UTC day. Decimal overrides accept up to six fractional digits. Fleet also applies the requested run budget and per-machine quotas.
- The provider charges the account. An unknown charge reserves the bid. A reported charge above a cap or the bid is recorded in full and its answer is excluded. Both stop later purchases in that run.
- Cargo and Fleet keep daily totals in process memory. Fleet separates fixture and testnet totals. Config also restores charges and reservations from its local ledger. Account-wide limits require coordination across processes and hosts.
- Keep `TELEGRAPH_API_KEY` in the CLI or server environment. Use public inputs for Telegraph and redact keys, run tokens and private information from shared evidence. A server-side `RUN_TOKEN` protects `POST /api/run` with a matching `X-Run-Token` header. The bundled browsers need an authenticated proxy to supply that header. [Setup and limits](docs/TUTORIAL.md#configure-a-testnet-run)

Live spend, timings, receipt evidence and reviewer access belong in the [FILL] fields of each submission draft.

## License

MIT. [License](LICENSE)
