import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import config from '../api/config.js';
import { startPage } from '../../test-support/web.js';
import { fixtureFetch } from '../src/fixture.js';
import vercel from '../api/run.js';
import { handleRequest } from '../server.js';

const example = JSON.parse(readFileSync(new URL('../examples/tight-budget.json', import.meta.url)));

async function request(handler, method, url, { parsed, raw, headers = {} } = {}) {
  const req = Object.assign(Readable.from(raw === undefined ? [] : [Buffer.from(raw)]), { method, url, body: parsed, headers });
  const response = { headers: {} };
  await handler(req, {
    setHeader(name, value) { response.headers[name] = value; },
    writeHead(code, headers) { Object.assign(response.headers, headers); response.code = code; },
    end(body) { response.body = body.toString(); },
  });
  return response;
}

test('Fleet applies the optional run token to local and serverless POSTs', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'fleet-run-token-'));
  const previous = process.env;
  const token = 'fleet-rt1';
  process.env = { ...previous, RUN_TOKEN: token, FLEET_LEDGER_DIR: directory, FLEET_MODE: 'fixture' };
  t.after(() => {
    process.env = previous;
    rmSync(directory, { recursive: true, force: true });
  });
  t.mock.method(globalThis, 'fetch', async () => assert.fail('No real fetch may run'));
  for (const handler of [handleRequest, vercel]) {
    for (const provided of [undefined, 'incorrect']) {
      const rejected = await request(handler, 'POST', '/api/run', { raw: '{', headers: { 'x-run-token': provided } });
      assert.equal(rejected.code, 401);
      assert.equal(rejected.body.includes(token), false);
    }
    const accepted = await request(handler, 'POST', '/api/run', { parsed: example, headers: { 'x-run-token': token } });
    assert.equal(accepted.code, 200);
    assert.equal(JSON.parse(accepted.body).mode, 'fixture');
  }
  assert.equal((await request(handleRequest, 'GET', '/api/config')).code, 200);
});

test('Fleet returns a keyed run without another purchase when the same request is redelivered', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'fleet-idempotency-'));
  const previous = process.env;
  process.env = { ...previous, FLEET_LEDGER_DIR: directory, FLEET_MODE: 'testnet', TELEGRAPH_API_KEY: 'fleet-idempotency1' };
  t.after(() => {
    process.env = previous;
    rmSync(directory, { recursive: true, force: true });
  });
  const mock = fixtureFetch(example.scenario);
  let posts = 0;
  t.mock.method(globalThis, 'fetch', (url, init) => {
    if (init.method === 'GET') return mock(url, init);
    posts++;
    throw new Error('Lost response');
  });
  const options = { parsed: example, headers: { 'idempotency-key': 'fleet-retry1' } };
  const first = await request(handleRequest, 'POST', '/api/run', options);
  const retry = await request(vercel, 'POST', '/api/run', options);
  assert.equal(first.code, 200);
  assert.equal(retry.code, 200);
  assert.equal(JSON.parse(retry.body).runId, JSON.parse(first.body).runId);
  assert.equal(posts, 1);
});

test('HTTP server serves the console and round-trips a completed run, and Vercel uses the same contract', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'fleet-http-'));
  const previous = process.env;
  process.env = { ...previous, FLEET_LEDGER_DIR: directory, FLEET_MODE: 'fixture' };
  t.after(() => { process.env = previous; });
  t.mock.method(globalThis, 'fetch', async () => assert.fail('No real fetch may run'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));

  const home = await request(handleRequest, 'GET', '/');
  assert.equal(home.code, 200);
  assert.match(home.body, /Fleet decisions/);
  assert.match(home.body, /Purchase receipts/);
  assert.match(home.body, /Not run yet/);
  assert.doesNotMatch(home.body, /Bought|Sample run|fixture-route|0\.05/);
  const mockup = await request(handleRequest, 'GET', '/mockup.html');
  assert.match(mockup.body, /STATIC MOCKUP · example values · nothing was bought/);
  assert.match(mockup.body, /Would buy \(sample\)/);
  assert.doesNotMatch(mockup.body, /fixture-route|>Bought</);
  const sample = await request(handleRequest, 'GET', '/examples/tight-budget.json');
  assert.deepEqual(JSON.parse(sample.body), example);

  const posted = await request(handleRequest, 'POST', '/api/run', { raw: JSON.stringify(example) });
  assert.equal(posted.code, 200, posted.body);
  const run = JSON.parse(posted.body);
  assert.equal(run.budget.remainingUsd, 0);
  assert.equal(run.mode, 'fixture');
  assert.equal(new Date(run.completedAt).toISOString(), run.completedAt);
  const fetched = await request(handleRequest, 'GET', `/api/runs/${run.runId}`);
  assert.equal(fetched.code, 200);
  const saved = JSON.parse(fetched.body);
  assert.equal(saved.runId, run.runId);
  assert.deepEqual(saved.budget, run.budget);
  assert.deepEqual(saved.receipts, run.receipts);
  assert.deepEqual(saved.machines.map(({ request }) => request.params), [{}, {}, {}]);
  assert.equal((await request(handleRequest, 'GET', '/api/runs/not-a-run')).code, 404);

  const deployed = await request(vercel, 'POST', '/api/run', { parsed: example });
  assert.equal(deployed.code, 200, deployed.body);
  assert.deepEqual(JSON.parse(deployed.body).budget, run.budget);
  const invalid = await request(vercel, 'POST', '/api/run', { parsed: { ...example, password: 'ignored' } });
  assert.equal(invalid.code, 400);
  assert.ok(!invalid.body.includes('ignored'));
  assert.equal((await request(vercel, 'GET', '/api/run')).code, 405);
});

