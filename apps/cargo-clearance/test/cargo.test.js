import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { Readable } from 'node:stream';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { Ledger } from '../../../packages/core/src/ledger.js';
import { Telegraph } from '../../../packages/core/src/telegraph.js';
import { startPage } from '../../test-support/web.js';
import serverlessConfig from '../api/config.js';
import serverlessRun from '../api/run.js';
import { createCargoServer } from '../server.js';
import { handleRun } from '../src/http.js';
import { readRun, runCargo } from '../src/run.js';

const key = 'anj_CARGO_FIXTURE_KEY';
const sanctions = 'SANCTIONS_SCREENING_MATCH_GENERAL';
const corridor = 'EVENT_OUTCOME_RESOLUTION_GENERAL';
const fixture = (name) => JSON.parse(readFileSync(new URL(`../examples/${name}.json`, import.meta.url)));
const ticket = fixture('open-corridor');

function setEnv(t, name, value) {
  const previous = process.env[name];
  process.env[name] = value;
  t.after(() => {
    if (previous === undefined) delete process.env[name];
    else process.env[name] = previous;
  });
}

function paid({ intent, id, index }, result, extra = {}) {
  return Response.json({
    miner_id: id,
    intent,
    result,
    field_status: Object.fromEntries(Object.keys(result).map((field) => [field, 'ok'])),
    cost_usd: 0.01,
    signal_hash: `0xsignal-${index}`,
    fulfillment: {
      payments: [{ miner: id, intent, amount_uusdc: 10000, receipt_hash: `0xreceipt-${index}` }],
    },
    ...extra,
  });
}

function harness(t, answer, { minerCount = 5, discovery } = {}) {
  const ledgerDir = mkdtempSync(join(tmpdir(), 'cargo-test-'));
  t.after(() => rmSync(ledgerDir, { recursive: true, force: true }));
  setEnv(t, 'TELEGRAPH_API_KEY', key);
  setEnv(t, 'BUDGET_PER_CALL_USD', '0.03');
  setEnv(t, 'BUDGET_PER_RUN_USD', '0.30');
  setEnv(t, 'BUDGET_PER_DAY_USD', '2.00');
  const reads = [];
  const asks = [];
  const fetchImpl = async (url, request) => {
    const path = new URL(url).pathname;
    if (request.method === 'GET') {
      assert.equal(request.headers.Authorization, undefined);
      reads.push(path);
      if (path.startsWith('/engine/v1/signal/')) {
        const hash = path.split('/').at(-1);
        return Response.json({ hash, receipt_hash: hash.replace('signal', 'receipt') });
      }
      const intent = path.split('/').at(-2);
      return discovery?.(intent) ?? Response.json({
        miners: Array.from({ length: minerCount }, (_, i) => ({ id: `m${i + 1}` })),
      });
    }
    assert.equal(request.headers.Authorization, `Bearer ${key}`);
    const question = {
      id: path.split('/').at(-1), index: asks.length + 1, ...JSON.parse(request.body),
    };
    asks.push(question);
    return answer?.(question) ?? paid(question, question.intent === sanctions
      ? { matched: false, matches: 'No matches found.' } : { outcome: 'no' });
  };
  const options = { ledgerDir, fetchImpl };
  return {
    options, reads, asks,
    run: (input = ticket) => runCargo(input, options),
    journal: (id) => readFileSync(join(ledgerDir, 'runs', `${id}.jsonl`), 'utf8'),
  };
}

