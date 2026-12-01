import { withBudgetLock } from './budget.js';
import { isEvidenceHash } from './ledger.js';
import { unitsToUsd, usdToUnits } from './money.js';
import { redactPrivateText } from './private_text.js';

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
 *   telegraph: Pick<Telegraph, 'minerAsk'>, budget: Budget,
 *   ledger: Pick<Ledger, 'add'>, beginPurchase?: Ledger['beginPurchase'],
 *   intent: string, params?: Params, minerIds: MinerId[],
 *   fields: Field[], minAnswers?: number, estimateUsd?: number
 * }} CrossCheckOptions
 */

function isUsable({ value, status }, kind) {
  if (status !== 'ok') return false;
  if (kind === 'number') return Number.isFinite(value);
  if (kind === 'bool') return typeof value === 'boolean';
  return typeof value === 'string';
}

function readEvidence(purchase) {
  const signalHash = isEvidenceHash(purchase?.signalHash) ? purchase.signalHash : null;
  const reportedPayments = Array.isArray(purchase?.payments) ? purchase.payments : [];
  const paymentCount = reportedPayments.length;
  const payments = reportedPayments.filter((payment) => isEvidenceHash(payment?.receipt_hash));
  const receiptHashes = payments.map(({ receipt_hash }) => receipt_hash);
  const miner = purchase?.minerId;
  const returnedMinerId = typeof miner === 'string' || Number.isFinite(miner) ? miner : null;
  const returnedIntent = typeof purchase?.intent === 'string' ? purchase.intent : null;
  return { payments, signalHash, receiptHashes, paymentCount, missingReceiptCount: paymentCount - payments.length,
    returnedMinerId, returnedIntent };
}

function compare({ kind, absTol = 0, relTol = 0 }, values, minAnswers) {
  const usable = values.filter((answer) => isUsable(answer, kind)).map(({ value }) => value);
  if (usable.length < minAnswers) return { verdict: 'UNKNOWN', value: null, spread: null, values };
  let value = null;
  let spread = null;
  let agrees = false;

  if (kind === 'number') {
    usable.sort((left, right) => left - right);
    const mid = Math.floor(usable.length / 2);
    value = usable.length % 2 ? usable[mid] : usable[mid - 1] / 2 + usable[mid] / 2;
    spread = usable.at(-1) - usable[0];
    agrees = spread <= Math.max(absTol, relTol * Math.abs(value));
  } else {
    const counts = new Map();
    for (const answer of usable) counts.set(answer, (counts.get(answer) ?? 0) + 1);
    for (const [answer, count] of counts) {
      if (count > usable.length / 2) value = answer;
    }
    agrees = counts.size === 1;
  }

  return { verdict: agrees ? 'AGREE' : 'DISAGREE', value, spread, values };
}

/**
 * @param {CrossCheckOptions} options
 * @returns {Promise<{ fields: Record<string, FieldResult>, totalCostUsd: number, purchases: Purchase[] }>}
 */
export async function crossCheck({
  telegraph, budget, ledger, beginPurchase, intent, params, minerIds, fields, minAnswers = 2, estimateUsd = 0.01,
}) {
  if (!Number.isInteger(minAnswers) || minAnswers < 1) {
    throw new RangeError('minAnswers must be a positive integer');
  }

  const purchases = [];
  const attempts = [];
  const countedMiners = new Set();
  const seenSignals = new Set();
  const seenReceipts = new Set();
  let totalCost = 0n;
  for (const minerId of minerIds) {
    await withBudgetLock(budget, async () => {
      const decision = budget.reserve(estimateUsd);
      const { reservation } = decision;
      const event = { step: 'minerAsk', intent, minerId, budgetDay: reservation?.day };
      if (!decision.allowed) {
        ledger.add({ ...event, ok: false, kind: 'budget_refused', reason: decision.reason });
        attempts.push({ minerId, kind: 'budget_refused' });
        return;
      }

      event.attemptId = beginPurchase?.({ ...event, reservedUsd: reservation.bidUsd });
      // The shared lock holds the bid while the POST is in flight.
      let purchase;
      try {
        purchase = await telegraph.minerAsk(minerId, { intent, params, maxSpendUsd: reservation.bidUsd });
      } catch {
        purchase = { ok: false, kind: 'error', chargeStatus: 'unknown' };
      }
      const cost = usdToUnits(purchase?.costUsd);
      if (purchase?.ok && cost === null) {
        const reported = purchase.costUsd;
        purchase = { ...purchase, ok: false, kind: 'invalid_cost', chargeStatus: 'unknown',
          reportedCostUsd: Number.isFinite(reported) && reported >= 0 ? reported : undefined };
      }
      const { payments, ...evidence } = readEvidence(purchase);
      const { signalHash, receiptHashes, paymentCount, missingReceiptCount, returnedMinerId, returnedIntent } = evidence;
      if (!purchase?.ok) {
        const unknown = purchase?.chargeStatus !== 'unpaid';
        const kind = unknown ? 'charge_unknown' : purchase.kind;
        if (unknown) budget.settle(reservation);
        ledger.add({ ...event, ...(unknown && (signalHash || paymentCount) ? evidence : {}),
          ok: false, kind, reason: unknown ? purchase?.kind ?? 'invalid_response' : undefined,
          reservedUsd: unknown ? reservation.bidUsd : undefined,
          reportedCostUsd: purchase?.reportedCostUsd, reportedCostText: purchase?.reportedCostText });
        attempts.push({ minerId, kind });
        return;
      }

      const reason = budget.settle(reservation, purchase.costUsd);
      const tiedToRequest = returnedMinerId !== null && String(returnedMinerId) === String(minerId) && returnedIntent === intent;
      const duplicate = countedMiners.has(String(minerId)) || seenSignals.has(signalHash)
        || receiptHashes.some((hash) => seenReceipts.has(hash));
      const evidenceIssue = !tiedToRequest ? 'provider_mismatch' : duplicate ? 'duplicate_evidence' : undefined;
      const kind = reason ? 'charge_exceeded' : evidenceIssue
        ?? (!signalHash || !paymentCount || missingReceiptCount ? 'pending_verification' : undefined);
      if (tiedToRequest) {
        if (signalHash) seenSignals.add(signalHash);
        for (const hash of receiptHashes) seenReceipts.add(hash);
        if (!kind) countedMiners.add(String(minerId));
      }
      const fieldStatus = Object.fromEntries(fields.map(({ name }) => {
        const status = purchase.fieldStatus?.[name];
        return [name, kind ?? (typeof status === 'string' ? redactPrivateText(status) : 'missing')];
      }));
      totalCost += cost;
      purchases.push({ ...purchase, minerId, signalHash, payments, ...(kind ? { kind, fieldStatus } : {}) });
      attempts.push({ minerId, purchase: kind ? undefined : { ...purchase, fieldStatus }, kind });
      ledger.add({
        ...event, ...evidence, ok: true, kind, reason: reason ?? undefined, costUsd: purchase.costUsd, evidenceIssue,
        latencyMs: purchase.latencyMs, fieldStatus,
      });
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
  return { fields: Object.fromEntries(results), totalCostUsd: unitsToUsd(totalCost), purchases };
}
