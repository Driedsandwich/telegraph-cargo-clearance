import { matchesRunToken, runOnce, RunRequestError } from '../../../packages/core/src/run_guard.js';
import { run } from './run.js';
import { dataDir, getRun } from './storage.js';
import { InputError } from './tasks.js';

const MAX_BYTES = 16 * 1024;

class HttpError extends Error {
  /** @param {number} status @param {string} message */
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** @param {import('node:http').ServerResponse} res @param {number} status @param {unknown} data */
export function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(JSON.stringify(data));
}

/** @param {import('node:http').IncomingMessage & { body?: unknown }} req */
async function readInput(req) {
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new HttpError(415, 'Use Content-Type: application/json.');
  }
  let encoded = req.body;
  if (encoded === undefined) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += buffer.length;
      if (size > MAX_BYTES) {
        req.resume();
        throw new HttpError(413, 'Request body exceeds 16 KiB.');
      }
      chunks.push(buffer);
    }
    encoded = Buffer.concat(chunks);
  }
  if (Buffer.isBuffer(encoded)) encoded = encoded.toString('utf8');
  const serialized = typeof encoded === 'string' ? encoded : JSON.stringify(encoded);
  if (Buffer.byteLength(serialized) > MAX_BYTES) throw new HttpError(413, 'Request body exceeds 16 KiB.');
  try {
    return JSON.parse(serialized);
  } catch {
    throw new InputError('The request body must be valid JSON.');
  }
}

/** @param {import('node:http').ServerResponse} res @param {number} status @param {string} message */
export function sendError(res, status, message) {
  sendJson(res, status, { error: { status, message } });
}

/** @param {import('node:http').IncomingMessage} req
 *  @param {import('node:http').ServerResponse} res
 *  @param {Parameters<typeof run>[1]} [options]
 */
export async function handleRun(req, res, options) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    sendError(res, 405, 'Use POST to start a run.');
    return;
  }
  if (!matchesRunToken(req.headers?.['x-run-token'])) {
    sendError(res, 401, 'A valid X-Run-Token is required.');
    return;
  }
  try {
    const input = await readInput(req);
    const root = options?.root ?? dataDir();
    const result = await runOnce({ key: req.headers?.['idempotency-key'], input, directory: root, app: 'config-buyer',
      run: (runId) => run(input, { ...options, root, runId }), read: (runId) => getRun(root, runId) });
    sendJson(res, 200, result);
  } catch (error) {
    if (error instanceof InputError) sendError(res, 400, error.message);
    else if (error instanceof HttpError || error instanceof RunRequestError) sendError(res, error.status, error.message);
    else sendError(res, 500, 'Run could not be completed. Check local storage and budget configuration.');
  }
}
