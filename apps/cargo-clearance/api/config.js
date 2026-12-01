import { sendJson } from '../src/http.js';

export default function config(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return sendJson(res, 405, { error: 'method_not_allowed', message: 'Use GET for this route.' });
  }
  const perRunCapTestUsdc = Number(process.env.BUDGET_PER_RUN_USD?.trim() || 0.30);
  if (!Number.isFinite(perRunCapTestUsdc) || perRunCapTestUsdc < 0) {
    return sendJson(res, 500, { error: 'invalid_config', message: 'The per-run cap is invalid.' });
  }
  return sendJson(res, 200, { perRunCapTestUsdc });
}
