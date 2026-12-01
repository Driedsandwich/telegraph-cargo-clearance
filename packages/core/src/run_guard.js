import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const digest = (value) => createHash('sha256').update(value).digest();

/** @param {string | string[] | undefined} provided */
export function matchesRunToken(provided) {
  const expected = process.env.RUN_TOKEN;
  if (expected === undefined) return true;
  if (!expected || typeof provided !== 'string') return false;
  return timingSafeEqual(digest(provided), digest(expected));
}

export class RunRequestError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** Claim an HTTP operation on the same storage as its run ledger. */
export async function runOnce({ key, input, directory, app, run, read }) {
  if (key === undefined) return run();
  if (typeof key !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(key)) {
    throw new RunRequestError(400, 'invalid_idempotency_key', 'Send a valid Idempotency-Key.');
  }
  const folder = join(directory, 'runs', '.requests', app);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const file = join(folder, digest(key).toString('hex'));
  const fingerprint = digest(`json:${JSON.stringify(input)}`).toString('hex');
  const runId = randomUUID();
  try {
    writeFileSync(file, JSON.stringify({ fingerprint, runId }), { flag: 'wx', mode: 0o600, flush: true });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    let existing;
    try {
      existing = JSON.parse(readFileSync(file, 'utf8'));
    } catch (readError) {
      if (!(readError instanceof SyntaxError)) throw readError;
      throw new RunRequestError(409, 'run_pending', 'The existing run request is pending.');
    }
    if (existing.fingerprint !== fingerprint) {
      throw new RunRequestError(409, 'idempotency_conflict', 'This Idempotency-Key was used with different input.');
    }
    const saved = await read(existing.runId);
    if (saved) return saved;
    throw new RunRequestError(409, 'run_pending', `Run ${existing.runId} has no completed result. Check its ledger.`);
  }
  return run(runId);
}
