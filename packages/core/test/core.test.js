import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Budget } from '../src/budget.js';
import { crossCheck } from '../src/crosscheck.js';
import { Ledger } from '../src/ledger.js';
import { pickMiners } from '../src/pick_miners.js';
import { Telegraph } from '../src/telegraph.js';

const apiKey = 'anjoman_TESTKEY123456';
const intent = 'CRYPTO_PRICE_USD';
const params = { symbol: 'BTC' };
const price = { name: 'price_usd', kind: 'number', absTol: 2 };
const caps = { perCallUsd: 0.03, perRunUsd: 0.30, perDayUsd: 2 };

function mockClient(respond, options = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, ...init });
    return respond(calls.at(-1), calls.length);
  };
  return { calls, telegraph: new Telegraph({ apiKey, ...options, fetchImpl }) };
}

function paid(minerId, result, extras = {}) {
  return Response.json({
    miner_id: minerId,
    result,
    result_shape: 'intent',
    field_status: Object.fromEntries(Object.keys(result).map((field) => [field, 'ok'])),
    intent,
    cost_usd: 0.01,
    signal_hash: `0xsignal-${minerId}`,
    fulfillment: {
      payments: [{ miner: minerId, intent, amount_uusdc: 10_000, receipt_hash: `0xreceipt-${minerId}` }],
    },
    ...extras,
  });
}

