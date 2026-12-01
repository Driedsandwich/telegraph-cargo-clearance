import { configuredBudgetCaps } from '../../../packages/core/src/budget.js';
import { sendError, sendJson } from '../src/http.js';

export function handleConfig(req, res, budgetCaps) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return sendError(res, 405, 'Use GET for this route.');
  }
  try {
    const { perRunUsd: perRunCapTestUsdc } = configuredBudgetCaps(budgetCaps);
    return sendJson(res, 200, { perRunCapTestUsdc });
  } catch {
    return sendError(res, 500, 'The budget caps are invalid.');
  }
}

export default function config(req, res) {
  return handleConfig(req, res);
}
