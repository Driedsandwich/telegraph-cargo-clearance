import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Budget } from '../../../packages/core/src/budget.js';
import { crossCheck } from '../../../packages/core/src/crosscheck.js';
import { Ledger } from '../../../packages/core/src/ledger.js';
import { unitsToUsd, usdToUnits } from '../../../packages/core/src/money.js';
import { pickMiners } from '../../../packages/core/src/pick_miners.js';
import { redactPrivateText } from '../../../packages/core/src/private_text.js';
import { Telegraph } from '../../../packages/core/src/telegraph.js';
import { parseTicket } from './ticket.js';

const sanctions = 'SANCTIONS_SCREENING_MATCH_GENERAL';
const corridor = 'EVENT_OUTCOME_RESOLUTION_GENERAL';
const signalBase = 'https://devnode.telegraphprotocol.com/engine/v1/signal/';
const outcomeValues = new Set(['yes', 'no', 'unresolved']);
const runIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

/** @typedef {import('./ticket.js').Ticket} Ticket */
/** @typedef {import('../../../packages/core/src/telegraph.js').MinerId} MinerId */
/** @typedef {import('../../../packages/core/src/ledger.js').LedgerEvent} LedgerEvent */
/** @typedef {{ ledgerDir?: string, fetchImpl?: typeof fetch }} RunOptions */
/**
 * @typedef {{
 *   step: 'counterparty' | 'vessel' | 'corridor', intent: string, target: string,
 *   params: Record<string, string>, count: number, field: { name: string, kind: 'bool' | 'enum' }
 * }} Check
 */

/** @param {Ticket} ticket @returns {Check[]} */
function plan(ticket) {
  /** @type {Check[]} */
  const checks = [{
    step: 'counterparty', intent: sanctions, target: ticket.counterparty,
    params: { name: ticket.counterparty }, count: 3, field: { name: 'matched', kind: 'bool' },
  }];
  if (ticket.vessel) {
    checks.push({
      step: 'vessel', intent: sanctions, target: ticket.vessel,
      params: { name: ticket.vessel }, count: 3, field: { name: 'matched', kind: 'bool' },
    });
  }
  const route = `${ticket.loadPort} to ${ticket.dischargePort}`;
  checks.push({
    step: 'corridor', intent: corridor, target: route, count: 2,
    params: {
      event: `As of ${ticket.laycanDate}, is commercial shipping between ${ticket.loadPort} and ${ticket.dischargePort} suspended or closed?`,
    },
    field: { name: 'outcome', kind: 'enum' },
  });
  return checks;
}

/** @param {Check} check @param {unknown} value */
function evidenceValue({ field }, value) {
  if (field.kind === 'bool') return typeof value === 'boolean' ? value : null;
  return typeof value === 'string' && outcomeValues.has(value) ? value : null;
}

/** @param {unknown} matches */
function matchesText(matches) {
  if (matches == null) return null;
  return redactPrivateText(typeof matches === 'string' ? matches : JSON.stringify(matches));
}

function savedResult(result) {
  const checks = result.checks.map((check) => ({
    ...check, target: null, params: {}, reason: redactPrivateText(check.reason),
    evidence: check.evidence.map((row) => ({ ...row, matches: null, fieldStatus: redactPrivateText(row.fieldStatus) })),
  }));
  const cause = checks.find(({ disposition }) => disposition === 'HOLD')
    ?? checks.find(({ disposition }) => disposition === 'REJECT');
  return { ...result, ticket: null, checks, reason: cause ? `${cause.step}: ${cause.reason}` : redactPrivateText(result.reason) };
}

/**
 * @param {Check} check
 * @param {Telegraph} telegraph
 * @param {Budget} budget
 * @param {Ledger} ledger
 * @param {string} runId
 */
