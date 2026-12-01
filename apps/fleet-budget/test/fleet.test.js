import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Ledger } from '../../../packages/core/src/ledger.js';
import { Telegraph } from '../../../packages/core/src/telegraph.js';
import { startPage } from '../../test-support/web.js';
import { fixtureFetch } from '../src/fixture.js';
import { InputError } from '../src/input.js';
import { readRun, runFleet } from '../src/run.js';

const balanced = () => JSON.parse(readFileSync(new URL('../examples/balanced.json', import.meta.url)));
const fixtureKey = 'local_fake_fleet_3fe53fb1';

function only(input, enabled) {
  for (const [id, machine] of Object.entries(input.machines)) {
    if (!enabled.includes(id)) machine.estimatedLossUsd = 0;
  }
  return input;
}

function setup(t, input, overrides = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'fleet-budget-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const calls = [];
  const mockFetch = fixtureFetch(input.scenario);
  const fetchImpl = (url, init) => {
    calls.push({ url, method: init.method, body: init.body && JSON.parse(init.body), headers: init.headers });
    return mockFetch(url, init);
  };
  const options = { directory, daySpendStore: new Map(), mode: 'fixture', fetchImpl, ...overrides };
  const run = (overrides = {}) => runFleet(input, { ...options, ...overrides });
  const contents = (id) => readFileSync(join(directory, 'runs', `${id}.jsonl`), 'utf8');
  const events = (id) => contents(id).trim().split('\n').map(JSON.parse);
  return { calls, directory, fetchImpl, run, contents, events };
}

test('Fleet refuses private text in free-form locations before starting workers or fetching', async (t) => {
  const input = balanced();
  const { directory, calls, run } = setup(t, input, {
    forkImpl() { assert.fail('Invalid input must never be sent to a worker'); },
  });
  for (const [id, field] of [
    ['rover', 'origin'], ['rover', 'destination'], ['station', 'node_or_zone'], ['drone', 'site'],
  ]) {
    const machine = input.machines[id];
    const publicValue = machine[field];
    for (const sensitive of ['fleet@example.test', '+44 20 7946 0958', 'A1b2C3d4E5f6G7h8I9j0']) {
      machine[field] = publicValue + ' ' + sensitive;
      await assert.rejects(run(), (error) => {
        assert.ok(error instanceof InputError);
        assert.match(error.message, /must omit email addresses, phone numbers, and credentials/);
        assert.equal(error.message.includes(sensitive), false);
        return true;
      });
    }
    machine[field] = publicValue;
  }
  assert.deepEqual(calls, []);
  assert.equal(existsSync(join(directory, 'runs')), false);
});

test('value at or below the full check price is refused without any fetch', async (t) => {
  const input = balanced();
  input.machines.rover.estimatedLossUsd = 0.02;
  input.machines.station.estimatedLossUsd = 0.029999;
  input.machines.drone.estimatedLossUsd = 0;
  const { calls, run, events } = setup(t, input);
  const result = await run();
  assert.equal(calls.length, 0);
  assert.deepEqual(result.machines.map(({ router }) => router.code), ['value', 'value', 'value']);
  for (const machine of result.machines) {
    assert.equal(machine.action, machine.request.safeAction);
    assert.equal(machine.verdict, 'UNKNOWN');
  }
  assert.equal(result.costPerUsefulOutcomeUsd, null);
  assert.deepEqual(result.receipts, []);
  assert.equal(events(result.runId).filter(({ kind, reason }) =>
    kind === 'request_refused' && reason.startsWith('value:')).length, 3);
});

test('the station quota can block its full check while other lanes still buy', async (t) => {
  const input = balanced();
  input.machines.station.quotaUsd = 0.02;
  const { run, events, calls } = setup(t, input);
  const result = await run();
  assert.equal(result.machines[1].router.code, 'quota');
  assert.equal(result.machines[1].action, 'Wait to charge');
  assert.deepEqual(result.machines.map(({ costUsd }) => costUsd), [0.02, 0, 0.02]);
  assert.ok(calls.every(({ url, body }) => !url.includes('GRID_POWER_PRICE_GENERAL')
    && body?.intent !== 'GRID_POWER_PRICE_GENERAL'));
  assert.match(events(result.runId).find(({ step }) => step === 'station.request').reason, /^quota:/);
});

