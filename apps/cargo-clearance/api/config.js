import { configuredBudgetCaps } from '../../../packages/core/src/budget.js';
import { sendJson } from '../src/http.js';

export default function config(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return sendJson(res, 405, { error: 'method_not_allowed', message: 'Use GET for this route.' });
  }
  try {
    const { perRunUsd: perRunCapTestUsdc } = configuredBudgetCaps();
    return sendJson(res, 200, { perRunCapTestUsdc });
  } catch {
    return sendJson(res, 500, { error: 'invalid_config', message: 'The budget caps are invalid.' });
  }
}
