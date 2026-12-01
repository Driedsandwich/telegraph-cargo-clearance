import { sendError, sendJson } from '../src/http.js';

export function handleConfig(req, res, budgetCaps) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return sendError(res, 405, 'Use GET for this route.');
  }
  const perRunCapTestUsdc = budgetCaps?.perRunUsd ?? Number(process.env.BUDGET_PER_RUN_USD?.trim() || 0.30);
  if (!Number.isFinite(perRunCapTestUsdc) || perRunCapTestUsdc < 0) {
    return sendError(res, 500, 'The per-run cap is invalid.');
  }
  return sendJson(res, 200, { perRunCapTestUsdc });
}

export default function config(req, res) {
  return handleConfig(req, res);
}