test('default Fleet daily stores keep fixture purchases out of the testnet budget', async (t) => {
  const previous = process.env;
  process.env = { ...previous, BUDGET_PER_DAY_USD: '0.02', TELEGRAPH_API_KEY: fixtureKey };
  t.after(() => { process.env = previous; });
  t.mock.method(globalThis, 'fetch', async () => assert.fail('No real fetch may run'));
  const { run, calls } = setup(t, only(balanced(), ['rover']), { daySpendStore: undefined });
  const fixture = await run({ fetchImpl: undefined });
  assert.equal(fixture.budget.spentUsd, 0.02);
  const liveMock = await run({ mode: 'testnet' });
  assert.equal(liveMock.budget.spentUsd, 0.02);
  assert.equal(calls.filter(({ method }) => method === 'POST').length, 2);
  for (const mode of ['fixture', 'testnet']) {
    const capped = await run({ mode });
    assert.equal(capped.machines[0].router.code, 'per_day');
    assert.equal(capped.budget.spentUsd, 0);
  }
  assert.equal(calls.filter(({ method }) => method === 'POST').length, 2);
});

test('three real forks share a single budget and never receive TELEGRAPH_API_KEY', async (t) => {
  const previous = process.env.TELEGRAPH_API_KEY;
  process.env.TELEGRAPH_API_KEY = fixtureKey;
  t.after(() => {
    if (previous === undefined) delete process.env.TELEGRAPH_API_KEY;
    else process.env.TELEGRAPH_API_KEY = previous;
  });

  const input = balanced();
  input.budgetUsd = 0.02;
  const workers = [];
  const { run, calls, contents } = setup(t, input, {
    mode: 'testnet',
    forkImpl(module, args, options) {
      assert.equal(process.env.TELEGRAPH_API_KEY, fixtureKey);
      assert.ok(!Object.hasOwn(options.env, 'TELEGRAPH_API_KEY'));
      assert.deepEqual(options.env, {});
      const child = fork(module, args, options);
      workers.push(child);
      return child;
    },
  });
  const result = await run();
  const pids = result.machines.map(({ pid }) => pid);
  assert.equal(new Set(pids).size, 3);
  assert.ok(pids.every((pid) => Number.isInteger(pid) && pid !== process.pid));
  assert.deepEqual(pids, workers.map(({ pid }) => pid));
  assert.deepEqual(result.machines.map(({ router }) => router.code), ['approved', 'per_run', 'per_run']);
  assert.deepEqual(result.machines.slice(1).map(({ action }) => action), ['Wait to charge', 'Keep drone grounded']);
  const paid = calls.filter(({ method }) => method === 'POST');
  assert.equal(paid.length, 2);
  assert.ok(paid.every(({ headers }) => headers.Authorization === `Bearer ${fixtureKey}`));
  assert.ok(calls.every(({ url }) => !url.includes('GRID_POWER_PRICE_GENERAL') && !url.includes('WEATHER_CHECK_TEMPERATURE')));
  assert.deepEqual(result.budget, { requestedUsd: 0.02, limitUsd: 0.02, spentUsd: 0.02, remainingUsd: 0 });
  assert.equal(result.receipts.length, 2);
  assert.ok(!contents(result.runId).includes(fixtureKey));
  assert.ok(!JSON.stringify(result).includes(fixtureKey));
});

test('station uses its safe default when three numeric grid prices DISAGREE', async (t) => {
  const input = balanced();
  input.scenario = 'guardrails';
  const { calls, run, events } = setup(t, input);
  const result = await run();
  const station = result.machines[1];
  assert.equal(station.router.status, 'bought');
  assert.equal(station.verdict, 'DISAGREE');
  assert.equal(station.action, station.request.safeAction);
  assert.equal(station.value, 58);
  assert.equal(station.useful, false);
  assert.match(station.explanation, /Grid price readings disagree/);
  const gridParams = { node_or_zone: input.machines.station.node_or_zone, interval_start: input.machines.station.interval_start };
  assert.deepEqual(calls.filter(({ body }) => body?.intent === station.request.intent)
    .map(({ body }) => body.params), [gridParams, gridParams, gridParams]);
  assert.equal(result.usefulOutcomes, 2);
  assert.equal(result.costPerUsefulOutcomeUsd, 0.035);
  assert.equal(result.budget.spentUsd, 0.07);
  assert.equal(result.receipts.length, 7);
  assert.equal(events(result.runId).filter(({ ok, reason }) => ok && reason.includes('maximum bid')).length, 7);
});

