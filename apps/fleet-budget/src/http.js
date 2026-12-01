import { configuredBudgetCaps } from '../../../packages/core/src/budget.js';
import { matchesRunToken, runOnce, RunRequestError } from '../../../packages/core/src/run_guard.js';
import { InputError } from './input.js';
import { ledgerDirectory, readRun, runFleet } from './run.js';

const maxBody = 16 * 1024;

/** @param {import('node:http').ServerResponse} res @param {number} status @param {unknown} result */
export function json(res, status, result) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(result));
}

function serverMode() {
  return process.env.FLEET_MODE || (process.env.TELEGRAPH_API_KEY ? 'testnet' : 'fixture');
}

export function getConfig(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return json(res, 405, { error: 'Use GET for this route.' });
  }
  const mode = serverMode();
  if (!['fixture', 'testnet'].includes(mode)) return json(res, 500, { error: 'The fleet mode is invalid.' });
  try {
    const { perRunUsd: perRunCapTestUsdc } = configuredBudgetCaps();
    return json(res, 200, { mode, perRunCapTestUsdc });
  } catch {
    return json(res, 500, { error: 'The fleet budget caps are invalid.' });
  }
}

async function bodyOf(req) {
  let body = req.body;
  if (body === undefined) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      const buffer = Buffer.from(chunk);
      size += buffer.length;
      if (size > maxBody) {
        req.resume();
        return null;
      }
      chunks.push(buffer);
    }
    body = Buffer.concat(chunks);
  }
  if (typeof body === 'string' || Buffer.isBuffer(body)) {
    if (Buffer.byteLength(body) > maxBody) return null;
    return JSON.parse(body.toString());
  }
  if (Buffer.byteLength(JSON.stringify(body)) > maxBody) return null;
  return body;
}

/** Shared HTTP endpoint for Node and Vercel. */
export async function postRun(req, res, run = runFleet) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return json(res, 405, { error: 'Use POST with a JSON run input.' });
  }
  if (!matchesRunToken(req.headers?.['x-run-token'])) {
    return json(res, 401, { error: 'A valid X-Run-Token is required.' });
  }

  let input;
  try {
    input = await bodyOf(req);
  } catch {
    return json(res, 400, { error: 'Request body must be valid JSON.' });
  }
  if (input === null) return json(res, 400, { error: 'Send a JSON object no larger than 16 KiB.' });
  try {
    const directory = ledgerDirectory();
    const result = await runOnce({ key: req.headers?.['idempotency-key'], input, directory, app: 'fleet-budget',
      run: (runId) => run(input, { mode: serverMode(), directory, runId }), read: (runId) => readRun(runId, directory) });
    return json(res, 200, result);
  } catch (error) {
    if (error instanceof InputError) return json(res, 400, { error: error.message });
    if (error instanceof RunRequestError) return json(res, error.status, { error: error.message });
    return json(res, 500, { error: 'The run could not be completed. Check router settings and ledger storage.' });
  }
}