test('CLEAR buys three sanctions and two corridor answers through the core picker', async (t) => {
  const { run, reads, asks, options, journal } = harness(t);
  const result = await run();
  assert.equal(result.decision, 'CLEAR');
  assert.deepEqual(reads, [
    `/engine/v1/intents/${sanctions}/miners`,
    `/engine/v1/intents/${corridor}/miners`,
  ]);
  assert.deepEqual(asks.slice(0, 2).map(({ id }) => id), ['m1', 'm2']);
  assert.match(asks[2].id, /^m[45]$/);
  assert.equal(asks[3].id, 'm1');
  assert.match(asks[4].id, /^m[345]$/);
  for (const ask of asks) {
    assert.equal(ask.maxSpendUsd, undefined);
    assert.deepEqual(ask.params, ask.intent === sanctions ? { name: ticket.counterparty } : {
      event: 'As of 2026-11-27, is commercial shipping between Port Hedland and Qingdao suspended or closed?',
    });
  }
  assert.deepEqual(result.economics, {
    deskMarginUsdPerTon: 12,
    totalCostTestUsdc: 0.05,
    costPerTonTestUsdc: 0.00001,
    marginAfterIntelligencePerTon: 11.99999,
    usefulOutcomes: 2,
    costPerUsefulOutcomeTestUsdc: 0.025,
  });
  assert.deepEqual(result.checks[0].evidence[0], {
    step: 'counterparty', intent: sanctions, minerId: 'm1', value: false, fieldStatus: 'ok',
    matches: 'No matches found.', purchased: true, failure: null, budgetReason: null,
    costTestUsdc: 0.01, signalHash: '0xsignal-1', receiptHashes: ['0xreceipt-1'],
    signalUrl: 'https://devnode.telegraphprotocol.com/engine/v1/signal/0xsignal-1',
  });
  const saved = readRun(result.runId, options.ledgerDir);
  assert.equal(saved.decision, result.decision);
  assert.deepEqual(saved.economics, result.economics);
  assert.equal(saved.ticket, null);
  const verification = await new Ledger(options.ledgerDir)
    .verifyRun(result.runId, new Telegraph({ fetchImpl: options.fetchImpl }));
  assert.equal(verification.length, 5);
  assert.ok(verification.every(({ status }) => status === 'verified'));
  const records = journal(result.runId).trim().split('\n').map(JSON.parse);
  assert.equal(records[1].step, 'counterparty');
  assert.deepEqual(records[1].receiptHashes, ['0xreceipt-1']);
  assert.equal(records.at(-1).summary.decision, 'CLEAR');
});

test('REJECT names the counterparty with an agreed sanctions match and preserves match text', async (t) => {
  const { run } = harness(t, (ask) => ask.intent === sanctions
    ? paid(ask, { matched: true, matches: 'Fictional fixture match record' }) : undefined);
  const result = await run(fixture('sanctions-screen'));
  assert.equal(result.decision, 'REJECT');
  assert.match(result.reason, /counterparty.*PDVSA.*sanctions match/);
  assert.equal(result.checks[0].evidence[0].matches, 'Fictional fixture match record');
});

test('vessel screening is added automatically and can cause REJECT', async (t) => {
  const vessel = 'MV Example Trader';
  const { run, asks } = harness(t, (ask) => ask.params.name === vessel
    ? paid(ask, { matched: true, matches: ['fixture entry'] }) : undefined);
  const result = await run({ ...ticket, vessel });
  assert.equal(result.decision, 'REJECT');
  assert.match(result.reason, /vessel.*MV Example Trader/);
  assert.equal(asks.length, 8);
  assert.equal(asks.filter((ask) => ask.params.name === vessel).length, 3);
  assert.equal(result.checks[1].evidence[0].matches, '["fixture entry"]');
  assert.equal(result.economics.totalCostTestUsdc, 0.08);
});

test('REJECT names the corridor when its miners agree that shipping is suspended', async (t) => {
  const { run } = harness(t, (ask) => ask.intent === corridor
    ? paid(ask, { outcome: 'yes' }) : undefined);
  const result = await run();
  assert.equal(result.decision, 'REJECT');
  assert.match(result.reason, /corridor.*Port Hedland.*Qingdao.*suspended/);
});

test('HOLD names the disagreement even when another check finds a sanctions match', async (t) => {
  const { run } = harness(t, (ask) => paid(ask, ask.intent === sanctions
    ? { matched: true, matches: 'Fixture match' }
    : { outcome: ask.index === 4 ? 'yes' : 'no' }));
  const result = await run();
  assert.equal(result.decision, 'HOLD');
  assert.match(result.reason, /corridor.*disagreed/);
  assert.deepEqual(result.checks.map(({ verdict, disposition }) => [verdict, disposition]), [
    ['AGREE', 'REJECT'], ['DISAGREE', 'HOLD'],
  ]);
  assert.equal(result.economics.usefulOutcomes, 1);
});

test('HOLD names a corridor whose miners agree the event is unresolved', async (t) => {
  const { run } = harness(t, (ask) => ask.intent === corridor
    ? paid(ask, { outcome: 'unresolved' }) : undefined);
  const result = await run(fixture('unresolved-corridor'));
  assert.equal(result.decision, 'HOLD');
  assert.match(result.reason, /corridor.*unresolved/);
  assert.equal(result.checks[1].verdict, 'AGREE');
  assert.equal(result.checks[1].value, 'unresolved');
});

