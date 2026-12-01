import { matchesRunToken, runOnce, RunRequestError } from '../../../packages/core/src/run_guard.js';
import { ledgerDirectory, readRun, runCargo } from './run.js';

const bodyLimit = 16 * 1024;

/** @typedef {import('node:http').IncomingMessage & { body?: unknown }} Request */
/** @typedef {import('node:http').ServerResponse} Response */
/** @typedef {import('./run.js').RunOptions} RunOptions */

class RequestError extends Error {
  /** @param {number} status @param {string} code @param {string} message */
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** @param {Response} res @param {number} status @param {unknown} value */
export function sendJson(res, status, value) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(JSON.stringify(value));
}

/** @param {Request} req */
async function readJson(req) {
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new RequestError(415, 'unsupported_media_type', 'Send Content-Type: application/json.');
  }
  const tooLarge = () => new RequestError(413, 'body_too_large', 'The ticket exceeds 16 KiB.');
  if (Number(req.headers['content-length']) > bodyLimit) throw tooLarge();
  let body = req.body;
  if (body === undefined) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      const bytes = Buffer.from(chunk);
      size += bytes.length;
      if (size > bodyLimit) {
        req.resume();
        throw tooLarge();
      }
      chunks.push(bytes);
    }
    body = Buffer.concat(chunks);
  }
  if (Buffer.isBuffer(body)) {
    if (Buffer.byteLength(body) > bodyLimit) throw tooLarge();
    try {
      return JSON.parse(body.toString());
    } catch {
      throw new RequestError(400, 'invalid_json', 'The request body must be valid JSON.');
    }
  }
  if (Buffer.byteLength(JSON.stringify(body)) > bodyLimit) throw tooLarge();
  return body;
}

/** @param {Request} req @param {Response} res @param {RunOptions} [options] */
export async function handleRun(req, res, options) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    sendJson(res, 405, { error: 'method_not_allowed', message: 'Use POST for this route.' });
    return;
  }
  if (!matchesRunToken(req.headers?.['x-run-token'])) {
    sendJson(res, 401, { error: 'unauthorized', message: 'A valid X-Run-Token is required.' });
    return;
  }

  try {
    const input = await readJson(req);
    const directory = ledgerDirectory(options?.ledgerDir);
    const result = await runOnce({ key: req.headers?.['idempotency-key'], input, directory, app: 'cargo-clearance',
      run: (runId) => runCargo(input, { ...options, ledgerDir: directory, runId }), read: (runId) => readRun(runId, directory) });
    sendJson(res, result.decision === 'REFUSED' ? 422 : 200, result);
  } catch (error) {
    if (error instanceof RequestError || error instanceof RunRequestError) {
      sendJson(res, error.status, { error: error.code, message: error.message });
    } else {
      sendJson(res, 500, { error: 'run_failed', message: 'The run could not be completed. Check the ledger before retrying.' });
    }
  }
}
