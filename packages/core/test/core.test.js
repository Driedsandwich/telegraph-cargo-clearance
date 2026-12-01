import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { closeSync, mkdtempSync, openSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Budget, configuredBudgetCaps } from '../src/budget.js';
import { crossCheck } from '../src/crosscheck.js';
import { Ledger } from '../src/ledger.js';
import { pickMiners } from '../src/pick_miners.js';
import { containsPrivateText, redactPrivateText } from '../src/private_text.js';
import { Telegraph } from '../src/telegraph.js';

const apiKey = 'anj_FAKE1';
const intent = 'CRYPTO_PRICE_USD';
const params = { symbol: 'BTC' };
const price = { name: 'price_usd', kind: 'number', absTol: 2 };
const caps = { perCallUsd: 0.03, perRunUsd: 0.30, perDayUsd: 2 };

test('private text detection covers email, phone and long tokens while allowing dates and ordinary labels', () => {
  for (const sensitive of [
    'ops+alerts@example.test', 'ｏｐｓ＠ｅｘａｍｐｌｅ．ｔｅｓｔ', '+1 (415) 555-0123', '090-1234-5678',
    '415.555.0123', '4155550123', 'A1b2C3d4E5f6G7h8I9j0', 'sk_test_A1b2C3d4E5f6G7h8',
  ]) {
    assert.equal(containsPrivateText('Contact ' + sensitive), true, sensitive);
    assert.equal(redactPrivateText('Contact ' + sensitive), 'Contact [REDACTED]', sensitive);
  }
  for (const publicText of ['CAISO NP15', '2026-07-15', '2026-07-15T17:00:00Z', 'Port of Seattle Terminal 18',
    '--experimental-strip-types', 'Node.js 22.17.0']) {
    assert.equal(containsPrivateText(publicText), false, publicText);
  }
});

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
  return { dir, ledger, readFiles, readLines };
}

async function check(t, respond, minerIds, options = {}) {
  const { telegraph, calls } = mockClient(respond);
  const { ledger, readFiles, readLines } = newRun(t);
  const budget = options.budget ?? new Budget(caps, new Map());
  const result = await crossCheck({
    telegraph, budget, ledger, intent, params, minerIds, fields: [price], ...options,
  });
  ledger.close({ totalCostUsd: result.totalCostUsd });
  return { result, calls, ledger, readFiles, readLines };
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
  assert.deepEqual(JSON.parse(calls[6].body), { intent, params, query: 'BTC price' });
});

test('invalid miner paths are unpaid before transport and leave the next bid available', async (t) => {
  const { result, calls, readLines } = await check(t, () => paid('p1', { price_usd: 100 }),
    ['\ud800', '..', 'p1'], { budget: new Budget({ ...caps, perRunUsd: 0.01 }, new Map()) });
  assert.equal(calls.length, 1);
  assert.ok(calls[0].url.endsWith('/ask/p1'));
  assert.equal(result.totalCostUsd, 0.01);
  const failures = readLines().slice(1, 3);
  assert.deepEqual(failures.map(({ kind }) => kind), ['bad_request', 'bad_request']);
  assert.ok(failures.every(({ reservedUsd }) => reservedUsd === undefined));
});

test('paid JSON rejects a cost rounded down by Number while accepting exact millionths', async (t) => {
  async function response(miner, source) {
    const json = await paid(miner, { price_usd: 100 }).text();
    return new Response(json.replace('"cost_usd":0.01', `"cost_usd":${source}`));
  }
  const excessive = '0.0100000000000000001';
  const invalid = await check(t, () => response('p1', excessive), ['p1', 'p2']);
  assert.equal(invalid.calls.length, 1);
  assert.equal(invalid.result.totalCostUsd, 0);
  assert.equal(invalid.readLines()[1].kind, 'charge_unknown');
  assert.equal(invalid.readLines()[1].reportedCostText, excessive);
  assert.equal(invalid.readLines()[1].reservedUsd, 0.01);

  const exact = await check(t, (call, index) => response(`p${index}`, index === 1 ? '1e-2' : '0.0100000'), ['p1', 'p2']);
  assert.equal(exact.calls.length, 2);
  assert.equal(exact.result.totalCostUsd, 0.02);
});