test('zero and negative tons are refused with zero fetch calls or ledger writes', async (t) => {
  const { run, reads, asks, options } = harness(t);
  const zero = fixture('zero-tons');
  for (const input of [zero, { ...zero, tons: -1 }]) {
    const result = await run(input);
    assert.equal(result.decision, 'REFUSED');
    assert.match(result.reason, /positive/);
    assert.equal(result.runId, null);
    assert.equal(result.economics.totalCostTestUsdc, 0);
    assert.equal(result.economics.costPerTonTestUsdc, null);
  }
  assert.equal(reads.length + asks.length, 0);
  assert.equal(existsSync(join(options.ledgerDir, 'runs')), false);
});

test('Cargo refuses private text in every free-text ticket field before discovery or ledger writes', async (t) => {
  const { options, reads, asks } = harness(t);
  const route = createCargoServer(options).listeners('request')[0];
  for (const field of ['counterparty', 'vessel', 'commodity', 'loadPort', 'dischargePort']) {
    for (const sensitive of ['cargo@example.test', '+1 (415) 555-0123', 'A1b2C3d4E5f6G7h8I9j0']) {
      const response = await request(route, { body: { ...ticket, [field]: 'Public ' + sensitive } });
      assert.equal(response.status, 422, field);
      assert.equal(JSON.parse(response.text).ticket, null);
      assert.equal(response.text.includes(sensitive), false);
    }
  }
  assert.deepEqual(reads, []);
  assert.deepEqual(asks, []);
  assert.equal(existsSync(join(options.ledgerDir, 'runs')), false);
});

test('Cargo masks contact details in displayed matches and saves only clearance and proof data', async (t) => {
  const { run, journal, options } = harness(t, (ask) => ask.intent === sanctions
    ? paid(ask, { matched: true, matches: 'Write to cargo@example.test or call +1 (415) 555-0123.' }) : undefined);
  const input = { ...ticket, counterparty: 'Example Public Shipping' };
  const result = await run(input);
  assert.equal(result.checks[0].evidence[0].matches, 'Write to [REDACTED] or call [REDACTED].');
  assert.match(result.reason, /Example Public Shipping/);
  const saved = readRun(result.runId, options.ledgerDir);
  assert.equal(saved.reason, 'counterparty: Miners agreed on a sanctions match.');
  assert.equal(saved.ticket, null);
  assert.equal(saved.checks[0].target, null);
  assert.equal(saved.checks[0].evidence[0].matches, null);
  assert.deepEqual(saved.checks[0].evidence[0].receiptHashes, result.checks[0].evidence[0].receiptHashes);
  const contents = journal(result.runId);
  assert.doesNotMatch(contents, /Example Public Shipping|cargo@example\.test|555-0123|resultExcerpt/);
  assert.deepEqual(JSON.parse(contents.split('\n')[0]).input,
    { tons: ticket.tons, buyPriceUsd: ticket.buyPriceUsd, sellPriceUsd: ticket.sellPriceUsd });
});

test('a per-run budget refusal holds the affected checks and does not place the refused buys', async (t) => {
  const { run, asks, journal } = harness(t);
  setEnv(t, 'BUDGET_PER_RUN_USD', '0.02');
  const result = await run();
  assert.equal(result.decision, 'HOLD');
  assert.match(result.reason, /counterparty.*budget_refused \(per_run\)/);
  assert.equal(asks.length, 2);
  assert.equal(result.economics.totalCostTestUsdc, 0.02);
  assert.equal(result.economics.costPerUsefulOutcomeTestUsdc, null);
  assert.equal(result.checks[0].evidence[2].purchased, false);
  assert.equal(result.checks[1].evidence[0].budgetReason, 'per_run');
  assert.match(journal(result.runId), /"kind":"budget_refused","reason":"per_run"/);
});

test('Cargo completes all required purchases at the exact per-run cap', async (t) => {
  const { run, asks, journal } = harness(t);
  setEnv(t, 'BUDGET_PER_RUN_USD', '0.05');
  const result = await run();
  assert.equal(result.decision, 'CLEAR');
  assert.deepEqual(result.checks.map(({ verdict }) => verdict), ['AGREE', 'AGREE']);
  assert.equal(asks.length, 5);
  assert.equal(result.economics.totalCostTestUsdc, 0.05);
  assert.doesNotMatch(journal(result.runId), /budget_refused/);
});

