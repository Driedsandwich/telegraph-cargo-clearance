import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import vercel from '../api/run.js';
import { handleRequest } from '../server.js';

const example = JSON.parse(readFileSync(new URL('../examples/tight-budget.json', import.meta.url)));

async function request(handler, method, url, { parsed, raw } = {}) {
  const req = Object.assign(Readable.from(raw === undefined ? [] : [Buffer.from(raw)]), { method, url, body: parsed });
  const response = { headers: {} };
  await handler(req, {
    setHeader(name, value) { response.headers[name] = value; },
    writeHead(code, headers) { Object.assign(response.headers, headers); response.code = code; },
    end(body) { response.body = body.toString(); },
  });
  return response;
}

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
  const sample = await request(handleRequest, 'GET', '/examples/tight-budget.json');
  assert.deepEqual(JSON.parse(sample.body), example);

  const posted = await request(handleRequest, 'POST', '/api/run', { raw: JSON.stringify(example) });
  assert.equal(posted.code, 200, posted.body);
  const run = JSON.parse(posted.body);
  assert.equal(run.budget.remainingUsd, 0);
  const fetched = await request(handleRequest, 'GET', `/api/runs/${run.runId}`);
  assert.equal(fetched.code, 200);
  assert.deepEqual(JSON.parse(fetched.body), run);
  assert.equal((await request(handleRequest, 'GET', '/api/runs/not-a-run')).code, 404);

  const deployed = await request(vercel, 'POST', '/api/run', { parsed: example });
  assert.equal(deployed.code, 200, deployed.body);
  assert.deepEqual(JSON.parse(deployed.body).budget, run.budget);
  const invalid = await request(vercel, 'POST', '/api/run', { parsed: { ...example, password: 'ignored' } });
  assert.equal(invalid.code, 400);
  assert.ok(!invalid.body.includes('ignored'));
  assert.equal((await request(vercel, 'GET', '/api/run')).code, 405);
});

test('the server rejects malformed or oversized streamed JSON', async () => {
  assert.equal((await request(handleRequest, 'POST', '/api/run', { raw: '{' })).code, 400);
  assert.equal((await request(handleRequest, 'POST', '/api/run', { raw: 'x'.repeat(17 * 1024) })).code, 400);
});
