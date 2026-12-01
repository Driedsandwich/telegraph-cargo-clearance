# Telegraph receipts: three apps that buy answers they can check

Three small Node 22 apps for Telegraph Hackathon Season II (Apps & Agents, **testnet only**). Each app buys intelligence from the Telegraph network on its own, cross-checks it across ranked miners, keeps every receipt, and holds instead of acting when the answers disagree or are missing.

| App | Mission | What it decides |
|---|---|---|
| [Cargo Clearance](apps/cargo-clearance/README.md) | 08 Commodities | Clear, hold or reject one cargo ticket, with intelligence cost per ton |
| [Fleet Budget](apps/fleet-budget/README.md) | 11 Autonomous Systems | Which of three simulated machines may buy an answer from one shared budget |
| [Config Buyer](apps/config-buyer/README.md) | 10 Model Economy | Which Node.js setting actually works, and the cost per verified configuration |

All three share [`packages/core`](packages/core/README.md): a Telegraph client, a hard budget guard (per call, run and day), an append-only receipt ledger, and a cross-check that returns AGREE, DISAGREE or UNKNOWN.

## Quick start

```bash
node -v            # 22 or later; no npm installs are needed
npm test           # runs every test offline with fake responses
```

Each app's README explains how to create an Anjoman account, claim test USDC, create an API key, and run it against Telegraph testnet. The tutorial in [docs/TUTORIAL.md](docs/TUTORIAL.md) walks through one run and how to verify it from its receipts.

## Safety

- Testnet only. Test USDC has no real-world value.
- The API key is read from the environment and never written to responses, logs or ledgers.
- Every paid call passes the budget guard first; a `402 Payment Required` is never shown as a purchase.
- Requests to Telegraph are public, so the examples use public company, vessel, port and place names only.

## License

MIT. See [LICENSE](LICENSE).