function newRun(t) {
  const dir = mkdtempSync(join(tmpdir(), 'telegraph-core-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const ledger = new Ledger(dir);
  ledger.start('sample', { intent, params });
  const runsDir = join(dir, 'runs');
  const readFiles = () => readdirSync(runsDir).map((file) => readFileSync(join(runsDir, file), 'utf8'));
  const readLines = () => readFiles()[0].trimEnd().split('\n').map((line) => JSON.parse(line));
  return { ledger, readFiles, readLines };
}

async function check(t, respond, minerIds, options = {}) {
  const { telegraph, calls } = mockClient(respond);
  const { ledger, readFiles, readLines } = newRun(t);
  const budget = options.budget ?? new Budget(caps, new Map());
  const result = await crossCheck({
    telegraph, budget, ledger, intent, params, minerIds, fields: [price], ...options,
  });
  ledger.close({ totalCostUsd: result.totalCostUsd });
  return { result, calls, readFiles, readLines };
}

test('public reads use the node, paid and account calls authenticate on the backend', async () => {
  const miners = [{ id: '190069', slug: 'btc', name: 'Bitcoin' }];
  const balance = { effectiveBalance: '1.23', escrowBalance: '1.42', unbilled: '0.19' };
  const replies = [
    [intent], { name: intent }, { miners }, { hash: '0x/abc' }, balance, { day: '0.01' },
  ];
  const { telegraph, calls } = mockClient((call, index) => (
    index <= replies.length
      ? Response.json(replies[index - 1])
      : paid('190069', { price_usd: 77648.8 })
  ));
  assert.deepEqual(await telegraph.listIntents(), replies[0]);
  assert.deepEqual(await telegraph.getIntent('price/btc'), replies[1]);
  assert.deepEqual(await telegraph.listMiners(intent), replies[2]);
  assert.deepEqual(await telegraph.getSignal('0x/abc'), replies[3]);
  assert.deepEqual(await telegraph.escrowBalance(), balance);
  assert.deepEqual(await telegraph.spend(), replies[5]);
  const { at, latencyMs, ...purchase } = await telegraph.routedAsk({
    intent, params, query: 'BTC price', maxSpendUsd: 0.02,
  });
  assert.deepEqual(purchase, {
    ok: true,
    minerId: '190069',
    intent,
    result: { price_usd: 77648.8 },
    resultShape: 'intent',
    fieldStatus: { price_usd: 'ok' },
    costUsd: 0.01,
    signalHash: '0xsignal-190069',
    payments: [{ miner: '190069', intent, amount_uusdc: 10_000, receipt_hash: '0xreceipt-190069' }],
    status: 200,
  });
  assert.equal(new Date(at).toISOString(), at);
  assert.ok(latencyMs >= 0);
  assert.deepEqual(calls.map(({ url }) => url), [
    'https://devnode.telegraphprotocol.com/engine/v1/intents',
    'https://devnode.telegraphprotocol.com/engine/v1/intents/price%2Fbtc',
    `https://devnode.telegraphprotocol.com/engine/v1/intents/${intent}/miners`,
    'https://devnode.telegraphprotocol.com/engine/v1/signal/0x%2Fabc',
    'https://backend.telegraphprotocol.com/engine/escrow/balance',
    'https://backend.telegraphprotocol.com/agent/spend',
    'https://backend.telegraphprotocol.com/engine/ask',
  ]);
  for (const call of calls.slice(0, 4)) {
    assert.equal(call.method, 'GET');
    assert.equal(call.headers.Authorization, undefined);
  }
  for (const call of calls.slice(4)) assert.equal(call.headers.Authorization, `Bearer ${apiKey}`);
  assert.equal(calls[6].method, 'POST');
  assert.equal(calls[6].headers['Content-Type'], 'application/json');
  assert.deepEqual(JSON.parse(calls[6].body), { intent, params, query: 'BTC price', maxSpendUsd: 0.02 });
});

test('402 is a failed event and leaves the run and day budgets untouched', async (t) => {
  const store = new Map();
  const budget = new Budget(caps, store);
  const paymentRequired = () => Response.json({ error: 'low escrow' }, { status: 402 });
  const { telegraph } = mockClient(paymentRequired);
  assert.deepEqual(await telegraph.minerAsk('p1', { intent, params }), {
    ok: false, kind: 'payment_required', status: 402, message: 'low escrow',
  });
  const { result, readLines, calls } = await check(t, paymentRequired, ['p1'], { budget });
  assert.equal(calls.length, 1);
  assert.deepEqual(result.purchases, []);
  assert.equal(result.totalCostUsd, 0);
  assert.equal(store.size, 0);
  assert.equal(budget.canSpend(caps.perCallUsd).allowed, true);
  assert.equal(readLines()[1].ok, false);
  assert.equal(readLines()[1].kind, 'payment_required');
  assert.equal(readLines()[1].costUsd, 0);
});

test('a per-call budget refusal is logged without calling fetch', async (t) => {
  const statusIfCalled = () => Response.json({}, { status: 500 });
  const { result, calls, readLines } = await check(t, statusIfCalled, ['p1'], { estimateUsd: 0.04 });
  assert.equal(calls.length, 0);
  assert.deepEqual(result.purchases, []);
  assert.equal(result.totalCostUsd, 0);
  assert.equal(readLines()[1].ok, false);
  assert.equal(readLines()[1].kind, 'budget_refused');
  assert.equal(readLines()[1].reason, 'per_call');
});

test('run caps and shared UTC day caps apply to recorded costs', () => {
  const store = new Map();
  const limits = { ...caps, perRunUsd: 0.03, perDayUsd: 0.04 };
  const budget = new Budget(limits, store);
  budget.record(0.01);
  assert.equal(budget.canSpend(0.02).allowed, true);
  budget.record(0.02);
  assert.deepEqual(budget.canSpend(0.01), { allowed: false, reason: 'per_run' });
  const nextRun = new Budget(limits, store);
  assert.equal(nextRun.canSpend(0.01).allowed, true);
  assert.deepEqual(nextRun.canSpend(0.02), { allowed: false, reason: 'per_day' });
});

test('concurrent cross-checks sharing a day budget wait for the first charge', async (t) => {
  const store = new Map();
  const limits = { ...caps, perDayUsd: 0.01 };
  let release;
  const wait = new Promise((resolve) => { release = resolve; });
  const respond = async () => {
    await wait;
    return paid('p1', { price_usd: 100 });
  };
  const first = check(t, respond, ['p1'], { budget: new Budget(limits, store) });
  const second = check(t, respond, ['p1'], { budget: new Budget(limits, store) });
  await new Promise((resolve) => setImmediate(resolve));
  release();
  const [bought, refused] = await Promise.all([first, second]);
  assert.equal(bought.calls.length, 1);
  assert.equal(refused.calls.length, 0);
  assert.equal(refused.readLines()[1].reason, 'per_day');
});

test('numeric cross-check reports the median, spread, spend and per-miner status', async (t) => {
  const ids = ['p1', 'p2', 'p3'];
  const numbers = [100, 101, 100.5];
  const { result, readLines, calls } = await check(t, (call, index) => (
    paid(ids[index - 1], { price_usd: numbers[index - 1] })
  ), ids);
  assert.deepEqual(result.fields.price_usd, {
    verdict: 'AGREE',
    value: 100.5,
    spread: 1,
    values: ids.map((minerId, index) => ({ minerId, value: numbers[index], status: 'ok' })),
  });
  assert.equal(result.totalCostUsd, 0.03);
  assert.equal(result.purchases.length, 3);
  assert.deepEqual(readLines()[1].receiptHashes, ['0xreceipt-p1']);
  for (const [index, call] of calls.entries()) {
    assert.equal(call.url, `https://backend.telegraphprotocol.com/engine/ask/${ids[index]}`);
    assert.deepEqual(JSON.parse(call.body), { intent, params, maxSpendUsd: 0.01 });
  }
});

test('numeric cross-check reports disagreement outside tolerance', async (t) => {
  const ids = ['p1', 'p2', 'p3'];
  const numbers = [100, 150, 101];
  const { result } = await check(t, (call, index) => (
    paid(ids[index - 1], { price_usd: numbers[index - 1] })
  ), ids);
  assert.equal(result.fields.price_usd.verdict, 'DISAGREE');
  assert.equal(result.fields.price_usd.value, 101);
  assert.equal(result.fields.price_usd.spread, 50);
});

test('an unfulfilled field leaves one usable answer and an UNKNOWN verdict', async (t) => {
  const { result } = await check(t, (call, index) => paid(`p${index}`, { price_usd: 100 }, {
    field_status: { price_usd: index === 1 ? 'ok' : 'unfulfilled' },
  }), ['p1', 'p2']);
  assert.equal(result.fields.price_usd.verdict, 'UNKNOWN');
  assert.deepEqual(result.fields.price_usd.values.map(({ status }) => status), ['ok', 'unfulfilled']);
});

test('bool answers must be unanimous to agree', async (t) => {
  const ids = ['p1', 'p2'];
  const fields = [{ name: 'available', kind: 'bool' }];
  const agree = await check(t, (call, index) => paid(`p${index}`, { available: true }), ids, { fields });
  assert.equal(agree.result.fields.available.verdict, 'AGREE');
  assert.equal(agree.result.fields.available.value, true);
  const mixed = await check(t, (call, index) => paid(`p${index}`, { available: index === 1 }), ids, { fields });
  assert.equal(mixed.result.fields.available.verdict, 'DISAGREE');
  assert.equal(mixed.result.fields.available.value, null);
});

test('relative tolerance and enum majority are reported independently', async (t) => {
  const fields = [{ name: 'number', kind: 'number', absTol: 1, relTol: 0.10 }, { name: 'label', kind: 'enum' }];
  const { result } = await check(t, (call, index) => paid(`p${index}`, {
    number: [200, 201, 220][index - 1],
    label: index === 3 ? 'closed' : 'open',
  }), ['p1', 'p2', 'p3'], { fields });
  assert.equal(result.fields.number.verdict, 'AGREE');
  assert.equal(result.fields.label.verdict, 'DISAGREE');
  assert.equal(result.fields.label.value, 'open');
});

test('the key is redacted from errors, returned data, thrown pick errors and all ledger files', async (t) => {
  const echo = ({ headers }) => Response.json({ message: `Denied: ${headers.Authorization}` }, { status: 403 });
  const { telegraph } = mockClient(echo);
  const error = await telegraph.routedAsk({ intent, params });
  assert.equal(error.message, 'Denied: Bearer [REDACTED]');
  const denied = await check(t, echo, ['p1']);
  const echoed = await check(t, ({ headers }) => paid('p1', {
    price_usd: 100, [apiKey]: headers.Authorization, note: 'x'.repeat(400),
  }, { signal_hash: `echo-${apiKey}` }), ['p1']);
  const publicError = mockClient(() => Response.json({ detail: apiKey }, { status: 403 })).telegraph;
  await assert.rejects(pickMiners(publicError, intent), (thrown) => {
    assert.equal(thrown.message, '[REDACTED]');
    assert.ok(!String(thrown).includes(apiKey));
    return true;
  });
  for (const output of [error, denied.result, echoed.result]) {
    assert.ok(!JSON.stringify(output).includes(apiKey));
  }
  for (const contents of [...denied.readFiles(), ...echoed.readFiles()]) {
    assert.ok(!contents.includes(apiKey));
  }
  assert.equal(denied.readLines()[1].kind, 'forbidden');
  assert.equal(echoed.readLines()[1].resultExcerpt.length, 300);
});

test('a pre-response network error retries once and an HTTP 500 never retries', async () => {
  const recovered = mockClient((call, index) => {
    if (index === 1) throw new Error('connection reset');
    return paid('p1', { price_usd: 100 });
  });
  assert.equal((await recovered.telegraph.minerAsk('p1', { intent, params })).ok, true);
  assert.equal(recovered.calls.length, 2);

  const unavailable = mockClient(() => Response.json({ message: 'oops' }, { status: 500 }));
  assert.deepEqual(await unavailable.telegraph.routedAsk({ intent }), {
    ok: false, kind: 'server', status: 500, message: 'oops',
  });
  assert.equal(unavailable.calls.length, 1);

  const broken = mockClient(() => { throw new Error(`connection reset for ${apiKey}`); });
  const failure = await broken.telegraph.escrowBalance();
  assert.equal(failure.kind, 'network');
  assert.equal(failure.status, null);
  assert.ok(!JSON.stringify(failure).includes(apiKey));
  assert.equal(broken.calls.length, 2);
});

test('HTTP errors, a request timeout and a bad response body do not retry', async () => {
  const kinds = [[400, 'bad_request'], [403, 'forbidden'], [409, 'busy'], [429, 'rate_limited'], [503, 'server']];
  for (const [status, kind] of kinds) {
    const { telegraph, calls } = mockClient(() => new Response('try later', { status }));
    assert.deepEqual(await telegraph.minerAsk('p1', { intent }), {
      ok: false, kind, status, message: 'try later',
    });
    assert.equal(calls.length, 1);
  }
  const hanging = mockClient(() => new Promise(() => {}), { timeoutMs: 10 });
  assert.deepEqual(await hanging.telegraph.routedAsk({ intent }), {
    ok: false, kind: 'timeout', status: null, message: 'Request timed out',
  });
  assert.equal(hanging.calls.length, 1);
  assert.equal(hanging.calls[0].signal.aborted, true);

  const invalid = mockClient(() => new Response('invalid JSON'));
  const malformed = await invalid.telegraph.routedAsk({ intent });
  assert.equal(malformed.ok, false);
  assert.equal(malformed.status, 200);
  assert.equal(invalid.calls.length, 1);
});

test('verifyRun reports a found signal and a 404 on their JSONL line numbers', async (t) => {
  const { ledger, readFiles } = newRun(t);
  const event = { step: 'minerAsk', intent, params, minerId: 'p1', ok: true };
  ledger.add({ ...event, signalHash: '0xfound' });
  ledger.add({ ...event, signalHash: '0xmissing' });
  ledger.close({});
  const original = readFiles();
  assert.throws(() => ledger.start('sample', {}), { code: 'EEXIST' });
  assert.deepEqual(readFiles(), original);
  const { telegraph, calls } = mockClient(({ url }) => (
    url.endsWith('/0xfound') ? Response.json({ hash: '0xfound' }) : new Response(null, { status: 404 })
  ));
  assert.deepEqual(await ledger.verifyRun('sample', telegraph), [
    { line: 2, signalHash: '0xfound', status: 'verified' },
    { line: 3, signalHash: '0xmissing', status: 'not_found' },
  ]);
  assert.equal(calls.length, 2);
  assert.ok(calls.every(({ headers }) => headers.Authorization === undefined));
  assert.deepEqual(readFiles(), original);
});

test('pickMiners is seeded, keeps the leading pair, and explores outside the top three', async () => {
  const miners = ['m1', 'm2', 'm3', 'm4', 'm5'].map((id) => ({ id, slug: id, name: id }));
  const { telegraph } = mockClient(() => Response.json({ miners }));
  const selected = await pickMiners(telegraph, intent, 3, 'alice');
  assert.deepEqual(await pickMiners(telegraph, intent, 3, 'alice'), selected);
  assert.notDeepEqual(await pickMiners(telegraph, intent, 3, 'bob'), selected);
  assert.deepEqual(selected.slice(0, 2), ['m1', 'm2']);
  assert.ok(['m4', 'm5'].includes(selected[2]));
  assert.deepEqual(await pickMiners(telegraph, intent, 8, 'alice'), miners.map(({ id }) => id));
});