test('402 fails closed, costs zero and never appears in the receipts', async (t) => {
  const input = only(balanced(), ['rover']);
  const { run, events, fetchImpl } = setup(t, input);
  const result = await run({
    fetchImpl(url, init) {
      return init.method === 'POST'
        ? new Response(null, { status: 402 })
        : fetchImpl(url, init);
    },
  });
  const rover = result.machines[0];
  assert.equal(rover.router.status, 'failed');
  assert.equal(rover.verdict, 'UNKNOWN');
  assert.equal(rover.action, rover.request.safeAction);
  assert.match(rover.explanation, /Route duration input from miner route-a.*payment_required/);
  assert.deepEqual(result.receipts, []);
  assert.equal(result.budget.spentUsd, 0);
  assert.equal(events(result.runId).filter(({ kind, costUsd }) => kind === 'payment_required' && costUsd === 0).length, 2);
});

test('a lost purchase response halts Fleet purchases for all later machines', async (t) => {
  const { run, events, fetchImpl } = setup(t, balanced());
  let posts = 0;
  const result = await run({
    fetchImpl(url, init) {
      if (init.method === 'GET') return fetchImpl(url, init);
      posts++;
      throw new Error('connection lost');
    },
  });
  assert.equal(posts, 1);
  assert.equal(result.budget.spentUsd, 0);
  assert.equal(result.budget.remainingUsd, 0.09);
  assert.equal(result.machines[0].action, result.machines[0].request.safeAction);
  assert.deepEqual(result.machines.slice(1).map(({ router }) => router.code), ['charge_unknown', 'charge_unknown']);
  assert.equal(events(result.runId).find(({ step }) => step === 'rover.minerAsk').reservedUsd, 0.01);
});

test('Fleet shows an unknown charge in the headline and the remaining budget', async (t) => {
  const input = balanced();
  const { run, fetchImpl } = setup(t, input);
  const previousKey = process.env.TELEGRAPH_API_KEY;
  process.env.TELEGRAPH_API_KEY = fixtureKey;
  t.after(() => {
    if (previousKey === undefined) delete process.env.TELEGRAPH_API_KEY;
    else process.env.TELEGRAPH_API_KEY = previousKey;
  });
  const result = await run({ mode: 'testnet', fetchImpl(url, init) {
    if (init.method === 'POST') throw new Error('Lost response');
    return fetchImpl(url, init);
  } });
  assert.deepEqual(result.pendingCharges, { count: 1, reservedUsd: 0.01, reason: 'charge_unknown' });
  const page = await startPage(new URL('../web/app.js', import.meta.url), {
    '/api/config': { mode: 'testnet', perRunCapTestUsdc: 0.30 },
    '/examples/balanced.json': input, '/api/run': result,
  }, (get) => { get('scenario').value = 'balanced'; });
  await page.event('run-form', 'submit');
  assert.match(page.get('run-result').textContent, /^Charge outcome unknown · 0\.01 test USDC reserved · purchases stopped$/);
  assert.equal(page.get('budget-detail').textContent, '0.09 test USDC remaining · 0.01 test USDC reserved');
});

test('Fleet reports a partial purchase as stopped with its receipt still visible', async (t) => {
  const input = only(balanced(), ['rover']);
  const { run, fetchImpl } = setup(t, input);
  const result = await run({ fetchImpl(url, init) {
    if (url.endsWith('/ask/route-b')) throw new Error('Lost response');
    return fetchImpl(url, init);
  } });
  const [rover] = result.machines;
  assert.equal(rover.verdict, 'UNKNOWN');
  assert.equal(rover.action, rover.request.safeAction);
  assert.equal(rover.router.status, 'failed');
  assert.equal(rover.router.code, 'charge_unknown');
  assert.equal(rover.router.boughtCount, 1);
  assert.match(rover.router.reason, /charge_unknown/);
  assert.deepEqual(result.receipts.map(({ receiptHashes }) => receiptHashes), [['receipt-route-a']]);
  const page = await startPage(new URL('../web/app.js', import.meta.url), {
    '/api/config': { mode: 'fixture', perRunCapTestUsdc: 0.30 },
    '/examples/balanced.json': input, '/api/run': result,
  }, (get) => { get('scenario').value = 'balanced'; });
  await page.event('run-form', 'submit');
  assert.match(page.get('lanes').textContent, /Charge outcome unknown · 1 simulated before stopping/);
  assert.match(page.get('receipt-rows').textContent, /receipt-route-a/);
});

