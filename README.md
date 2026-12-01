# Telegraph receipts: three apps that buy answers they can check

Three small apps for Telegraph Hackathon Season II (Apps & Agents, **testnet only**) using Node.js `>=22`. They buy answers from ranked Telegraph miners, cross-check eligible answers, and log purchase attempts, reported charges, and available signal and receipt hashes. Answers with missing evidence stay pending verification and are excluded from decisions.

| App | Mission | What it decides |
|---|---|---|
| [Cargo Clearance](apps/cargo-clearance/README.md) | 08 Commodities | Clear, hold or reject one cargo ticket, with intelligence cost per ton |
| [Fleet Budget](apps/fleet-budget/README.md) | 11 Autonomous Systems | Which of three simulated machines may buy an answer from one shared budget |
| [Config Buyer](apps/config-buyer/README.md) | 10 Model Economy | Which Node.js setting actually works, and the cost per verified configuration |

The apps share a Telegraph client, purchase ledger, budget checks, and a cross-check that returns AGREE, DISAGREE or UNKNOWN. [Shared core](packages/core/README.md)

## Quick start

```bash
node -v            # Node.js >=22. No npm installs needed.
npm test           # runs every test offline with fake responses
```

Each app's README explains how to set up a testnet account, fund it, and load the API key. The tutorial includes offline examples and shows how to match the ledger's signal and receipt hashes against a testnet lookup. [Tutorial](docs/TUTORIAL.md)

## Safety

- Testnet only. Test USDC has no real-world value.
- The client reads its API key from the environment and redacts it from returned messages and data.
- Before each purchase, the app checks its bid against the per-call, per-run and UTC-day caps. It logs a 402 as unpaid, keeps the bid reserved after an unknown charge, and records valid reported charges in full. An unknown charge or a charge above a cap or bid stops later purchases in that run. The provider controls the amount it charges.
- The UTC-day check covers a single process. Cargo and Fleet keep their daily totals in memory, with separate fixture and testnet totals in Fleet. Config Buyer also restores totals from its local ledger on restart. Account-wide limits need a coordinated store across processes and hosts.
- Budget environment settings use nonnegative decimal amounts with up to six fractional digits. Blank settings use the defaults. The apps compare caps, bids and reported charges in whole millionths of a test USDC.
- Set the server-side `RUN_TOKEN` to require a matching `X-Run-Token` header on `POST /api/run`. Unset `RUN_TOKEN` for the open demo behavior. An empty setting rejects every run POST. This check applies to local and serverless handlers. The bundled browser consoles require a trusted proxy to supply the header when it is enabled.
- Requests to Telegraph are public, so the examples use public company, vessel, port and place names only.

## License

MIT. See [LICENSE](LICENSE).