test('a paid but unfulfilled check counts in total, per-ton and per-useful-outcome costs', async (t) => {
  const { run, journal } = harness(t, (ask) => ask.index === 2
    ? paid(ask, { matched: false, matches: 'Lookup incomplete' }, {
      field_status: { matched: 'unfulfilled' }, cost_usd: 0.0075,
    }) : undefined);
  const result = await run({ ...ticket, tons: 1250 });
  assert.equal(result.decision, 'HOLD');
  assert.match(result.reason, /counterparty.*usable answers/);
  const { verdict, evidence } = result.checks[0];
  assert.equal(verdict, 'UNKNOWN');
  assert.equal(evidence[1].purchased, true);
  assert.equal(evidence[1].fieldStatus, 'unfulfilled');
  assert.equal(evidence[1].costTestUsdc, 0.0075);
  assert.match(journal(result.runId), /"costUsd":0.0075/);
  assert.equal(result.economics.totalCostTestUsdc, 0.0475);
  assert.equal(result.economics.costPerTonTestUsdc, 0.000038);
  assert.equal(result.economics.marginAfterIntelligencePerTon, 11.999962);
  assert.equal(result.economics.costPerUsefulOutcomeTestUsdc, 0.0475);
});

test('a 402 is a failed attempt with no purchase, charge or receipt', async (t) => {
  const { run } = harness(t, (ask) => ask.index === 4
    ? Response.json({ error: 'Low test balance', cost_usd: 0.01 }, { status: 402 }) : undefined);
  const result = await run();
  assert.equal(result.decision, 'HOLD');
  assert.match(result.reason, /corridor.*payment_required/);
  assert.equal(result.economics.totalCostTestUsdc, 0.04);
  const row = result.checks[1].evidence[0];
  assert.equal(row.purchased, false);
  assert.equal(row.costTestUsdc, 0);
  assert.equal(row.signalHash, null);
  assert.deepEqual(row.receiptHashes, []);
});

test('a charge above the bid stops later Cargo checks and is charged in full', async (t) => {
  const { run, asks, journal } = harness(t, (ask) => paid(ask, { matched: true }, { cost_usd: 0.02 }));
  const result = await run();
  assert.equal(asks.length, 1);
  assert.equal(result.decision, 'HOLD');
  assert.equal(result.economics.totalCostTestUsdc, 0.02);
  assert.equal(result.checks[0].evidence[0].failure, 'charge_exceeded');
  assert.equal(result.checks[0].evidence[0].value, null);
  assert.equal(result.checks[1].evidence[0].budgetReason, 'provider_limit');
  assert.match(journal(result.runId), /"costUsd":0.02/);
});

test('Cargo holds answers that are missing receipt or signal evidence', async (t) => {
  const { run, options } = harness(t, (ask) => {
    if (ask.index === 1) return paid(ask, { matched: false }, { signal_hash: null, fulfillment: null });
    if (ask.index === 2) return paid(ask, { matched: false }, { fulfillment: { payments: { malformed: true } } });
  });
  const result = await run();
  assert.equal(result.decision, 'HOLD');
  assert.equal(result.economics.totalCostTestUsdc, 0.05);
  assert.deepEqual(result.checks[0].evidence.map(({ fieldStatus }) => fieldStatus),
    ['pending_verification', 'pending_verification', 'ok']);
  const rows = await new Ledger(options.ledgerDir).verifyRun(result.runId, new Telegraph(options));
  assert.deepEqual(rows.map(({ status }) => status),
    ['pending_verification', 'pending_verification', 'verified', 'verified', 'verified']);
});