test('Fleet prioritizes a partial daily budget refusal over initial approval', async (t) => {
  const previous = process.env;
  process.env = { ...previous, BUDGET_PER_DAY_USD: '0.01' };
  t.after(() => { process.env = previous; });
  const { run, calls } = setup(t, only(balanced(), ['rover']));
  const result = await run();
  assert.equal(calls.filter(({ method }) => method === 'POST').length, 1);
  const { router } = result.machines[0];
  assert.equal(router.status, 'refused');
  assert.equal(router.code, 'per_day');
  assert.equal(router.boughtCount, 1);
  assert.match(router.reason, /daily cap/);
});

test('Fleet keeps the safe action when a paid route answer is pending verification', async (t) => {
  const { run, fetchImpl } = setup(t, only(balanced(), ['rover']));
  const result = await run({
    async fetchImpl(url, init) {
      const response = await fetchImpl(url, init);
      if (!url.endsWith('/route-a')) return response;
      return Response.json({ ...await response.json(), signal_hash: null, fulfillment: null });
    },
  });
  assert.equal(result.budget.spentUsd, 0.02);
  assert.equal(result.machines[0].action, result.machines[0].request.safeAction);
  assert.equal(result.machines[0].router.code, 'pending_verification');
  assert.equal(result.receipts[0].fieldStatus, 'pending_verification');
  assert.equal(result.receipts[0].value, null);
});

test('Fleet cannot use a paid answer with one of its two receipts missing', async (t) => {
  const { run, events, fetchImpl } = setup(t, only(balanced(), ['rover']));
  const result = await run({ async fetchImpl(url, init) {
    const response = await fetchImpl(url, init);
    if (!url.endsWith('/route-a')) return response;
    return Response.json({ ...await response.json(), fulfillment: { payments: [
      { amount_uusdc: 5000, receipt_hash: 'receipt-route-a' }, { amount_uusdc: 5000 },
    ] } });
  } });
  const [rover] = result.machines;
  assert.equal(rover.verdict, 'UNKNOWN');
  assert.equal(rover.value, null);
  assert.equal(rover.action, rover.request.safeAction);
  assert.equal(result.budget.spentUsd, 0.02);
  assert.deepEqual(result.receipts[0].receiptHashes, ['receipt-route-a']);
  const row = events(result.runId).find(({ step }) => step === 'rover.minerAsk');
  assert.equal(row.costUsd, 0.01);
  assert.equal(row.kind, 'pending_verification');
  assert.equal(row.paymentCount, 2);
  assert.equal(row.missingReceiptCount, 1);
});

test('Fleet reports and records a one-unit overbid and stops later purchases', async (t) => {
  const { run, fetchImpl, calls, events } = setup(t, balanced());
  const result = await run({
    async fetchImpl(url, init) {
      const response = await fetchImpl(url, init);
      if (init.method !== 'POST') return response;
      return Response.json({ ...await response.json(), cost_usd: 0.010001 });
    },
  });
  assert.equal(calls.filter(({ method }) => method === 'POST').length, 1);
  assert.equal(result.budget.spentUsd, 0.010001);
  assert.equal(result.machines[0].router.code, 'charge_exceeded');
  assert.equal(result.machines[0].action, result.machines[0].request.safeAction);
  assert.equal(result.receipts[0].value, null);
  assert.equal(result.machines[1].router.code, 'provider_limit');
  assert.equal(events(result.runId).find(({ step }) => step === 'rover.minerAsk').costUsd, 0.010001);
});