test('HTTP config and run honor the credential-based default, explicit overrides and the cap', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'fleet-config-'));
  const previous = process.env;
  process.env = { ...previous, FLEET_LEDGER_DIR: directory, BUDGET_PER_RUN_USD: '0.02' };
  delete process.env.FLEET_MODE;
  delete process.env.TELEGRAPH_API_KEY;
  t.after(() => {
    process.env = previous;
    rmSync(directory, { recursive: true, force: true });
  });
  const fakeKey = 'fake-fleet-mode-key';
  let authorizedCalls = 0;
  const offline = fixtureFetch(example.scenario);
  t.mock.method(globalThis, 'fetch', (url, init) => {
    if (init.method === 'POST') {
      assert.equal(init.headers.Authorization, `Bearer ${fakeKey}`);
      authorizedCalls++;
    }
    return offline(url, init);
  });

  const assertMode = async (mode) => {
    for (const handler of [handleRequest, config]) {
      const response = await request(handler, 'GET', '/api/config');
      assert.equal(response.code, 200);
      assert.deepEqual(JSON.parse(response.body), { mode, perRunCapTestUsdc: 0.02 });
    }
    const response = await request(handleRequest, 'POST', '/api/run', { parsed: example });
    assert.equal(response.code, 200, response.body);
    const run = JSON.parse(response.body);
    assert.equal(run.mode, mode);
    assert.equal(run.budget.limitUsd, 0.02);
    return run;
  };

  await assertMode('fixture');
  assert.equal(authorizedCalls, 0);
  process.env.TELEGRAPH_API_KEY = fakeKey;
  const testnet = await assertMode('testnet');
  assert.equal(authorizedCalls, 2);
  assert.match(testnet.machines[0].router.reason, /\$0\.45 exceeds the 0\.02 test USDC maximum bid/);
  process.env.FLEET_MODE = 'fixture';
  await assertMode('fixture');
  assert.equal(authorizedCalls, 2);
  delete process.env.TELEGRAPH_API_KEY;
  process.env.FLEET_MODE = 'testnet';
  assert.equal((await assertMode('testnet')).receipts.length, 0);
  assert.equal((await request(handleRequest, 'POST', '/api/config')).code, 405);
  process.env.FLEET_MODE = 'invalid-mode';
  assert.equal((await request(handleRequest, 'GET', '/api/config')).code, 500);
});

test('the server rejects malformed or oversized streamed JSON', async () => {
  assert.equal((await request(handleRequest, 'POST', '/api/run', { raw: '{' })).code, 400);
  assert.equal((await request(handleRequest, 'POST', '/api/run', { raw: 'x'.repeat(17 * 1024) })).code, 400);
});

