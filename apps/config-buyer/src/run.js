import { randomUUID } from 'node:crypto';
import { Budget } from '../../../packages/core/src/budget.js';
import { crossCheck } from '../../../packages/core/src/crosscheck.js';
import { Ledger } from '../../../packages/core/src/ledger.js';
import { pickMiners } from '../../../packages/core/src/pick_miners.js';
import { redactPrivateText } from '../../../packages/core/src/private_text.js';
import { Telegraph } from '../../../packages/core/src/telegraph.js';
import { mapAnswer } from './mapping.js';
import { InputError, resolveTask } from './tasks.js';
import { dashboard, dataDir, dayStore, savedResult, taskMetadata } from './storage.js';
import { verifyCandidate } from './verifier.js';

export const INTENT = 'RESEARCH_QUERY_GENERAL';
const BID_USD = 0.01;

/** @param {unknown} value @param {number} limit */
function textPreview(value, limit) {
  return typeof value === 'string' ? redactPrivateText(value).slice(0, limit) : null;
}

/** @param {unknown} value */
function sourcesPreview(value) {
  if (value == null) return null;
  const json = JSON.stringify(value);
  const redacted = redactPrivateText(json);
  if (redacted.length > 8_000) return redacted.slice(0, 8_000) + '…';
  return redacted === json ? value : redacted;
}

/** @param {unknown} value @param {string} secret */
function containsSecret(value, secret) {
  if (typeof value === 'string') return value.includes(secret);
  return value !== null && typeof value === 'object' &&
    Object.values(value).some((part) => containsSecret(part, secret));
}

/**
 * Buy two public research answers, cross-check their canonical candidates, and
 * verify eligible candidates locally. CLI, HTTP, and Vercel share this entry.
 * @param {unknown} input
 * @param {{ root?: string, fetchImpl?: typeof fetch, verifierOptions?: Parameters<typeof verifyCandidate>[2],
 *   budgetCaps?: ConstructorParameters<typeof Budget>[0], runId?: string }} [options]
 */
export async function run(input, { root = dataDir(), fetchImpl, verifierOptions, budgetCaps, runId = randomUUID() } = {}) {
  const task = resolveTask(input);
  const key = process.env.TELEGRAPH_API_KEY;
  if (key && containsSecret(task, key)) {
    throw new InputError('Task data contains a server credential. Submit a public task.');
  }
  const hideKey = (text) => {
    if (!key || !text.includes(key)) return text;
    const redacted = text.replaceAll(key, '[REDACTED]');
    return redacted.includes(key) ? '' : redacted;
  };
  const daily = dayStore(root);
  const budget = new Budget(budgetCaps, daily);
  const telegraph = new Telegraph({ fetchImpl });
  const ledger = new Ledger(root);
  const params = { question: task.question };

  const result = { runId, network: 'testnet', nodeVersion: process.version, task, decision: 'HOLD',
    verdict: 'UNKNOWN', verifiedCandidate: null, totalCostUsd: 0, purchases: [], checks: [], issues: [] };
  ledger.start(runId, { task: taskMetadata(task) });

  try {
    if (!key) {
      result.issues.push({ input: 'TELEGRAPH_API_KEY', code: 'missing_key', minerId: null,
        message: 'Configure the testnet API key before buying answers.' });
    } else {
      await buyAndVerify({ task, result, telegraph, ledger, daily, budget, params, runId, verifierOptions, hideKey });
    }
  } finally {
    if (budget.pendingCharges) result.pendingCharges = budget.pendingCharges;
    result.completedAt = new Date().toISOString();
    ledger.close(savedResult(result));
  }
  return { ...result, ...dashboard(root) };
}

