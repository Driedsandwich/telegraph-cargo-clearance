# telegraph-core

An ES module library for the Telegraph testnet. It targets Node.js 22 and uses
only built-in APIs.

## Run the tests

```sh
node --test
```

The tests inject fake fetch implementations and use temporary ledger directories.
They run offline and require no credentials.

## Modules

| Module | Purpose |
| --- | --- |
| `src/telegraph.js` | `Telegraph` reads intents, miners, and signals on the node. It sends routed and miner-specific asks and reads escrow and spend on the backend. |
| `src/budget.js` | `Budget` checks per-call, per-run, and per-day limits in USD and records confirmed costs. |
| `src/ledger.js` | `Ledger` appends a run header, events, and a summary to `<dir>/runs/<runId>.jsonl`. |
| `src/crosscheck.js` | `crossCheck` asks the named miners in order and reports agreement, per-miner answers, purchases, and total cost. |
| `src/pick_miners.js` | `pickMiners(telegraph, intent, n = 3, seed = 0)` keeps the leading `n - 1` IDs and picks one outside the top `n` when enough miners are listed. If the list has at most `n` miners, it returns all IDs in order. |

## Client and budgets

`new Telegraph({ apiKey, backendBase, nodeBase, fetchImpl, timeoutMs })` defaults
to the environment variable `TELEGRAPH_API_KEY`, the backend at
`https://backend.telegraphprotocol.com`, the node at
`https://devnode.telegraphprotocol.com`, the global fetch implementation, and a
60-second timeout per attempt.

Public reads omit authorization. Backend calls use bearer authorization.
`routedAsk` accepts `{ intent, params, query, maxSpendUsd }` and `minerAsk`
accepts a miner ID followed by `{ intent, params, maxSpendUsd }`. Both return
a normalized purchase on success. Successful reads return the JSON body, including
escrow balances as decimal strings. Failed calls return
`{ ok: false, kind, status, message }` with a null status if there was no HTTP
response. A request can retry once after a network failure before any HTTP
response. HTTP failures and timeouts end the request.

| Budget limit | Default | Environment override |
| --- | ---: | --- |
| Per call | $0.03 | `BUDGET_PER_CALL_USD` |
| Per run | $0.30 | `BUDGET_PER_RUN_USD` |
| Per UTC day | $2.00 | `BUDGET_PER_DAY_USD` |

Create one `Budget` per run. Values passed to
`new Budget({ perRunUsd, perCallUsd, perDayUsd }, daySpendStore)` take precedence
over the environment. The default store is shared in memory within the process.
You can pass a synchronous Map-compatible store keyed by UTC date
(`YYYY-MM-DD`) to share daily totals between runs. `canSpend(estimateUsd)`
returns an allowance and a reason for refusal. `record(costUsd)` records the
confirmed cost.

## Cross-check a run

```js
import { Budget } from './src/budget.js';
import { crossCheck } from './src/crosscheck.js';
import { Ledger } from './src/ledger.js';

export async function checkPrices(telegraph, runId, minerIds) {
  const intent = 'CRYPTO_PRICE_USD';
  const params = { symbol: 'BTC' };
  const ledger = new Ledger('.');
  ledger.start(runId, { intent, params });
  let result;
  try {
    result = await crossCheck({
      telegraph,
      budget: new Budget(),
      ledger,
      intent,
      params,
      minerIds,
      fields: [{ name: 'price_usd', kind: 'number', absTol: 2 }],
    });
    return result;
  } finally {
    ledger.close(result ? { totalCostUsd: result.totalCostUsd } : { interrupted: true });
  }
}
```

`crossCheck` uses `estimateUsd = 0.01` by default and sends the estimate as
`maxSpendUsd`. It checks the budget before each ask. Cross-checks sharing a day
store wait for the prior budget decision and purchase to finish.

The returned `fields` object keys results by field name. It uses answers with
field status `ok` and the requested type. Each field needs `minAnswers` usable
answers, defaulting to two, for an `AGREE` or `DISAGREE` verdict. Numbers report
the median and the maximum minus the minimum. Agreement uses the larger of
`absTol` and `relTol * Math.abs(median)`, with both tolerances defaulting to zero.
Booleans and string enums require unanimity to agree. They report the strict
majority value when there is one and otherwise return `null`. Their spread is
`null`.

`ledger.verifyRun(runId, telegraph)` re-reads each recorded signal and reports
`verified`, `not_found`, or `error` with its JSONL line number. Run IDs are
unique within the ledger directory. Result excerpts are capped at 300 characters.

## Testnet safety

- Use this library only with testnet endpoints and credentials.
- Apply all three budget caps before every paid call. `crossCheck` logs
  refused calls and skips fetch for them. When calling the client directly,
  use `Budget.canSpend` before the ask and `Budget.record` after a purchase.
- HTTP 402 is a failed attempt. It leaves the budget unchanged and produces
  a failed ledger event.
- Keep the API key in client configuration. The client redacts it from
  returned messages and JSON. The ledger takes no key. Pass non-secret data
  as run inputs, question parameters, and summaries.
