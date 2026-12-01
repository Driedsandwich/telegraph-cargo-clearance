# Config Buyer

Buy two Telegraph testnet answers to a version-specific Node.js configuration question and test an allowlisted setting in a disposable sample project. The app shows candidate mapping, verifier output and test USDC spent per locally verified configuration. Telegraph Hackathon Season II · Apps & Agents · Mission 10, Model Economy.

## Try it

Use Node.js 22 or later from the repository root. The app uses built-in modules and bundled code. These tests inject Telegraph responses and run the local verifier.

```bash
node --test --test-name-pattern='split answers can produce a proof|Config does not run a candidate' apps/config-buyer/test/config-buyer.test.js
```

The first case produces a passing local check with a split vote and keeps the run on HOLD. The second marks a paid answer with missing hashes as `pending_verification`, returns UNKNOWN and HOLD, and skips the verifier. Both use synthetic purchase data.

For live use, follow the [testnet setup](../../docs/TUTORIAL.md#configure-a-testnet-run) and keep the funded `TELEGRAPH_API_KEY` in the CLI or server environment. Submit public technical questions. Keep private code, internal URLs and credentials out of tasks.

```bash
node apps/config-buyer/cli.js apps/config-buyer/examples/warning-trace.json
node apps/config-buyer/server.js
```

Choose the CLI or open `http://127.0.0.1:8787` and select a catalogue task. To change the port, set `PORT`. The static sample is at `/mockup.html`. CLI exits are 0 for VERIFIED, 2 for HOLD and 1 for invalid input or operational errors. For warning-trace, expect VERIFIED if both answers map to `--trace-warnings` and the bundled check passes on the recorded Node version. [Warning trace](examples/warning-trace.json) · [Heap limit](examples/heap-limit.json) · [Legacy flag case](examples/obsolete-type.json)

## API and verifier

Send `POST /api/run` with `Content-Type: application/json` and at most 16 KiB. For a catalogue task, send `{"taskId":"warning-trace"}`. For a custom task, send `{"task":{...}}`. In the web editor, paste the inner task object. Choose a lowercase ID and a single-line title and public question. Reuse a bundled fixture, choose a nonempty subset of its candidates and copy its `apply` and `verify` objects exactly. [Input schema](schema/input.schema.json) · [Output schema](schema/output.schema.json)

HTTP 200 returns `decision`, `verdict`, `purchases`, `checks`, `issues` and the leaderboard. HOLD is also HTTP 200. Malformed or invalid input returns 400, a body over 16 KiB returns 413, and an unsupported media type returns 415.

| Local endpoint | Response |
| --- | --- |
| `GET /api/tasks` | Bundled tasks |
| `GET /api/runs` | Leaderboard and recent runs |
| `GET /api/runs/<runId>` | Saved run with the current leaderboard and recent runs, or 404 |

The Vercel run handler uses the same POST contract. Its bundle needs the tasks, fixtures and workspace core. Hosted execution is unconfirmed.

1. Select two distinct ranked miners and send each `RESEARCH_QUERY_GENERAL` with `{ question }`. The app records the `answer`, `sources` and `brief` fields as available. Only one unambiguous allowlisted setting from an `ok` answer can supply a candidate.
2. Compare candidates. UNKNOWN yields HOLD and skips local trials. DISAGREE also yields HOLD. Under a split, the verifier tries the nominated settings in task order and stops at the first pass. That pass can populate `verifiedCandidate` while the decision stays HOLD.
3. Run each trial in a fresh fixture copy. The verifier uses the current Node binary, an empty environment, no shell, Node's permission mode and a 15-second deadline. It applies only the canonical flag or fixture JSON value and checks the expected exit code and output fragments. The copy is discarded after the trial. VERIFIED requires AGREE and a passing local check.

## Budget and evidence

Each miner bid is 0.01 test USDC. Default caps are 0.03 per call, 0.30 per run and 2.00 per UTC day. Set `BUDGET_PER_CALL_USD`, `BUDGET_PER_RUN_USD` and `BUDGET_PER_DAY_USD` to override them. The provider controls actual charges. HTTP 402 logs an unpaid attempt with zero charge and no receipt. An unknown charge reserves the bid. An above-cap or above-bid charge is logged in full and its answer excluded. Both stop later purchases in the run.

The leaderboard uses valid reported charges across the local ledgers, including failed and interrupted runs with charges. A proof is a run with a passing local check, including a split vote that remains HOLD. Cost per verified configuration divides spend by proofs and is `null` with zero proofs. Per-task rows use the same calculation.

Set `CONFIG_BUYER_DATA_DIR` to a writable directory shared by your CLI and server. The local default is `apps/config-buyer`. The UTC-day store is coordinated within one process and restores charges and reservations from `runs/<runId>.jsonl` under that directory. The hosted handler's default temporary storage is instance-local and ephemeral.

```bash
node apps/config-buyer/cli.js --verify-ledger RUN_ID
```

Use the same data directory for lookup. The verifier compares the reported signal and full receipt-hash set. [Audit guide](../../docs/TUTORIAL.md#audit-the-run)

The bundled checks cover five fixture behaviors on the recorded `nodeVersion`. Results apply to those sample projects, and changes are confined to temporary copies. Node 22 execution, live miner prices and live receipts are unconfirmed in this workspace. Multi-instance use needs durable shared storage and budget coordination.

Authenticate hosted access and use server-side `RUN_TOKEN` on the purchase endpoint. The bundled browser needs a trusted proxy to supply `X-Run-Token` when enabled. [Security setup](../../docs/TUTORIAL.md#configure-a-testnet-run) · [Submission draft](SUBMISSION_DRAFT.md)
