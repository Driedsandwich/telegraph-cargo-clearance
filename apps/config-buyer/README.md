# Config Buyer

Config Buyer buys two Telegraph **testnet** answers to a version-specific Node configuration question and tests allowlisted settings in disposable copies of a sample project. It records available receipt hashes and reports test USDC spent per locally verified configuration, including confirmed charges from held and failed runs.

**Mission.** Telegraph Hackathon Season II, Apps & Agents, Mission 10, Model Economy.

## Prerequisites and setup

Use Node.js `>=22`. Run commands from the repository root. There are no npm installs.

1. Create an Anjoman account for Telegraph testnet.
2. Claim test USDC from the testnet faucet and deposit it into your Telegraph testnet escrow.
3. Create a testnet API key in Anjoman and export it in the shell used to run the app.

   ```bash
   read -rsp 'Telegraph testnet API key: ' TELEGRAPH_API_KEY
   printf '\n'
   export TELEGRAPH_API_KEY
   ```

The account, faucet, deposit, and live miner flows were unverified in this offline workspace. Only public technical questions belong in this app. Telegraph requests are public. Keep personal data, private code, internal URLs, and credentials out of questions. The app reads the key from the environment and sends it in the core client's backend authorization header.

## CLI and local console

```sh
node apps/config-buyer/cli.js apps/config-buyer/examples/warning-trace.json
node apps/config-buyer/server.js
```

Open `http://127.0.0.1:8787`. Set `PORT` to change the port. Pick a catalogue task, or open the JSON editor and copy a task into it as a template. Submit the form to see the paid answers, candidate mappings, local stdout and stderr, and leaderboard. The server also serves the static mockup at `/mockup.html`. CLI exits are `0` for VERIFIED, `2` for HOLD, and `1` for invalid input or an operational error.

Saved ledgers live in `apps/config-buyer/runs/`. Set `CONFIG_BUYER_DATA_DIR` to an absolute data directory if the CLI and server should share another location. Both put ledgers under `<data dir>/runs/`.

## JSON API

Send `POST /api/run` with `Content-Type: application/json` and a body of at most 16 KiB. These are the machine contracts. [Input schema](schema/input.schema.json) · [Output schema](schema/output.schema.json)

Set `RUN_TOKEN` on the server to require a matching `X-Run-Token` header on `POST /api/run`. Unset it to use the default demo behavior.

```json
{ "taskId": "warning-trace" }
```

For a new task, pass `{"task": { ... }}` instead. The web editor takes the inner object. Give it a unique lowercase `id`, a single-line `title` and public `question`, and a bundled `fixture` from `GET /api/tasks`. Supply a nonempty subset of that fixture's candidate strings and copy its `apply` and `verify` objects exactly. A verifier's `command` is an argv array. In a flag profile the literal `$candidate` is replaced with one canonical string. A `json-field` profile writes that string into one fixture JSON field. The listed exit code and all required output fragments must match. Fields ending in `Excludes` must be absent from the named stream. To add a new fixture or verifier command, ship and review it with the app.

The third example, `examples/obsolete-type.json`, is a custom task with two obsolete spellings. A paid answer that names either spelling fails its local check when tried. An answer outside that example's allowlist is recorded as unusable.

A typical **illustrative** HTTP 200 body is shown below. The amounts and hashes are examples.

```json
{
  "runId": "8f19fe36-d353-4c5e-8cb9-16f420ba1296",
  "network": "testnet",
  "nodeVersion": "v22.18.0",
  "task": {
    "id": "warning-trace",
    "title": "Print a warning stack trace",
    "question": "In Node.js 22, which exact CLI flag prints a stack trace for an ordinary process.emitWarning warning: --trace-warnings, --trace-deprecation, or --no-warnings?",
    "fixture": "warning-trace",
    "candidates": ["--trace-warnings", "--trace-deprecation", "--no-warnings"],
    "apply": { "kind": "flag" },
    "verify": {
      "command": ["node", "$candidate", "sample.cjs"],
      "exitCode": 0,
      "stderrIncludes": ["Warning: fixture warning", "at emitFixtureWarning"]
    }
  },
  "decision": "VERIFIED",
  "verdict": "AGREE",
  "verifiedCandidate": "--trace-warnings",
  "totalCostUsd": 0.018,
  "purchases": [
    {
      "step": "minerAsk",
      "intent": "RESEARCH_QUERY_GENERAL",
      "minerId": "miner-a",
      "value": { "answer": "Use --trace-warnings.", "sources": ["Node.js CLI docs"], "brief": "Shows the warning origin." },
      "candidate": "--trace-warnings",
      "fieldStatus": { "answer": "ok", "sources": "ok", "brief": "ok" },
      "costUsd": 0.009,
      "signalHash": "0xsample-a",
      "receiptHashes": ["0xreceipt-a"]
    },
    {
      "step": "minerAsk",
      "intent": "RESEARCH_QUERY_GENERAL",
      "minerId": "miner-b",
      "value": { "answer": "--trace-warnings", "sources": null, "brief": "Prints a warning stack." },
      "candidate": "--trace-warnings",
      "fieldStatus": { "answer": "ok", "sources": "missing", "brief": "ok" },
      "costUsd": 0.009,
      "signalHash": "0xsample-b",
      "receiptHashes": ["0xreceipt-b"]
    }
  ],
  "checks": [
    {
      "candidate": "--trace-warnings",
      "passed": true,
      "exitCode": 0,
      "timedOut": false,
      "stdout": "",
      "stderr": "(node:71) Warning: fixture warning\n    at emitFixtureWarning (sample.cjs:2:11)\n",
      "reason": null
    }
  ],
  "issues": [],
  "leaderboard": {
    "totalCostUsd": 0.018,
    "verifiedCount": 1,
    "runCount": 1,
    "costPerVerifiedUsd": 0.018,
    "byTask": [
      { "taskId": "warning-trace", "title": "Print a warning stack trace", "totalCostUsd": 0.018, "verifiedCount": 1, "runCount": 1, "costPerVerifiedUsd": 0.018 }
    ]
  },
  "recentRuns": [
    { "runId": "8f19fe36-d353-4c5e-8cb9-16f420ba1296", "at": "2026-01-01T00:00:00.000Z", "title": "Print a warning stack trace", "decision": "VERIFIED", "totalCostUsd": 0.018 }
  ]
}
```