test('Cargo holds the full cost of a paid answer with one of two receipts missing', async (t) => {
  const { run, options, journal } = harness(t, (ask) => ask.index === 4
    ? paid(ask, { outcome: 'no' }, { fulfillment: { payments: [
      { amount_uusdc: 5000, receipt_hash: '0xreceipt-4' }, { amount_uusdc: 5000 },
    ] } }) : undefined);
  const result = await run();
  assert.equal(result.decision, 'HOLD');
  const check = result.checks[1];
  assert.equal(check.verdict, 'UNKNOWN');
  assert.equal(check.value, null);
  assert.equal(check.evidence[0].costTestUsdc, 0.01);
  assert.deepEqual(check.evidence[0].receiptHashes, ['0xreceipt-4']);
  const record = journal(result.runId).trim().split('\n').map(JSON.parse)[4];
  assert.equal(record.paymentCount, 2);
  assert.equal(record.missingReceiptCount, 1);
  const rows = await new Ledger(options.ledgerDir).verifyRun(result.runId, new Telegraph(options));
  assert.equal(rows[3].status, 'pending_verification');
});

test('a shortage of distinct miners or failed discovery produces a named HOLD', async (t) => {
  const { run, asks } = harness(t, undefined, {
    minerCount: 2,
    discovery: (intent) => intent === corridor ? new Response(null, { status: 503 }) : undefined,
  });
  const result = await run();
  assert.equal(result.decision, 'HOLD');
  assert.match(result.reason, /counterparty.*2 of 3/);
  assert.equal(asks.length, 0);
  assert.match(result.checks[1].reason, /discovery failed/i);
});

async function request(listener, { url = '/api/run', method = 'POST', body, raw, headers } = {}) {
  const req = Readable.from(raw === undefined ? [] : [Buffer.from(raw)]);
  Object.assign(req, { url, method, headers: { 'content-type': 'application/json', ...headers }, body });
  const response = { headers: {} };
  const res = {
    setHeader(name, value) { response.headers[name] = value; },
    writeHead(status, headers) { Object.assign(response, { status, headers: { ...response.headers, ...headers } }); },
    end(contents) { response.text = contents?.toString(); },
  };
  await listener(req, res);
  return response;
}

test('Cargo reuses a keyed run across HTTP entry points, including a duplicate while it is pending', async (t) => {
  const entered = Promise.withResolvers();
  const provider = Promise.withResolvers();
  const { asks, options } = harness(t, ({ index }) => {
    if (index > 1) throw new Error('Lost response');
    entered.resolve();
    return provider.promise;
  });
  setEnv(t, 'CARGO_LEDGER_DIR', options.ledgerDir);
  t.mock.method(globalThis, 'fetch', options.fetchImpl);
  const local = createCargoServer(options).listeners('request')[0];
  const headers = { 'idempotency-key': 'cargo-retry1' };
  const first = request(local, { body: ticket, headers });
  await entered.promise;
  const concurrent = request(serverlessRun, { body: ticket, headers });
  await setImmediate();
  provider.reject(new Error('Lost response'));
  assert.equal((await concurrent).status, 409);
  const result = JSON.parse((await first).text);
  const retry = await request(serverlessRun, { body: ticket, headers });
  assert.equal(retry.status, 200);
  assert.equal(JSON.parse(retry.text).runId, result.runId);
  assert.equal(asks.length, 1);
  assert.equal((await request(local, { body: { ...ticket, tons: ticket.tons + 1 }, headers })).status, 409);
  assert.equal(asks.length, 1);
  const newRun = await request(local, { body: ticket, headers: { 'idempotency-key': 'cargo-new1' } });
  assert.notEqual(JSON.parse(newRun.text).runId, result.runId);
  assert.equal(asks.length, 2);
});

test('Cargo requires a matching run token on local and serverless purchase POSTs when configured', async (t) => {
  const { asks, options } = harness(t);
  const local = createCargoServer(options).listeners('request')[0];
  setEnv(t, 'CARGO_LEDGER_DIR', options.ledgerDir);
  const token = 'cargo-rt1';
  setEnv(t, 'RUN_TOKEN', token);
  t.mock.method(globalThis, 'fetch', options.fetchImpl);
  for (const handler of [local, serverlessRun]) {
    for (const provided of [undefined, 'wrong']) {
      const rejected = await request(handler, { raw: '{', headers: { 'x-run-token': provided } });
      assert.equal(rejected.status, 401);
      assert.equal(rejected.text.includes(token), false);
    }
  }
  assert.equal(asks.length, 0);
  const accepted = await request(local, { body: ticket, headers: { 'x-run-token': token } });
  assert.equal(accepted.status, 200);
  assert.equal(asks.length, 5);
  const validRefusal = await request(serverlessRun, {
    body: fixture('zero-tons'), headers: { 'x-run-token': token },
  });
  assert.equal(validRefusal.status, 422);
  process.env.RUN_TOKEN = '';
  assert.equal((await request(local, { body: ticket, headers: { 'x-run-token': '' } })).status, 401);
  delete process.env.RUN_TOKEN;
  assert.equal((await request(local, { body: fixture('zero-tons') })).status, 422);
});

