import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { handleRun } from '../src/http.js';

/** @param {import('node:http').IncomingMessage} req @param {import('node:http').ServerResponse} res */
export default function handler(req, res) {
  const ledgerDir = process.env.CARGO_LEDGER_DIR || join(tmpdir(), 'cargo-clearance');
  return handleRun(req, res, { ledgerDir });
}