test('402 is a failed event and leaves the run and day budgets untouched', async (t) => {
  const store = new Map();
  const budget = new Budget(caps, store);
  const paymentRequired = () => Response.json({ error: 'low escrow' }, { status: 402 });
  const { telegraph } = mockClient(paymentRequired);
  assert.deepEqual(await telegraph.minerAsk('p1', { intent, params }), {
    ok: false, kind: 'payment_required', status: 402, message: 'low escrow', chargeStatus: 'unpaid',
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

test('a confirmed charge after UTC midnight uses the reservation day and leaves the new day available', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-27T23:59:59Z') });
  const store = new Map([['2026-11-27', 0.01], ['2026-11-28', 0.015]]);
  const budget = new Budget({ ...caps, perDayUsd: 0.02 }, store);
  const { result, readLines } = await check(t, () => {
    t.mock.timers.setTime(Date.parse('2026-11-28T00:00:01Z'));
    return paid('p1', { price_usd: 100 });
  }, ['p1'], { budget, minAnswers: 1 });
  assert.equal(result.fields.price_usd.verdict, 'AGREE');
  assert.equal(result.totalCostUsd, 0.01);
  assert.equal(readLines()[1].budgetDay, '2026-11-27');
  assert.deepEqual([...store], [['2026-11-27', 0.02], ['2026-11-28', 0.015]]);
  assert.equal(budget.canSpend(0.005).allowed, true);
});

test('an unknown charge after UTC midnight keeps the bid on the reservation day', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-27T23:59:59Z') });
  const store = new Map();
  const budget = new Budget(caps, store);
  const { calls, readLines } = await check(t, () => {
    t.mock.timers.setTime(Date.parse('2026-11-28T00:00:01Z'));
    throw new Error('Response lost');
  }, ['p1', 'p2'], { budget });
  assert.equal(calls.length, 1);
  assert.equal(readLines()[1].budgetDay, '2026-11-27');
  assert.equal(readLines()[1].reservedUsd, 0.01);
  assert.equal(readLines()[2].reason, 'charge_unknown');
  assert.deepEqual([...store], [['2026-11-27', 0.01]]);
});

test('budget caps, bids and charges use whole millionths of a dollar', async (t) => {
  for (const cap of ['perCallUsd', 'perRunUsd', 'perDayUsd']) {
    const budget = new Budget({ ...caps, [cap]: 0.03 }, new Map());
    assert.equal(budget.canSpend(0.03).allowed, true);
    assert.equal(budget.canSpend(0.030001).allowed, false);
    assert.deepEqual(budget.canSpend(0.03000000000000001), { allowed: false, reason: 'invalid_estimate' });
    assert.throws(() => budget.record(0.03000000000000001), RangeError);
  }
  const budget = new Budget({ ...caps, perRunUsd: 0.03, perDayUsd: 0.03 }, new Map());
  budget.record(0.01);
  assert.equal(budget.canSpend(0.02).allowed, true);
  assert.equal(budget.canSpend(0.020001).reason, 'per_run');
  const { result, readLines, calls } = await check(t, (call, index) => paid('p1', { price_usd: 100 },
    { cost_usd: index === 1 ? 0.01000000000000001 : 0.01 }), ['p1', 'p2']);
  assert.equal(calls.length, 1);
  assert.equal(result.totalCostUsd, 0);
  assert.equal(readLines()[1].kind, 'charge_unknown');
  assert.equal(readLines()[1].reservedUsd, 0.01);
  assert.equal(readLines()[1].reportedCostUsd, 0.01000000000000001);
  const direct = mockClient(() => assert.fail('Invalid bids must not be sent'));
  const rejected = await direct.telegraph.routedAsk({ intent, maxSpendUsd: 0.0100001 });
  assert.equal(rejected.chargeStatus, 'unpaid');
  assert.equal(rejected.kind, 'bad_request');
  assert.equal(direct.calls.length, 0);
});

test('all budget environment overrides require plain decimal USD', (t) => {
  for (const [variable, cap, fallback] of [
    ['BUDGET_PER_RUN_USD', 'perRunUsd', 0.30],
    ['BUDGET_PER_CALL_USD', 'perCallUsd', 0.03],
    ['BUDGET_PER_DAY_USD', 'perDayUsd', 2],
  ]) {
    const previous = process.env[variable];
    t.after(() => {
      if (previous === undefined) delete process.env[variable];
      else process.env[variable] = previous;
    });
    for (const invalid of ['0x10', '1e-2', 'Infinity', 'NaN', '-1', '0.0300001', '+1']) {
      process.env[variable] = invalid;
      assert.throws(() => configuredBudgetCaps(), { name: 'RangeError', message: new RegExp(variable) });
    }
    process.env[variable] = ' .032145 ';
    assert.equal(configuredBudgetCaps()[cap], 0.032145);
    process.env[variable] = '0';
    assert.equal(configuredBudgetCaps()[cap], 0);
    process.env[variable] = '  ';
    assert.equal(configuredBudgetCaps()[cap], fallback);
  }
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
    assert.deepEqual(JSON.parse(call.body), { intent, params });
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

test('cross-check requires the requested miner and intent and rejects reused signals or receipts', async (t) => {
  const ids = ['p1', 'p2', 'p3', 'p4', 'p5'];
  const { result, ledger, readLines } = await check(t, (call, index) => {
    const miner = index === 2 ? 'p1' : ids[index - 1];
    const extras = [
      {}, {}, { intent: 'another_intent' }, { signal_hash: '0xsignal-p1' },
      { fulfillment: { payments: [{ receipt_hash: '0xreceipt-p1' }] } },
    ];
    return paid(miner, { price_usd: 100 }, extras[index - 1]);
  }, ids);
  assert.equal(result.totalCostUsd, 0.05);
  assert.equal(result.fields.price_usd.verdict, 'UNKNOWN');
  assert.deepEqual(result.fields.price_usd.values.map(({ status }) => status),
    ['ok', 'provider_mismatch', 'provider_mismatch', 'duplicate_evidence', 'duplicate_evidence']);
  const records = readLines();
  assert.equal(records[2].minerId, 'p2');
  assert.equal(records[2].returnedMinerId, 'p1');
  assert.equal(records[3].returnedIntent, 'another_intent');
  const verification = await ledger.verifyRun('sample', {
    getSignal: async (hash) => ({ hash, receipt_hash: hash.replace('signal', 'receipt') }),
  });
  assert.deepEqual(verification.map(({ status }) => status), ['verified', 'mismatch', 'mismatch', 'mismatch', 'mismatch']);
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
  assert.ok(JSON.stringify(denied.readLines()).includes('forbidden'));
  const event = echoed.readLines()[1];
  assert.equal(Object.hasOwn(event, 'params'), false);
  assert.equal(Object.hasOwn(event, 'resultExcerpt'), false);
  assert.deepEqual(event.fieldStatus, { price_usd: 'pending_verification' });
});

test('a pre-response network error retries a GET once and never retries paid POSTs', async () => {
  const recovered = mockClient((call, index) => {
    if (index === 1) throw new Error('connection reset');
    return Response.json({ hash: 'p1' });
  });
  assert.deepEqual(await recovered.telegraph.getSignal('p1'), { hash: 'p1' });
  assert.equal(recovered.calls.length, 2);

  for (const method of ['minerAsk', 'routedAsk']) {
    const { telegraph, calls } = mockClient(() => { throw new Error('connection reset'); });
    const args = method === 'minerAsk' ? ['p1', { intent }] : [{ intent }];
    const failure = await telegraph[method](...args);
    assert.equal(failure.chargeStatus, 'unknown');
    assert.equal(failure.kind, 'network');
    assert.equal(calls.length, 1);
  }

  const unavailable = mockClient(() => Response.json({ message: 'oops' }, { status: 500 }));
  assert.deepEqual(await unavailable.telegraph.routedAsk({ intent }), {
    ok: false, kind: 'server', status: 500, message: 'oops', chargeStatus: 'unknown',
  });
  assert.equal(unavailable.calls.length, 1);

  const broken = mockClient(() => { throw new Error(`connection reset for ${apiKey}`); });
  const failure = await broken.telegraph.escrowBalance();
  assert.equal(failure.kind, 'network');
  assert.equal(failure.status, null);
  assert.ok(!JSON.stringify(failure).includes(apiKey));
  assert.equal(broken.calls.length, 2);
});

test('public miner and signal GETs follow same-origin redirects while paid and cross-origin requests stop', async (t) => {
  const redirect = (location) => new Response(null, { status: 307, headers: { Location: location } });
  const { telegraph, calls } = mockClient(({ url, method }) => {
    const path = new URL(url).pathname;
    if (method === 'POST') return redirect('/engine/ask/p2');
    if (path.endsWith('/miners')) return redirect('/public-miners');
    if (path === '/public-miners') return Response.json({ miners: [{ id: 'p1' }] });
    if (path === '/engine/v1/signal/signal') return redirect('/public-signal');
    if (path === '/public-signal') return Response.json({ hash: 'signal', receipt_hash: 'receipt' });
    if (path === '/engine/v1/signal/cross-origin') return redirect('https://example.invalid/receipt');
    if (path === '/engine/v1/signal/loop') return redirect(path);
    assert.fail(`Unexpected request to ${url}`);
  });
  assert.deepEqual((await telegraph.listMiners(intent)).miners, [{ id: 'p1' }]);
  const { ledger } = newRun(t);
  ledger.add({ step: 'minerAsk', intent, minerId: 'p1', ok: true, signalHash: 'signal', receiptHashes: ['receipt'] });
  ledger.close({});
  const [row] = await ledger.verifyRun('sample', telegraph);
  assert.equal(row.status, 'verified');
  assert.equal((await telegraph.getSignal('cross-origin')).status, 307);
  assert.equal((await telegraph.getSignal('loop')).status, 307);
  assert.equal((await telegraph.minerAsk('p1', { intent })).chargeStatus, 'unknown');
  assert.equal(calls.filter(({ method }) => method === 'POST').length, 1);
  assert.equal(calls.filter(({ url }) => url.endsWith('/loop')).length, 5);
  assert.ok(calls.filter(({ method }) => method === 'GET').every(({ headers }) => !headers.Authorization));
});

test('HTTP errors, a request timeout and a bad response body do not retry', async () => {
  const kinds = [[400, 'bad_request'], [403, 'forbidden'], [409, 'busy'], [429, 'rate_limited'], [503, 'server']];
  for (const [status, kind] of kinds) {
    const { telegraph, calls } = mockClient(() => new Response('try later', { status }));
    assert.deepEqual(await telegraph.minerAsk('p1', { intent }), {
      ok: false, kind, status, message: 'try later', chargeStatus: status >= 500 ? 'unknown' : 'unpaid',
    });
    assert.equal(calls.length, 1);
  }
  const hanging = mockClient(() => new Promise(() => {}), { timeoutMs: 10 });
  assert.deepEqual(await hanging.telegraph.routedAsk({ intent }), {
    ok: false, kind: 'timeout', status: null, message: 'Request timed out', chargeStatus: 'unknown',
  });
  assert.equal(hanging.calls.length, 1);
  assert.equal(hanging.calls[0].signal.aborted, true);

  const invalid = mockClient(() => new Response('invalid JSON'));
  const malformed = await invalid.telegraph.routedAsk({ intent });
  assert.equal(malformed.ok, false);
  assert.equal(malformed.status, 200);
  assert.equal(malformed.chargeStatus, 'unknown');
  assert.equal(invalid.calls.length, 1);

  const rejected = mockClient(() => ({
    ok: false, status: 402, text() { throw new Error('body unavailable'); },
  }));
  assert.equal((await rejected.telegraph.routedAsk({ intent })).chargeStatus, 'unpaid');
});

test('an unknown charge retains its bid across checks and the shared daily store', async (t) => {
  const store = new Map();
  const limits = { ...caps, perDayUsd: 0.01 };
  const budget = new Budget(limits, store);
  const respond = () => paid('p1', { price_usd: 100 }, { cost_usd: null });
  const first = await check(t, respond, ['p1', 'p2'], { budget });
  assert.equal(first.calls.length, 1);
  assert.equal(first.result.totalCostUsd, 0);
  assert.equal(first.readLines()[1].kind, 'charge_unknown');
  assert.equal(first.readLines()[1].reservedUsd, 0.01);
  assert.equal(first.readLines()[2].reason, 'charge_unknown');
  assert.equal((await check(t, respond, ['p3'], { budget })).calls.length, 0);
  const next = await check(t, respond, ['p4'], { budget: new Budget(limits, store) });
  assert.equal(next.calls.length, 0);
  assert.equal(next.readLines()[1].reason, 'per_day');
});

test('a charge above a cap or bid is recorded in full and discarded from comparison', async (t) => {
  for (const [field, reason] of [
    ['perCallUsd', 'per_call'], ['perRunUsd', 'per_run'], ['perDayUsd', 'per_day'], [null, 'provider_limit'],
  ]) {
    const budget = new Budget(field ? { ...caps, [field]: 0.01 } : caps, new Map());
    const { result, calls, readLines } = await check(t,
      () => paid('p1', { price_usd: 100 }, { cost_usd: 0.02 }),
      ['p1', 'p2'], { budget, minAnswers: 1 });
    assert.equal(calls.length, 1);
    assert.equal(result.totalCostUsd, 0.02);
    assert.equal(readLines()[1].costUsd, 0.02);
    assert.equal(readLines()[1].reason, reason);
    assert.equal(readLines()[2].reason, 'provider_limit');
    assert.equal(result.fields.price_usd.verdict, 'UNKNOWN');
    assert.equal(result.fields.price_usd.value, null);
  }
});

test('verifyRun requires the matching signal and full receipt hash set', async (t) => {
  const { ledger, readFiles } = newRun(t);
  const event = { step: 'minerAsk', intent, params, minerId: 'p1', ok: true, receiptHashes: ['r1', 'r2'] };
  ledger.add({ ...event, signalHash: '0xfound' });
  ledger.add({ ...event, signalHash: '0xmissing' });
  ledger.add({ ...event, signalHash: '0xother' });
  ledger.add({ ...event, signalHash: '0xpartial' });
  ledger.add({ ...event, signalHash: '0xnull' });
  ledger.add({ ...event, signalHash: '0xerror' });
  ledger.add({ ...event, signalHash: '0xserver' });
  ledger.add({ ...event, signalHash: '0xno-receipt', receiptHashes: [] });
  ledger.add({ ...event, signalHash: null });
  ledger.add({ ...event, kind: 'charge_unknown', ok: false, reservedUsd: 0.01 });
  ledger.add({ ...event, kind: 'payment_required', ok: false });
  ledger.close({});
  const original = readFiles();
  assert.throws(() => ledger.start('sample', {}), { code: 'EEXIST' });
  assert.deepEqual(readFiles(), original);
  const { telegraph, calls } = mockClient(({ url }) => {
    const hash = url.split('/').at(-1);
    const replies = {
      '0xfound': { hash, fulfillment: { payments: [{ receipt_hash: 'r2' }, { receipt_hash: 'r1' }] } },
      '0xother': { hash: 'unexpected', receipt_hashes: ['r1', 'r2'] },
      '0xpartial': { hash, receipt_hash: 'r1' },
      '0xnull': null,
      '0xerror': { hash, receipt_hashes: ['r1', 'r2'], error: 'unavailable' },
    };
    if (Object.hasOwn(replies, hash)) return Response.json(replies[hash]);
    return new Response(null, { status: hash === '0xserver' ? 503 : 404 });
  });
  assert.deepEqual(await ledger.verifyRun('sample', telegraph), [
    { line: 2, signalHash: '0xfound', status: 'verified' },
    { line: 3, signalHash: '0xmissing', status: 'not_found' },
    { line: 4, signalHash: '0xother', status: 'mismatch' },
    { line: 5, signalHash: '0xpartial', status: 'mismatch' },
    { line: 6, signalHash: '0xnull', status: 'mismatch' },
    { line: 7, signalHash: '0xerror', status: 'mismatch' },
    { line: 8, signalHash: '0xserver', status: 'error' },
    { line: 9, signalHash: '0xno-receipt', status: 'pending_verification' },
    { line: 10, signalHash: null, status: 'pending_verification' },
    { line: 11, signalHash: null, status: 'pending_verification' },
  ]);
  assert.equal(calls.length, 7);
  assert.ok(calls.every(({ headers }) => headers.Authorization === undefined));
  assert.deepEqual(readFiles(), original);
});

test('ledger ignores null receipt fields and rejects conflicting receipt formats', async (t) => {
  const { ledger } = newRun(t);
  ledger.add({ step: 'minerAsk', intent, minerId: 'p1', ok: true, signalHash: 'signal', receiptHashes: ['r1', 'r2'] });
  ledger.close({});
  const complete = { payments: [{ receipt_hash: 'r2' }, { receipt_hash: 'r1' }] };
  for (const [response, status] of [
    [{ receipt_hashes: null, receipt_hash: null, fulfillment: complete }, 'verified'],
    [{ receipt_hash: 'r2', fulfillment: complete }, 'verified'],
    [{ receipt_hash: 'other', fulfillment: complete }, 'mismatch'],
    [{ receipt_hashes: ['r1', 'r2'], fulfillment: { payments: [{ receipt_hash: 'other' }] } }, 'mismatch'],
  ]) {
    const [row] = await ledger.verifyRun('sample', { getSignal: async (hash) => ({ hash, ...response }) });
    assert.equal(row.status, status, JSON.stringify(response));
  }
});

test('ledger requires exact receipt-set equality regardless of order', async (t) => {
  const { ledger } = newRun(t);
  ledger.add({ step: 'minerAsk', intent, minerId: 'p1', ok: true, signalHash: 'signal', receiptHashes: ['r1', 'r2'] });
  ledger.close({});
  for (const [receipt_hashes, status] of [
    [['r1', 'r2', 'extra'], 'mismatch'], [['r1'], 'mismatch'], [['r2', 'r1'], 'verified'],
  ]) {
    const [row] = await ledger.verifyRun('sample', { getSignal: async (hash) => ({ hash, receipt_hashes }) });
    assert.equal(row.status, status, JSON.stringify(receipt_hashes));
  }
});

test('ledger creation uses owner-only permissions even with a permissive umask', { skip: process.platform === 'win32' }, (t) => {
  const oldUmask = process.umask(0);
  try {
    const { dir, ledger } = newRun(t);
    ledger.add({ step: 'minerAsk', intent, params, minerId: 'p1', ok: false });
    ledger.close({});
    const runs = join(dir, 'runs');
    assert.equal(statSync(runs).mode & 0o777, 0o700);
    assert.equal(statSync(join(runs, 'sample.jsonl')).mode & 0o777, 0o600);
  } finally {
    process.umask(oldUmask);
  }
});

test('every CLI exits nonzero when a ledger row cannot be verified', async (t) => {
  const { dir, ledger } = newRun(t);
  const event = { step: 'minerAsk', intent, params, minerId: 'p1', ok: true };
  ledger.add(event);
  ledger.close({});
  ledger.start('complete', {});
  ledger.add({ ...event, signalHash: 'fixture-signal', receiptHashes: ['fixture-receipt'] });
  ledger.close({});
  const mock = 'globalThis.fetch = async () => Response.json({ hash: "fixture-signal", receipt_hash: "fixture-receipt" });';
  const preload = 'data:text/javascript,' + encodeURIComponent(mock);
  const cwd = fileURLToPath(new URL('../../../', import.meta.url));
  const env = { ...process.env, CARGO_LEDGER_DIR: dir, CONFIG_BUYER_DATA_DIR: dir, FLEET_LEDGER_DIR: dir };
  for (const [cli, flag] of [
    ['apps/cargo-clearance/cli.js', '--verify'],
    ['apps/config-buyer/cli.js', '--verify-ledger'],
    ['apps/fleet-budget/src/cli.js', '--verify-ledger'],
  ]) {
    for (const [id, code, expected] of [['sample', 1, 'pending_verification'], ['complete', 0, 'verified']]) {
      const output = join(dir, 'cli-output');
      const fd = openSync(output, 'w');
      try {
        const child = spawn(process.execPath, ['--import', preload, cli, flag, id], {
          cwd, env, stdio: ['ignore', fd, 'inherit'],
        });
        const [status] = await once(child, 'close');
        assert.equal(status, code, cli);
        assert.equal(JSON.parse(readFileSync(output, 'utf8'))[0].status, expected);
      } finally {
        closeSync(fd);
      }
    }
  }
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

test('a miner-side upstream failure is unpaid, other 5xx stay unknown', async () => {
  const upstream = mockClient(() => Response.json({ error: 'upstream call failed: status 500', miner_id: '93138' }, { status: 500 }));
  const failed = await upstream.telegraph.minerAsk('93138', { intent });
  assert.equal(failed.chargeStatus, 'unpaid');
  const upstream400 = mockClient(() => Response.json({ error: 'upstream error 400: bad url', miner_id: '190161' }, { status: 500 }));
  assert.equal((await upstream400.telegraph.minerAsk('190161', { intent })).chargeStatus, 'unpaid');
  const noMiner = mockClient(() => Response.json({ error: 'no_compatible_miner', intent }, { status: 503 }));
  assert.equal((await noMiner.telegraph.minerAsk('170113', { intent })).chargeStatus, 'unpaid');
  const withReceipt = mockClient(() => Response.json({ error: 'late failure', receipt: { receipt_hash: '0x1' } }, { status: 500 }));
  assert.equal((await withReceipt.telegraph.minerAsk('170113', { intent })).chargeStatus, 'unknown');
  const other = mockClient(() => new Response('gateway down', { status: 502 }));
  assert.equal((await other.telegraph.minerAsk('93138', { intent })).chargeStatus, 'unknown');
});