test('HTTP POST and GET return the same decision and receipts with no API key in JSON or the ledger', async (t) => {
  const { options, journal } = harness(t, (ask) => {
    if (ask.index === 1) return paid(ask, { matched: false, matches: `Echoed ${key}` });
    if (ask.index === 4) return Response.json({ error: `Error ${key}` }, { status: 503 });
  });
  const route = createCargoServer(options).listeners('request')[0];
  const post = await request(route, { raw: JSON.stringify(ticket) });
  assert.equal(post.status, 200);
  assert.equal(post.headers['Cache-Control'], 'no-store');
  const result = JSON.parse(post.text);
  assert.equal(result.decision, 'HOLD');
  assert.equal(new Date(result.completedAt).toISOString(), result.completedAt);
  assert.equal(result.checks[0].evidence[0].matches, 'Echoed [REDACTED]');
  const get = await request(route, { url: `/api/runs/${result.runId}`, method: 'GET' });
  assert.equal(get.status, 200);
  const saved = JSON.parse(get.text);
  assert.equal(saved.runId, result.runId);
  assert.equal(saved.decision, result.decision);
  assert.deepEqual(saved.checks[0].evidence[0].receiptHashes, result.checks[0].evidence[0].receiptHashes);
  assert.equal(saved.checks[0].evidence[0].matches, null);
  for (const output of [post.text, get.text, journal(result.runId)]) {
    assert.equal(output.includes(key), false);
  }
  const asset = await request(route, { url: '/', method: 'GET' });
  assert.equal(asset.status, 200);
  assert.match(asset.text, /Telegraph testnet/);
  assert.match(asset.text, /Not run yet/);
  assert.match(asset.text, /Preset ticket/);
  assert.equal(asset.text.includes(key), false);
});

test('config exposes only the configured cap and the mockup uses example placeholders', async (t) => {
  setEnv(t, 'TELEGRAPH_API_KEY', key);
  setEnv(t, 'BUDGET_PER_RUN_USD', ' 0.12645 ');
  const route = createCargoServer().listeners('request')[0];
  for (const listener of [route, serverlessConfig]) {
    const config = await request(listener, { url: '/api/config', method: 'GET' });
    assert.equal(config.status, 200);
    assert.deepEqual(JSON.parse(config.text), { perRunCapTestUsdc: 0.12645 });
    assert.equal((await request(listener, { url: '/api/config' })).status, 405);
  }
  process.env.BUDGET_PER_RUN_USD = 'invalid';
  assert.equal((await request(route, { url: '/api/config', method: 'GET' })).status, 500);
  const mockup = await request(route, { url: '/mockup.html', method: 'GET' });
  assert.match(mockup.text, /STATIC MOCKUP · example values · nothing was bought/);
  assert.match(mockup.text, /0x…example/);
  assert.doesNotMatch(mockup.text, /0x[\da-f]/i);
});

test('shared HTTP handling accepts a parsed serverless body and safely refuses invalid input', async (t) => {
  const { reads, asks, options } = harness(t);
  const listener = (req, res) => handleRun(req, res, options);
  const zero = await request(listener, { body: fixture('zero-tons') });
  assert.equal(zero.status, 422);
  assert.equal(JSON.parse(zero.text).decision, 'REFUSED');
  const leaked = await request(listener, { body: { ...ticket, counterparty: key } });
  assert.equal(leaked.status, 422);
  assert.equal(leaked.text.includes(key), false);
  const encodedTicket = await request(listener, { body: JSON.stringify(ticket) });
  assert.equal(encodedTicket.status, 422);
  const invalid = await request(listener, { raw: '{' });
  assert.equal(invalid.status, 400);
  assert.equal(JSON.parse(invalid.text).error, 'invalid_json');
  const oversized = await request(listener, { raw: ' '.repeat(17000) });
  assert.equal(oversized.status, 413);
  assert.equal(reads.length + asks.length, 0);
});

