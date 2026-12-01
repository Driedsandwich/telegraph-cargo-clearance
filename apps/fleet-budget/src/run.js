import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { Budget, configuredBudgetCaps } from '../../../packages/core/src/budget.js';
import { crossCheck } from '../../../packages/core/src/crosscheck.js';
import { Ledger } from '../../../packages/core/src/ledger.js';
import { unitsToUsd, usdToUnits } from '../../../packages/core/src/money.js';
import { pickMiners } from '../../../packages/core/src/pick_miners.js';
import { redactPrivateText } from '../../../packages/core/src/private_text.js';
import { Telegraph } from '../../../packages/core/src/telegraph.js';
import { fixtureFetch } from './fixture.js';
import { validateInput } from './input.js';
import { MACHINES, chooseAction, makeRequest } from './machines.js';
import { openMachine } from './processes.js';
import { resolveWeather } from './weather.js';

const BID_USD = 0.01;
const bidUnits = usdToUnits(BID_USD);
const fixtureDaySpend = new Map();
const usd = (value) => Number(value.toPrecision(15));
const amount = (value) => value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 6 });
const testUsdc = (value) => `${amount(value)} test USDC`;

const budgetReasons = {
  per_call: 'Per-call cap cannot cover the miner bid.',
  per_run: 'Shared run budget cannot cover the miner bid.',
  per_day: 'UTC daily cap cannot cover the miner bid.',
  provider_limit: 'A prior reported charge exceeded a cap or the miner bid.',
  charge_unknown: 'The charge for a prior purchase is unknown.',
};

/** @param {string} reason */
function noEvidence(reason) {
  return { value: null, verdict: 'UNKNOWN', reason };
}

export function ledgerDirectory() {
  return process.env.FLEET_LEDGER_DIR || (process.env.VERCEL ? join(tmpdir(), 'fleet-budget') : process.cwd());
}

function savedResult(result) {
  return {
    ...result,
    machines: result.machines.map((machine) => ({ ...machine, request: { ...machine.request, params: {} } })),
    receipts: result.receipts.map((receipt) => ({ ...receipt, fieldStatus: redactPrivateText(receipt.fieldStatus) })),
  };
}