test('Fleet rejects invalid original caps in config and before any run purchase', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'fleet-invalid-cap-'));
  const previous = process.env;
  process.env = { ...previous, FLEET_LEDGER_DIR: directory, FLEET_MODE: 'testnet',
    TELEGRAPH_API_KEY: 'fake-key1' };
  t.after(() => {
    process.env = previous;
    rmSync(directory, { recursive: true, force: true });
  });
  const fetch = t.mock.method(globalThis, 'fetch', async () => assert.fail('Invalid cap must block fetch'));
  for (const invalid of ['Infinity', '0x10', '1e-2', '0.3000001']) {
    process.env.BUDGET_PER_RUN_USD = invalid;
    for (const handler of [handleRequest, config]) {
      assert.equal((await request(handler, 'GET', '/api/config')).code, 500);
    }
    for (const handler of [handleRequest, vercel]) {
      assert.equal((await request(handler, 'POST', '/api/run', { parsed: example })).code, 500);
    }
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test('console discloses mode and effective cap and identifies fixture, live and failed results', async () => {
  const receiptHashes = ['receipt-hash-one', 'receipt-hash-two'];
  let result = {
    runId: 'run-id', mode: 'fixture', scenario: 'guardrails', completedAt: '2026-12-01T03:04:05.000Z',
    machines: [{ id: 'rover', label: 'Delivery rover', verdict: 'AGREE', action: 'Take route now',
      explanation: 'Route is within limit.', request: { intent: 'ROUTE_ETA_GENERAL', params: {} },
      router: { status: 'bought', reason: 'Bid allowed.' }, value: 1140, unit: 's', costUsd: 0.01, quotaUsd: 0.02 }],
    budget: { spentUsd: 0.01, limitUsd: 0.07, remainingUsd: 0.06 },
    usefulOutcomes: 1, costPerUsefulOutcomeUsd: 0.01,
    receipts: [{ step: 'rover.minerAsk', receiptHashes, signalHash: 'signal-hash',
      intent: 'ROUTE_ETA_GENERAL', minerId: 'route-a', value: 1140, unit: 's', fieldStatus: 'ok', costUsd: 0.01 }],
  };
  const { get, event } = await startPage(new URL('../web/app.js', import.meta.url), {
    '/api/config': { mode: 'fixture', perRunCapTestUsdc: 0.30 },
    '/examples/guardrails.json': { budgetUsd: 0.07 },
    '/api/run': () => result,
  }, (get) => {
    get('scenario').value = 'guardrails';
    get('input-panel').hidden = true;
  });

  assert.equal(get('run-mode').textContent, 'Offline fixture');
  assert.match(get('spend-notice').textContent, /Offline fixture: nothing is bought/);
  get('run-input').value = '{"budgetUsd":0.021}';
  await event('run-input', 'input');
  assert.match(get('spend-notice').textContent, /Offline fixture: nothing is bought/);
  await event('edit-input', 'click');
  assert.equal(get('edit-input').attributes['aria-expanded'], 'true');

  await event('run-form', 'submit');
  assert.equal(get('run-result').textContent, 'OFFLINE FIXTURE · nothing was bought');
  assert.match(get('lanes').textContent, /Would buy \(fixture\)/);
  assert.match(get('lanes').textContent, /receipt-hash-one/);

  result = { ...result, mode: 'testnet' };
  await event('run-form', 'submit');
  assert.equal(get('run-result').textContent, 'Live testnet run · 2 receipts · 2026-12-01 03:04:05 UTC');
  assert.match(get('lanes').textContent, /Bought/);

  const overcharge = { ...result.receipts[0], fieldStatus: 'charge_exceeded', costUsd: 0.04 };
  result = { ...result, receipts: [overcharge] };
  await event('run-form', 'submit');
  assert.equal(get('run-result').textContent, 'Reported charge of 0.04 test USDC exceeded a limit · purchases stopped');

  result = { ...result, receipts: [], machines: [] };
  await event('run-form', 'submit');
  assert.equal(get('run-result').textContent, 'No purchase completed');
  assert.equal(get('receipt-table').hidden, true);
});

test('live testnet mode shows the effective per-run cap next to the run button', async () => {
  const { get, event } = await startPage(new URL('../web/app.js', import.meta.url), {
    '/api/config': { mode: 'testnet', perRunCapTestUsdc: 0.30 },
    '/examples/guardrails.json': { budgetUsd: 0.07 },
    '/api/run': () => ({}),
  }, (get) => {
    get('scenario').value = 'guardrails';
    get('input-panel').hidden = true;
  });
  assert.equal(get('run-mode').textContent, 'Live testnet');
  assert.match(get('spend-notice').textContent, /Spends test USDC on Telegraph testnet \(no real money\)\. Bid budget per run is 0\.07 test USDC/);
  get('run-input').value = '{"budgetUsd":0.021}';
  await event('run-input', 'input');
  assert.match(get('spend-notice').textContent, /Bid budget per run is 0\.021 test USDC/);
});