test('weather schema maps the public site to a current parameter and uses typed Fahrenheit answers', async (t) => {
  const input = only(balanced(), ['drone']);
  const { run, fetchImpl } = setup(t, input);
  const paid = [];
  const result = await run({
    async fetchImpl(url, init) {
      if (url.endsWith('/WEATHER_CHECK_TEMPERATURE')) {
        return Response.json({ intent: {
          params_schema: { properties: { city: { type: 'string' } }, required: ['city'] },
          result_schema: { properties: { temperature: { type: 'number', unit: 'F' } } },
        } });
      }
      if (init.method === 'POST') {
        const body = JSON.parse(init.body);
        paid.push(body.params);
        const purchase = await (await fetchImpl(url, init)).json();
        return Response.json({ ...purchase, result: { temperature: 68 }, field_status: { temperature: 'ok' } });
      }
      return fetchImpl(url, init);
    },
  });
  assert.deepEqual(paid, Array.from({ length: 2 }, () => ({ city: input.machines.drone.site })));
  assert.equal(result.machines[2].action, 'Fly the inspection');
  assert.equal(result.machines[2].unit, '°F');
  assert.equal(result.machines[2].value, 68);
});

test('Fleet keeps the drone grounded with UNKNOWN when the weather schema lacks a temperature unit', async (t) => {
  const { run, events } = setup(t, only(balanced(), ['drone']));
  const calls = [];
  const result = await run({ async fetchImpl(url, { method }) {
    calls.push({ url, method });
    return Response.json({
      input_schema: { properties: { location: { type: 'string' } } },
      output_schema: { properties: { temperature: { type: 'number' } } },
    });
  } });
  assert.deepEqual(calls, [
    { url: 'https://devnode.telegraphprotocol.com/engine/v1/intents/WEATHER_CHECK_TEMPERATURE', method: 'GET' },
  ]);
  const drone = result.machines.find(({ id }) => id === 'drone');
  assert.equal(drone.router.status, 'failed');
  assert.equal(drone.router.code, 'weather_schema');
  assert.equal(drone.verdict, 'UNKNOWN');
  assert.equal(drone.action, 'Keep drone grounded');
  assert.equal(result.budget.spentUsd, 0);
  assert.deepEqual(result.receipts, []);
  assert.equal(events(result.runId).find(({ step }) => step === 'drone.request').kind, 'request_failed');
});

test('a string temperature leaves the drone grounded despite two paid responses', async (t) => {
  const input = only(balanced(), ['drone']);
  const { run, fetchImpl } = setup(t, input);
  const result = await run({
    async fetchImpl(url, init) {
      const response = await fetchImpl(url, init);
      if (init.method !== 'POST') return response;
      const purchase = await response.json();
      return Response.json({ ...purchase, result: { temperature_c: '19' } });
    },
  });
  assert.equal(result.machines[2].verdict, 'UNKNOWN');
  assert.equal(result.machines[2].action, 'Keep drone grounded');
  assert.match(result.machines[2].explanation, /Temperature input from miner weather-a/);
  assert.equal(result.budget.spentUsd, 0.02);
  assert.deepEqual(result.receipts.map(({ value }) => value), [null, null]);
});

test('Fleet saves decisions and verifiable receipts without the free-form locations', async (t) => {
  const input = only(balanced(), ['rover']);
  const { run, directory, calls, contents } = setup(t, input);
  const result = await run();
  const saved = readRun(result.runId, directory);
  assert.deepEqual(saved.budget, result.budget);
  assert.deepEqual(saved.receipts, result.receipts);
  assert.deepEqual(saved.machines.map(({ action }) => action), result.machines.map(({ action }) => action));
  assert.deepEqual(saved.machines.map(({ request }) => request.params), [{}, {}, {}]);
  assert.equal(calls.find(({ method }) => method === 'POST').body.params.origin, input.machines.rover.origin);
  for (const location of [input.machines.rover.origin, input.machines.rover.destination,
    input.machines.station.node_or_zone, input.machines.drone.site]) {
    assert.equal(contents(result.runId).includes(location), false);
  }
  assert.equal(readRun('../other-run', directory), null);
  const verified = await new Ledger(directory).verifyRun(result.runId, new Telegraph({
    fetchImpl: async (url, { headers }) => {
      assert.equal(headers.Authorization, undefined);
      assert.match(url, /\/engine\/v1\/signal\/fixture-route-[ab]$/);
      const hash = url.split('/').at(-1);
      return Response.json({ hash, receipt_hash: hash.replace('fixture-', 'receipt-') });
    },
  }));
  assert.deepEqual(verified.map(({ status }) => status), ['verified', 'verified']);
});