/** @param {string} id @param {string} [directory] */
export function readRun(id, directory = ledgerDirectory()) {
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)) return null;
  try {
    const lines = readFileSync(join(directory, 'runs', `${id}.jsonl`), 'utf8').trimEnd().split('\n');
    const last = JSON.parse(lines.at(-1));
    return last.step === 'close' && last.summary?.runId === id ? savedResult(last.summary) : null;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function outcomeForCheck(machine, result, field, unit, scale, events) {
  const { value, verdict } = result.fields[field];
  const failed = events.find(({ kind }) => kind === 'charge_unknown')
    ?? events.find((event) => !event.ok || event.kind === 'charge_exceeded');
  if (failed) {
    const cause = failed.ok ? `The reported cost exceeded a cap or the bid (${failed.reason}).`
      : budgetReasons[failed.reason] ?? `Purchase failed (${failed.kind}).`;
    return noEvidence(`${machine.subject} input from miner ${failed.minerId} could not be used. ${cause}`);
  }
  if (verdict === 'UNKNOWN') {
    const unusable = result.fields[field].values.find((answer) => answer.status !== 'ok' || !Number.isFinite(answer.value));
    if (unusable?.status === 'pending_verification') {
      return noEvidence(`${machine.subject} input from miner ${unusable.minerId} is pending verification.`);
    }
    return { verdict, value, reason: `${machine.subject} input from miner ${unusable?.minerId ?? 'unknown'} was missing or invalid.` };
  }
  if (verdict === 'DISAGREE') {
    return { verdict, value, reason: `${machine.subject} readings disagree across the selected miners.` };
  }
  return { verdict, value, scale, reason: `${machine.subject} cross-check returned ${value} ${unit}.` };
}

/**
 * Single owner of all spending and ledger writes for a fleet run.
 * @param {unknown} rawInput
 * @param {{
 *   mode?: 'fixture' | 'testnet', fetchImpl?: typeof fetch, directory?: string,
 *   daySpendStore?: import('../../../packages/core/src/budget.js').DaySpendStore,
 *   forkImpl?: typeof import('node:child_process').fork, runId?: string
 * }} [options]
 */
export async function runFleet(rawInput, {
  mode = process.env.FLEET_MODE || 'fixture', fetchImpl, directory = ledgerDirectory(), daySpendStore, forkImpl,
  runId = randomUUID(),
} = {}) {
  const input = validateInput(rawInput);
  if (!['fixture', 'testnet'].includes(mode)) throw new Error('FLEET_MODE must be fixture or testnet.');
  const caps = configuredBudgetCaps();
  const requestedUnits = usdToUnits(input.budgetUsd);
  const capUnits = usdToUnits(caps.perRunUsd);
  const runCap = requestedUnits < capUnits ? input.budgetUsd : caps.perRunUsd;
  // The fixture token stays inside an in-memory transport. Live credentials come from the environment.
  const telegraph = mode === 'fixture'
    ? new Telegraph({ apiKey: 'fixture1', fetchImpl: fetchImpl ?? fixtureFetch(input.scenario) })
    : new Telegraph({ fetchImpl });
  const store = daySpendStore ?? (mode === 'fixture' ? fixtureDaySpend : undefined);
  const budget = new Budget({ ...caps, perRunUsd: runCap }, store);
  const ledger = new Ledger(directory);
  const machines = [];
  const receipts = [];
  let spend = 0n;

  /** @param {import('./machines.js').MachineId} id */
  async function runMachine(id, session) {
    const machine = MACHINES[id];
    const settings = input.machines[id];
    const expected = makeRequest(id, settings);
    const maxPriceUnits = bidUnits * BigInt(machine.miners);
    const maxPriceUsd = unitsToUsd(maxPriceUnits);
    const base = { id, label: machine.label, pid: session?.pid ?? null, request: expected,
      minerCount: machine.miners, quotaUsd: settings.quotaUsd, maxPriceUsd };
    const location = { params: expected.params, field: machine.field ?? null, unit: machine.unit ?? null };

    function stop(status, code, reason, { field, unit } = location) {
      ledger.add({ step: `${id}.request`, intent: expected.intent, minerId: null,
        ok: false, kind: status === 'refused' ? 'request_refused' : 'request_failed', reason: `${code}: ${reason}` });
      return { status, code, reason, boughtCount: 0, field, unit, costUsd: 0,
        evidence: noEvidence(`${machine.subject} input unavailable. ${reason}`) };
    }

    async function route(request) {
      const loss = `$${amount(request.estimatedLossUsd)}`;
      const price = testUsdc(maxPriceUsd);
      if (usdToUnits(request.estimatedLossUsd) <= maxPriceUnits) {
        return stop('refused', 'value', `Estimated loss ${loss} must exceed the ${price} maximum bid.`);
      }
      if (usdToUnits(settings.quotaUsd) < maxPriceUnits) {
        return stop('refused', 'quota', `Machine quota ${testUsdc(settings.quotaUsd)} cannot cover the ${price} maximum bid.`);
      }
      if (budget.stopReason) return stop('refused', budget.stopReason, budgetReasons[budget.stopReason]);
      if (usdToUnits(budget.remainingRunUsd) < maxPriceUnits) {
        return stop('refused', 'per_run', `Shared run budget has ${testUsdc(budget.remainingRunUsd)} left. This check needs ${price}.`);
      }
      const allowance = budget.canSpend(BID_USD);
      if (!allowance.allowed) return stop('refused', allowance.reason, budgetReasons[allowance.reason]);
      if (mode === 'testnet' && !process.env.TELEGRAPH_API_KEY) {
        return stop('failed', 'missing_key', 'Set TELEGRAPH_API_KEY in the router environment for testnet purchases.');
      }

      const resolved = id === 'drone' ? await resolveWeather(telegraph, request.intent, request.params.site) : location;
      if (!resolved) return stop('failed', 'weather_schema', 'The public weather schema does not expose a supported location and numeric temperature with units.');
      const { params, field, unit, scale } = resolved;
      let minerIds;
      try {
        minerIds = await pickMiners(telegraph, request.intent, machine.miners, runId);
      } catch {
        return stop('failed', 'miner_discovery', 'The public miner list was unavailable.', resolved);
      }
      if (minerIds.length !== machine.miners || new Set(minerIds.map(String)).size !== machine.miners
          || minerIds.some((minerId) => !(typeof minerId === 'string' && minerId.trim()) && !Number.isFinite(minerId))) {
        return stop('failed', 'insufficient_miners', `The check requires ${machine.miners} distinct miners.`, resolved);
      }

      const approval = `Estimated loss ${loss} exceeds the ${price} maximum bid.`;
      const events = [];
      const result = await crossCheck({
        telegraph: {
          async minerAsk(minerId, question) {
            const purchase = await telegraph.minerAsk(minerId, question);
            if (!purchase.ok) return purchase;
            const value = purchase.result?.[field];
            return {
              ...purchase,
              result: { [field]: Number.isFinite(value) && (id !== 'rover' || value >= 0) ? value : null },
              fieldStatus: typeof purchase.fieldStatus?.[field] === 'string' ? { [field]: purchase.fieldStatus[field] } : {},
            };
          },
        },
        budget,
        ledger: {
          add(event) {
            const step = `${id}.${event.step}`;
            const reason = event.reason ?? event.kind ?? approval;
            ledger.add({ ...event, step, reason });
            events.push({ ...event, reason });
          },
        },
        intent: request.intent, params, minerIds, fields: [{
          name: field, kind: 'number', absTol: scale === 'F' ? machine.absTol * 9 / 5 : machine.absTol,
        }],
        minAnswers: machine.miners, estimateUsd: BID_USD,
      });

      for (const event of events.filter(({ ok }) => ok)) {
        spend += usdToUnits(event.costUsd);
        const answer = result.fields[field].values.find(({ minerId }) => minerId === event.minerId);
        receipts.push({
          step: `${id}.minerAsk`, intent: request.intent, minerId: event.minerId, value: answer.value,
          unit, fieldStatus: answer.status, costUsd: event.costUsd, signalHash: event.signalHash,
          receiptHashes: event.receiptHashes,
        });
      }
      const evidence = outcomeForCheck(machine, result, field, unit, scale, events);
      const unknown = events.find(({ kind }) => kind === 'charge_unknown');
      const refused = events.find(({ kind }) => kind === 'budget_refused');
      const boughtCount = result.purchases.length;
      const unusable = events.find(({ ok, kind }) => ok && kind);
      let router = boughtCount ? { status: 'bought', code: 'approved', reason: approval }
        : { status: 'failed', code: 'purchase_failed', reason: evidence.reason };
      if (unknown) router = { status: 'failed', code: unknown.kind, reason: evidence.reason };
      else if (unusable) router = { status: 'bought', code: unusable.kind, reason: evidence.reason };
      else if (refused) router = { status: 'refused', code: refused.reason, reason: budgetReasons[refused.reason] ?? evidence.reason };
      return { ...router, boughtCount, field, unit, costUsd: result.totalCostUsd, evidence };
    }

    let request;
    try {
      request = (await session?.exchange({ type: 'start', input: settings }, 'request'))?.request;
    } catch {
      // The machine's safe default also covers an unavailable worker.
    }
    const routed = isDeepStrictEqual(request, expected)
      ? await route(request)
      : stop('failed', 'worker_request', 'The machine could not send a valid IPC request.');

    const { evidence, status, code, reason, boughtCount, costUsd, field, unit } = routed;
    let outcome;
    if (request && code !== 'worker_request') {
      try {
        const reply = await session.exchange({ type: 'evidence', evidence }, 'outcome');
        if (isDeepStrictEqual(reply.outcome, chooseAction(id, evidence))) outcome = reply.outcome;
      } catch {
        // Require a confirmed action from the simulation process.
      }
    }
    if (!outcome && code !== 'worker_request') {
      ledger.add({ step: `${id}.outcome`, intent: expected.intent, minerId: null,
        ok: false, kind: 'worker_outcome', reason: 'The machine did not confirm its action over IPC.' });
    }
    const confirmed = outcome ?? chooseAction(id, noEvidence(code === 'worker_request'
      ? evidence.reason : `${machine.subject} decision held because the machine did not confirm its action over IPC.`));
    return { ...base, router: { status, code, reason, boughtCount }, field, unit, ...confirmed,
      value: evidence.value, verdict: evidence.verdict, costUsd };
  }

  ledger.start(runId, { mode, scenario: input.scenario, budgetUsd: input.budgetUsd });
  const sessions = new Map();
  let result;
  try {
    for (const id of Object.keys(MACHINES)) {
      try {
        sessions.set(id, openMachine(id, forkImpl));
      } catch {
        sessions.set(id, null);
      }
    }
    for (const [id, session] of sessions) machines.push(await runMachine(id, session));
    const usefulOutcomes = machines.filter(({ useful }) => useful).length;
    const spentUsd = unitsToUsd(spend);
    result = {
      runId, network: 'testnet', mode, scenario: input.scenario, completedAt: new Date().toISOString(),
      pendingCharges: budget.pendingCharges,
      budget: { requestedUsd: input.budgetUsd, limitUsd: runCap, spentUsd, remainingUsd: budget.remainingRunUsd },
      usefulOutcomes, costPerUsefulOutcomeUsd: usefulOutcomes ? usd(spentUsd / usefulOutcomes) : null,
      machines, receipts,
    };
    return result;
  } finally {
    await Promise.all([...sessions.values()].map((session) => session?.close()));
    ledger.close(result ? savedResult(result) : { interrupted: true, totalCostUsd: unitsToUsd(spend) });
  }
}
