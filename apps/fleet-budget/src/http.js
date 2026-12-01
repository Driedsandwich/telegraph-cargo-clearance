import { InputError } from './input.js';
import { runFleet } from './run.js';

const maxBody = 16 * 1024;

/** @param {import('node:http').ServerResponse} res @param {number} status @param {unknown} result */
export function json(res, status, result) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(result));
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

  let input;
  try {
    input = await bodyOf(req);
  } catch {
    return json(res, 400, { error: 'Request body must be valid JSON.' });
  }
  if (input === null) return json(res, 400, { error: 'Send a JSON object no larger than 16 KiB.' });
  try {
    return json(res, 200, await run(input));
  } catch (error) {
    if (error instanceof InputError) return json(res, 400, { error: error.message });
    return json(res, 500, { error: 'The run could not be completed. Check router settings and ledger storage.' });
  }
}
