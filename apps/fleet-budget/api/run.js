import { postRun } from '../src/http.js';

/** @param {import('node:http').IncomingMessage & { body?: unknown }} req @param {import('node:http').ServerResponse} res */
export default function handler(req, res) {
  return postRun(req, res);
}