test('the Vercel handler delegates a valid ticket and stores its decision and economics', async (t) => {
  const { options } = harness(t);
  setEnv(t, 'CARGO_LEDGER_DIR', options.ledgerDir);
  t.mock.method(globalThis, 'fetch', options.fetchImpl);
  const response = await request(serverlessRun, { body: ticket });
  assert.equal(response.status, 200);
  const result = JSON.parse(response.text);
  assert.equal(result.decision, 'CLEAR');
  const saved = readRun(result.runId, options.ledgerDir);
  assert.equal(saved.decision, result.decision);
  assert.deepEqual(saved.economics, result.economics);
});

test('an unsupported corridor value remains a paid but unusable answer', async (t) => {
  const { run } = harness(t, (ask) => ask.index === 4
    ? paid(ask, { outcome: 'maybe' }) : undefined);
  const result = await run();
  assert.equal(result.decision, 'HOLD');
  assert.equal(result.checks[1].verdict, 'UNKNOWN');
  assert.equal(result.checks[1].evidence[0].fieldStatus, 'invalid_value');
  assert.equal(result.checks[1].evidence[0].purchased, true);
  assert.deepEqual(result.checks[1].evidence[0].receiptHashes, ['0xreceipt-4']);
  assert.equal(result.economics.totalCostTestUsdc, 0.05);
});

test('desk discloses its cap and shows live receipts or a failed-purchase status', async (t) => {
  const { run } = harness(t, ({ index }) => index === 1 ? new Response('', { status: 402 }) : undefined);
  let result = await run();
  const { get, event } = await startPage(new URL('../web/app.js', import.meta.url), {
    '/api/config': { perRunCapTestUsdc: 0.125 },
    '/api/run': () => result,
  }, (get, location, make) => {
    get('evidence').tBodies = [make('tbody')];
  });
  assert.match(get('spend-notice').textContent, /Bid budget per run is 0\.125 test USDC/);

  await event('ticket-form', 'submit');
  assert.match(get('run-status').textContent, /^Live testnet run · 4 receipts · .* UTC$/);
  assert.match(get('run-reference').textContent, /Run [a-f0-9-]+/);
  assert.match(get('evidence').tBodies[0].textContent, /0\.010000 test USDC/);

  result = { ...result, checks: [] };
  await event('ticket-form', 'submit');
  assert.equal(get('run-status').textContent, 'No purchase completed');
});

test('Cargo shows the amount reserved after the first purchase response is lost', async (t) => {
  const { run } = harness(t, () => { throw new Error('Lost response'); });
  const result = await run();
  assert.deepEqual(result.pendingCharges, { count: 1, reservedUsd: 0.01, reason: 'charge_unknown' });
  assert.equal(result.economics.totalCostTestUsdc, 0);
  const requests = [];
  const { get, event } = await startPage(new URL('../web/app.js', import.meta.url), {
    '/api/config': { perRunCapTestUsdc: 0.30 }, '/api/run': ({ headers }) => {
      requests.push(headers['Idempotency-Key']);
      return result;
    },
  }, (get, location, make) => { get('evidence').tBodies = [make('tbody')]; });
  await event('ticket-form', 'submit');
  assert.match(get('run-status').textContent, /^Charge outcome unknown · 0\.01 test USDC reserved · purchases stopped$/);
  assert.match(get('evidence-note').textContent, /4 attempts without purchase/);
  await event('ticket-form', 'submit');
  assert.ok(requests.every((id) => /^[a-f0-9-]{36}$/.test(id)));
  assert.notEqual(requests[0], requests[1]);
});

test('Cargo shows the bid budget and the full overcharge when a paid response exceeds it', async (t) => {
  const { run } = harness(t, (ask) => paid(ask, { matched: false }, { cost_usd: 0.04 }));
  setEnv(t, 'BUDGET_PER_RUN_USD', '0.03');
  const result = await run();
  const { get, event } = await startPage(new URL('../web/app.js', import.meta.url), {
    '/api/config': { perRunCapTestUsdc: 0.03 }, '/api/run': result,
  }, (get, location, make) => { get('evidence').tBodies = [make('tbody')]; });
  assert.match(get('spend-notice').textContent, /Bid budget per run is 0\.03 test USDC/);
  await event('ticket-form', 'submit');
  assert.equal(get('run-status').textContent, 'Reported charge of 0.04 test USDC exceeded a limit · purchases stopped');
});
