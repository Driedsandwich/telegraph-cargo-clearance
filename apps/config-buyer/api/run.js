import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { handleRun } from '../src/http.js';

/** @param {import('node:http').IncomingMessage} req @param {import('node:http').ServerResponse} res */
export default function handler(req, res) {
  return handleRun(req, res, { root: process.env.CONFIG_BUYER_DATA_DIR || join(tmpdir(), 'config-buyer') });
}
