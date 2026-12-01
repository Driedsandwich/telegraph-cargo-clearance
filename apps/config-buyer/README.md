# Config Buyer

Buy two Telegraph testnet answers to a version-specific Node.js configuration question and test an allowlisted setting in a disposable sample project. The app shows candidate mapping, verifier output and test USDC spent per locally verified configuration. Telegraph Hackathon Season II · Apps & Agents · Mission 10, Model Economy.

## Try it offline

Use Node.js 22 or later from the repository root. The [keyless CLI block](../../README.md#config-buyer) returns `HOLD`, `UNKNOWN` and `missing_key` with zero purchases, spend and local checks. The CLI exits 2 and saves a ledger. The same guide runs the catalogue verifier test, which checks one passing candidate per bundled task.

The [tutorial covers two more HOLD cases](../../docs/TUTORIAL.md#reproduce-a-failure-offline), including a split vote with a passing local check and a missing-hash case that skips the verifier.

## Run a testnet purchase

Follow the [testnet setup](../../docs/TUTORIAL.md#configure-a-testnet-run) and keep the funded `TELEGRAPH_API_KEY` in the CLI or server environment. Submit public technical questions. Keep private code, internal URLs and credentials out of tasks.

```bash
node apps/config-buyer/cli.js apps/config-buyer/examples/warning-trace.json
```

CLI exits are 0 for VERIFIED, 2 for HOLD and 1 for invalid input or operational errors. For warning-trace, expect VERIFIED if both usable answers map to `--trace-warnings` and the bundled check passes on the recorded Node version. [Warning trace](examples/warning-trace.json) · [Heap limit](examples/heap-limit.json) · [Legacy flag case](examples/obsolete-type.json)

## Open the local console

```bash
node apps/config-buyer/server.js
```

Open `http://127.0.0.1:8787` in a browser and select a catalogue task. The static sample is at `/mockup.html`. The server needs permission to listen on localhost and a free port. Run it in its own terminal, stop it with Ctrl+C before switching apps, or set a different `PORT`. [Offline fallback](../../README.md#config-buyer)

## API and verifier

Send `POST /api/run` with `Content-Type: application/json` and at most 16 KiB. For a catalogue task, send `{"taskId":"warning-trace"}`. For a custom task, send `{"task":{...}}`. In the web editor, paste the inner task object. Choose a lowercase ID and a single-line title and public question. Reuse a bundled fixture, choose a nonempty subset of its candidates and copy its `apply` and `verify` objects exactly. [Input schema](schema/input.schema.json) · [Output schema](schema/output.schema.json)

HTTP 200 returns `decision`, `verdict`, `purchases`, `checks`, `issues` and the leaderboard. HOLD is also HTTP 200. For a valid request with the run guard satisfied and the API key unset, check for `HOLD` in `decision` and `missing_key` in `issues`. Such runs enter the history with zero local checks. Malformed or invalid input returns 400, a body over 16 KiB returns 413, and an unsupported media type returns 415.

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

After the [keyless CLI block](../../README.md#config-buyer), run this in the same shell.

```bash
config_run_id=$(node -p 'JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).runId' \
  "$config_demo_dir/result.json") &&
env -u TELEGRAPH_API_KEY CONFIG_BUYER_DATA_DIR="$config_demo_dir" \
  node apps/config-buyer/cli.js --verify-ledger "$config_run_id"
```

Expect `[]` and exit 0. This HOLD ledger has zero purchase rows, so zero hashes were checked and no signal request was sent.

For a testnet hash lookup, use the same data directory settings and paste the testnet run ID at the prompt. This lookup requires testnet connectivity. [Audit guide](../../docs/TUTORIAL.md#audit-the-run)

```bash
read -r -p 'Config testnet run ID: ' run_id &&
node apps/config-buyer/cli.js --verify-ledger "$run_id"
```

The bundled checks cover five fixture behaviors on the recorded `nodeVersion`. Results apply to those sample projects, and changes are confined to temporary copies. The offline catalogue test passed on Node.js 26.13.0 here and on Node.js 22.23.4 in the earlier reviewer run. Live miner prices and receipts are unconfirmed. Multi-instance use needs durable shared storage and budget coordination.

Authenticate hosted access and use server-side `RUN_TOKEN` on the purchase endpoint. The bundled browser needs a trusted proxy to supply `X-Run-Token` when enabled. [Security setup](../../docs/TUTORIAL.md#configure-a-testnet-run) · [Submission draft](SUBMISSION_DRAFT.md)