async function runCheck(check, telegraph, budget, ledger, runId) {
  const { step, intent, target, params, count, field } = check;
  const base = { step, intent, target, params };
  const unknown = { ...base, verdict: 'UNKNOWN', value: null, disposition: 'HOLD', evidence: [] };
  /** @type {MinerId[]} */
  let minerIds;
  try {
    const selected = await pickMiners(telegraph, intent, count, runId);
    const knownIds = selected.filter((id) => (
      (typeof id === 'string' && id.trim() !== '' && id.isWellFormed()) || Number.isFinite(id)
    ));
    minerIds = [...new Map(knownIds.map((id) => [String(id), id])).values()];
  } catch {
    return { ...unknown, reason: 'Miner discovery failed.' };
  }
  if (minerIds.length < count) {
    return { ...unknown, reason: `Only ${minerIds.length} of ${count} required miners were available.` };
  }

  /** @type {LedgerEvent[]} */
  const attempts = [];
  const result = await crossCheck({
    budget, intent, params, minerIds, fields: [field], minAnswers: count,
    telegraph: {
      async minerAsk(minerId, question) {
        const purchase = await telegraph.minerAsk(minerId, question);
        if (!purchase.ok) return purchase;
        const status = purchase.fieldStatus[field.name];
        const value = evidenceValue(check, purchase.result?.[field.name]);
        return {
          ...purchase,
          fieldStatus: {
            ...purchase.fieldStatus,
            [field.name]: status === 'ok' && value === null ? 'invalid_value'
              : typeof status === 'string' ? status : 'missing',
          },
        };
      },
    },
    ledger: {
      add(event) {
        attempts.push(event);
        ledger.add({ ...event, step });
      },
    },
  });
  const comparison = result.fields[field.name];
  const purchases = result.purchases.values();
  const evidence = attempts.map((event, index) => {
    const purchase = event.ok ? purchases.next().value : undefined;
    const answer = comparison.values[index];
    const value = evidenceValue(check, answer.value);
    return {
      step, intent, minerId: event.minerId, value, fieldStatus: answer.status,
      matches: field.kind === 'bool' && !event.kind ? matchesText(purchase?.result?.matches) : null,
      purchased: event.ok, failure: event.kind ?? null,
      budgetReason: event.kind === 'charge_unknown' ? 'charge_unknown' : event.reason ?? null,
      costTestUsdc: event.costUsd ?? 0, signalHash: event.signalHash || null,
      signalUrl: event.signalHash ? signalBase + encodeURIComponent(event.signalHash) : null,
      receiptHashes: event.receiptHashes ?? [],
    };
  });
  const { verdict } = comparison;
  const value = evidenceValue(check, comparison.value);
  const details = { ...base, verdict, value, evidence };
  const failures = evidence.filter((row) => row.failure);
  if (failures.length) {
    if (failures.every(({ failure }) => failure === 'pending_verification')) {
      return { ...details, disposition: 'HOLD', reason: 'A required answer is pending verification.' };
    }
    const reasons = failures.map((row) => (
      row.budgetReason ? `${row.failure} (${row.budgetReason})` : row.failure
    ));
    return {
      ...details, disposition: 'HOLD',
      reason: `Required purchase failed or was refused: ${[...new Set(reasons)].join(', ')}.`,
    };
  }
  if (verdict === 'DISAGREE') {
    return { ...details, disposition: 'HOLD', reason: 'Miners disagreed.' };
  }
  if (verdict === 'UNKNOWN') {
    return { ...details, disposition: 'HOLD', reason: `Fewer than ${count} usable answers for ${field.name}.` };
  }
  if (value === 'unresolved') {
    return { ...details, disposition: 'HOLD', reason: 'Miners agreed the corridor outcome is unresolved.' };
  }
  if (value === true || value === 'yes') {
    const reason = value === true ? 'Miners agreed on a sanctions match.' : 'Miners agreed shipping is suspended or closed.';
    return { ...details, disposition: 'REJECT', reason };
  }
  const reason = value === false ? 'Miners agreed on no sanctions match.' : 'Miners agreed shipping is open.';
  return { ...details, disposition: 'CLEAR', reason };
}

/** @param {string} [ledgerDir] */
function directory(ledgerDir) {
  return ledgerDir ?? (process.env.CARGO_LEDGER_DIR || '.');
}

/** @param {unknown} input @param {RunOptions} [options] */
export async function runCargo(input, { ledgerDir, fetchImpl } = {}) {
  const parsed = parseTicket(input);
  if ('error' in parsed) {
    return {
      network: 'testnet', decision: 'REFUSED', runId: null, reason: parsed.error,
      ticket: null, checks: [],
      economics: {
        deskMarginUsdPerTon: null, totalCostTestUsdc: 0, costPerTonTestUsdc: null,
        marginAfterIntelligencePerTon: null, usefulOutcomes: 0, costPerUsefulOutcomeTestUsdc: null,
      },
    };
  }

  const { ticket } = parsed;
  const budget = new Budget();
  const telegraph = new Telegraph({ fetchImpl });
  const ledger = new Ledger(directory(ledgerDir));
  const runId = randomUUID();
  ledger.start(runId, { tons: ticket.tons, buyPriceUsd: ticket.buyPriceUsd, sellPriceUsd: ticket.sellPriceUsd });
  let result;
  try {
    const checks = [];
    for (const check of plan(ticket)) {
      checks.push(await runCheck(check, telegraph, budget, ledger, runId));
    }
    const cause = checks.find(({ disposition }) => disposition === 'HOLD')
      ?? checks.find(({ disposition }) => disposition === 'REJECT');
    const deskMarginUsdPerTon = ticket.sellPriceUsd - ticket.buyPriceUsd;
    const totalCostTestUsdc = unitsToUsd(checks.flatMap(({ evidence }) => evidence)
      .reduce((total, { costTestUsdc }) => total + usdToUnits(costTestUsdc), 0n));
    const perTon = totalCostTestUsdc / ticket.tons;
    const costPerTonTestUsdc = Number.isFinite(perTon) ? perTon : null;
    const net = costPerTonTestUsdc === null ? NaN : deskMarginUsdPerTon - costPerTonTestUsdc;
    const usefulOutcomes = checks.filter(({ disposition }) => disposition !== 'HOLD').length;
    result = {
      network: 'testnet', decision: cause?.disposition ?? 'CLEAR', runId, ticket, checks, completedAt: new Date().toISOString(),
      reason: cause ? `${cause.step} (${cause.target}): ${cause.reason}` : 'All required checks agreed on clearance.',
      economics: {
        deskMarginUsdPerTon, totalCostTestUsdc, costPerTonTestUsdc,
        marginAfterIntelligencePerTon: Number.isFinite(net) ? net : null,
        usefulOutcomes, costPerUsefulOutcomeTestUsdc: usefulOutcomes ? totalCostTestUsdc / usefulOutcomes : null,
      },
    };
    return result;
  } finally {
    ledger.close(result ? savedResult(result) : { interrupted: true });
  }
}

/** @param {string} runId @param {string} [ledgerDir] */
export function readRun(runId, ledgerDir) {
  if (!runIdPattern.test(runId)) return null;
  try {
    const file = readFileSync(join(directory(ledgerDir), 'runs', `${runId}.jsonl`), 'utf8');
    const lastLine = JSON.parse(file.trimEnd().split('\n').at(-1));
    return lastLine.step === 'close' && lastLine.summary?.runId === runId ? savedResult(lastLine.summary) : null;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}
