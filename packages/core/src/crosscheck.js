import { withBudgetLock } from './budget.js';

/** @typedef {import('./telegraph.js').Telegraph} Telegraph */
/** @typedef {import('./telegraph.js').MinerId} MinerId */
/** @typedef {import('./telegraph.js').Params} Params */
/** @typedef {import('./telegraph.js').Purchase} Purchase */
/** @typedef {import('./budget.js').Budget} Budget */
/** @typedef {import('./ledger.js').Ledger} Ledger */
/**
 * @typedef {{ name: string, kind: 'number' | 'bool' | 'enum', absTol?: number, relTol?: number }} Field
 * @typedef {{ minerId: MinerId, value: unknown, status: string }} FieldAnswer
 * @typedef {{
 *   verdict: 'AGREE' | 'DISAGREE' | 'UNKNOWN',
 *   value: number | boolean | string | null, spread: number | null, values: FieldAnswer[]
 * }} FieldResult
 * @typedef {{
 *   telegraph: Pick<Telegraph, 'minerAsk'>, budget: Pick<Budget, 'canSpend' | 'record'>,
 *   ledger: Pick<Ledger, 'add'>, intent: string, params?: Params, minerIds: MinerId[],
 *   fields: Field[], minAnswers?: number, estimateUsd?: number
 * }} CrossCheckOptions
 */

function isUsable({ value, status }, kind) {
  if (status !== 'ok') return false;
  if (kind === 'number') return Number.isFinite(value);
  if (kind === 'bool') return typeof value === 'boolean';
  return typeof value === 'string';
}

function compare({ kind, absTol = 0, relTol = 0 }, values, minAnswers) {
  const usable = values.filter((answer) => isUsable(answer, kind)).map(({ value }) => value);
  let value = null;
  let spread = null;
  let agrees = false;

  if (usable.length && kind === 'number') {
    usable.sort((left, right) => left - right);
    const mid = Math.floor(usable.length / 2);
    value = usable.length % 2 ? usable[mid] : usable[mid - 1] / 2 + usable[mid] / 2;
    spread = usable.at(-1) - usable[0];
    agrees = spread <= Math.max(absTol, relTol * Math.abs(value));
  } else if (usable.length) {
    const counts = new Map();
    for (const answer of usable) counts.set(answer, (counts.get(answer) ?? 0) + 1);
    for (const [answer, count] of counts) {
      if (count > usable.length / 2) value = answer;
    }
    agrees = counts.size === 1;
  }

  let verdict = 'UNKNOWN';
  if (usable.length >= minAnswers) verdict = agrees ? 'AGREE' : 'DISAGREE';
  return { verdict, value, spread, values };
}

/**
 * @param {CrossCheckOptions} options
 * @returns {Promise<{ fields: Record<string, FieldResult>, totalCostUsd: number, purchases: Purchase[] }>}
 */
export async function crossCheck({
  telegraph, budget, ledger, intent, params, minerIds, fields, minAnswers = 2, estimateUsd = 0.01,
}) {
  if (!Number.isInteger(minAnswers) || minAnswers < 1) {
    throw new RangeError('minAnswers must be a positive integer');
  }

  const purchases = [];
  const attempts = [];
  let totalCostUsd = 0;
  for (const minerId of minerIds) {
    const event = { step: 'minerAsk', intent, params, minerId };
    const purchase = await withBudgetLock(budget, async () => {
      const decision = budget.canSpend(estimateUsd);
      if (!decision.allowed) {
        return { ok: false, kind: 'budget_refused', reason: decision.reason };
      }
      const response = await telegraph.minerAsk(minerId, { intent, params, maxSpendUsd: estimateUsd });
      if (response.ok) budget.record(response.costUsd);
      return response;
    });
    if (!purchase.ok) {
      const reason = 'reason' in purchase ? purchase.reason : undefined;
      ledger.add({ ...event, ok: false, kind: purchase.kind, reason });
      attempts.push({ minerId, kind: purchase.kind });
      continue;
    }

    totalCostUsd += purchase.costUsd;
    purchases.push(purchase);
    attempts.push({ minerId, purchase });
    ledger.add({
      ...event,
      ok: true,
      costUsd: purchase.costUsd,
      signalHash: purchase.signalHash,
      receiptHashes: purchase.payments.map(({ receipt_hash }) => receipt_hash).filter(Boolean),
      latencyMs: purchase.latencyMs,
      fieldStatus: purchase.fieldStatus,
      resultExcerpt: JSON.stringify(purchase.result),
    });
  }

  const results = fields.map((field) => {
    const values = attempts.map(({ minerId, purchase, kind }) => ({
      minerId,
      value: Object.hasOwn(purchase?.result ?? {}, field.name) ? purchase.result[field.name] : null,
      status: Object.hasOwn(purchase?.fieldStatus ?? {}, field.name)
        ? purchase.fieldStatus[field.name]
        : kind ?? 'missing',
    }));
    return [field.name, compare(field, values, minAnswers)];
  });
  return { fields: Object.fromEntries(results), totalCostUsd: Number(totalCostUsd.toPrecision(15)), purchases };
}