A HOLD is also HTTP 200. Read `issues` for the input, miner where applicable, and reason. When an answer field is unavailable or ambiguous, the purchase remains in `purchases` with a null candidate. An HTTP 402 from Telegraph or a budget refusal appears in `issues` and contributes no purchase or charge. Invalid requests use the shape `{"error":{"status":400,"message":"..."}}` with the matching HTTP status.

| Local endpoint | Response |
| --- | --- |
| `GET /api/tasks` | `{ "tasks": [...] }` with catalogue task objects |
| `GET /api/runs` | `{ "leaderboard": {...}, "recentRuns": [...] }` |
| `GET /api/runs/:id` | A saved run with current leaderboard and recent runs, or 404 |

The Vercel Node handler is `api/run.js` and serves the same POST contract. Use `apps/config-buyer` as the Vercel project root and include repository files outside it so the function has access to `packages/core`. The app declares Node.js `>=22` and includes the catalogue and fixtures in its function bundle. Protect the deployment and its spending endpoint before giving it credentials.

## Decisions, verification, and costs

- The app uses `pickMiners` to select two distinct miners. It sends each miner `RESEARCH_QUERY_GENERAL` with `params: { question }` and reads the `answer`, `sources`, and `brief` fields.
- An answer with field status `ok` maps by exact token first, then by a strict boundary regex. Multiple distinct matches are unusable. Sources and brief are audit context. They cannot select a candidate.
- The core cross-check compares mapped candidates. UNKNOWN, including a failed or refused purchase, holds without a trial. With two usable answers, the app tests candidates by vote count, using task order for ties. It stops after the first local pass. A split vote remains HOLD even when a local proof is available as `verifiedCandidate`.
- Every attempt uses a fresh temporary directory and only a verified fixture command, canonical candidate, and empty child environment. The verifier runs through the current Node binary without a shell, has a 15-second deadline, and uses the Node permission model. The audited fixture code uses no network. The app discards each temporary copy after the check, including on failure and timeout.
- Cost per verified configuration is the sum of confirmed charges over all ledgers divided by the number of runs with a passing local check. Each run can provide at most one proof. Split passes count as proofs while the decision remains HOLD. Runs without a proof still add their confirmed costs. With zero proofs, the ratio is null. Per-task leaderboard rows use the same formula and sort from lowest known cost to highest.

| Core budget cap | Environment variable | Default |
| --- | --- | ---: |
| Per call | `BUDGET_PER_CALL_USD` | $0.03 |
| Per run | `BUDGET_PER_RUN_USD` | $0.30 |
| Per UTC day | `BUDGET_PER_DAY_USD` | $2.00 |

Each miner ask bids up to $0.01 in test USDC. Core checks the bid before purchase and records valid reported charges in full. An unknown charge keeps the bid reserved. An above-cap or above-bid response is excluded from the decision. Either case stops later purchases in the run. The UTC-day budget is coordinated within one process and restored from recorded charges and unresolved reservations in its local ledger. Live miner prices and availability are unverified.

## Verify a run's ledger

```sh
node apps/config-buyer/cli.js --verify-ledger <runId>
```

The CLI reports each eligible ledger line and its signal lookup status. A line is `verified` when the returned signal and receipt hashes match the ledger. Pending, mismatched or unavailable evidence gives exit code 1. The check covers reported hashes.

## Tests and limitations

Run `npm test` from the repository root. Every test that invokes Telegraph injects fake fetch. The local verifier tests execute the real Node commands, including the full 15-second timeout. The suite was exercised in this workspace on Node 26 because Node 22 was unavailable. The recorded `nodeVersion` identifies the actual verifier runtime. Verification on Node 22 and live testnet are pending.

The service is a single-process testnet demo. The public input contract relies on callers submitting public questions. Bundled verifiers cover five isolated behaviors. Allowlist mapping is intentionally narrow, and normal app runs never apply changes to an existing project. The local leaderboard scans its JSONL files and lists the latest 20 completed runs. Vercel's default temporary storage is instance-local and ephemeral. A shared durable ledger and coordinated daily budget across instances are needed for a persistent deployment. The Vercel deployment itself remains unverified.

## Commercial answers

1. **Who is it for?** People operating coding agents or maintaining Node projects that need an evidence trail for runtime-specific configuration choices.
2. **What does it improve?** A guess becomes a priced answer with an executable check and a receipt. Improvement in debugging time or bad configuration rate is [TO FILL AFTER LIVE RUN].
3. **What works today?** The local CLI, console, JSON API, five fixtures, failure handling, and receipt math run against a fake Telegraph transport. Paid end-to-end testnet verification is [TO FILL AFTER LIVE RUN].
4. **Why adopt it, and what remains before production?** Use it to compare the cost of verified answers on a curated workload. Production needs access control, durable shared accounting, live price and outcome measurements, and review of any new verifier profile. Cost per useful configuration is [TO FILL AFTER LIVE RUN].
5. **How can someone try it, and who maintains it?** Run the offline tests, then supply a testnet key and use a catalogue example. The app lives in this repository. A long-term maintainer and support contact are [TO FILL AFTER LIVE RUN].
