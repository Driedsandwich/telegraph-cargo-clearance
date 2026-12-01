import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Ledger } from '../../../packages/core/src/ledger.js';
import { Telegraph } from '../../../packages/core/src/telegraph.js';
import { fixtureFetch } from '../src/fixture.js';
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

test('the saved run and receipt signals can be read back from the core ledger', async (t) => {
  const input = only(balanced(), ['rover']);
  const { run, directory } = setup(t, input);
  const result = await run();
  assert.deepEqual(readRun(result.runId, directory), result);
  assert.equal(readRun('../other-run', directory), null);
  const verified = await new Ledger(directory).verifyRun(result.runId, new Telegraph({
    fetchImpl: async (url, { headers }) => {
      assert.equal(headers.Authorization, undefined);
      assert.match(url, /\/engine\/v1\/signal\/fixture-route-[ab]$/);
      return Response.json({ fixture: true });
    },
  }));
  assert.deepEqual(verified.map(({ status }) => status), ['verified', 'verified']);
});