async function buyAndVerify({ task, result, telegraph, ledger, daily, budget, params, runId, verifierOptions, hideKey }) {
  let minerIds;
  try {
    const picked = await pickMiners(telegraph, INTENT, 2, runId);
    minerIds = [...new Map(picked.filter((id) => (typeof id === 'string' && id.length > 0) ||
        Number.isSafeInteger(id)).map((id) => [String(id), id])).values()];
  } catch {
    result.issues.push({ input: 'miner selection', code: 'miner_lookup_failed', minerId: null,
      message: 'Could not list testnet miners for the research intent.' });
    return;
  }
  if (minerIds.length !== 2) {
    result.issues.push({ input: 'miner selection', code: 'too_few_miners', minerId: null,
      message: 'Two distinct miners are required.' });
    return;
  }

  const statuses = new Map();
  const comparison = await crossCheck({
    telegraph: {
      async minerAsk(minerId, question) {
        const purchase = await telegraph.minerAsk(minerId, question);
        if (!purchase.ok) return purchase;
        const { answer, sources, brief } = purchase.result ?? {};
        const names = ['answer', 'sources', 'brief'];
        const fieldStatus = Object.fromEntries(names.map((name) => [
          name, textPreview(purchase.fieldStatus?.[name], 100) ?? 'missing',
        ]));
        const candidate = fieldStatus.answer === 'ok' && answer?.length <= 8_000
          ? mapAnswer(answer, task.candidates) : null;
        statuses.set(minerId, fieldStatus);
        return { ...purchase,
          result: { candidate, answer: textPreview(answer, 4_000), sources: sourcesPreview(sources),
            brief: textPreview(brief, 2_000) },
          fieldStatus: { ...fieldStatus, candidate: candidate === null ? 'unusable' : 'ok' } };
      },
    },
    budget,
    beginPurchase(event) {
      try {
        return ledger.beginPurchase(event);
      } catch (error) {
        daily.invalidate(event.budgetDay);
        throw error;
      }
    },
    ledger: {
      add(event) {
        try {
          ledger.add(event);
        } catch (error) {
          daily.invalidate(event.budgetDay);
          throw error;
        }
        if (event.kind) {
          const detail = event.reason ? ` (${event.reason})` : '';
          result.issues.push({ input: 'purchase', code: event.kind, minerId: event.minerId,
            message: event.kind === 'pending_verification' ? 'The answer is pending verification.'
              : `Purchase attempt ended with ${event.kind}${detail}.` });
        }
      },
    },
    intent: INTENT, params, minerIds, fields: [{ name: 'candidate', kind: 'enum' }], estimateUsd: BID_USD,
  });

  result.verdict = comparison.fields.candidate.verdict;
  result.totalCostUsd = comparison.totalCostUsd;
  result.purchases = comparison.purchases.map(({ minerId, result: value, costUsd, signalHash, payments, kind }) => {
    const { candidate, ...research } = value;
    if (candidate === null && !kind) {
      result.issues.push({ input: 'answer', code: 'unusable_answer', minerId,
        message: 'Answer did not identify one allowlisted candidate with an OK answer field.' });
    }
    return { step: 'minerAsk', intent: INTENT, minerId, value: research, candidate: kind ? null : candidate,
      fieldStatus: kind ? { answer: kind, sources: kind, brief: kind } : statuses.get(minerId), costUsd, signalHash,
      receiptHashes: payments.map(({ receipt_hash }) => receipt_hash) };
  });
  if (result.verdict === 'UNKNOWN') return;

  const votes = new Map();
  for (const { candidate } of result.purchases) {
    votes.set(candidate, (votes.get(candidate) ?? 0) + 1);
  }
  const ranked = task.candidates.filter((candidate) => votes.has(candidate))
    .sort((left, right) => votes.get(right) - votes.get(left));
  if (result.verdict === 'DISAGREE') {
    const split = result.purchases.map(({ minerId, candidate }) => `${minerId} → ${candidate}`).join(', ');
    result.issues.push({ input: 'answers', code: 'miner_disagreement', minerId: null,
      message: `Miners selected different candidates: ${split}.` });
  }

  for (const candidate of ranked) {
    let check;
    try {
      check = await verifyCandidate(task, candidate, verifierOptions);
      check.stdout = redactPrivateText(hideKey(check.stdout));
      check.stderr = redactPrivateText(hideKey(check.stderr));
    } catch {
      check = { candidate, passed: false, exitCode: null, timedOut: false,
        stdout: '', stderr: '', reason: 'verifier_error' };
    }
    result.checks.push(check);
    if (check.passed) {
      result.verifiedCandidate = candidate;
      if (result.verdict === 'AGREE') result.decision = 'VERIFIED';
      break;
    }
    result.issues.push({ input: candidate, code: check.reason, minerId: null,
      message: 'The candidate did not meet the verifier requirements. Its temporary copy was discarded.' });
  }
}
