import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pendingPurchaseAttempts } from '../../../packages/core/src/ledger.js';
import { usdToUnits } from '../../../packages/core/src/money.js';
import { redactPrivateText } from '../../../packages/core/src/private_text.js';

export const dataDir = () => resolve(process.env.CONFIG_BUYER_DATA_DIR ||
  fileURLToPath(new URL('../', import.meta.url)));

const usd = (amount) => Number(amount.toPrecision(15));
const runIdPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const stores = new Map();

export function taskMetadata({ id, title, fixture }) {
  return { id: redactPrivateText(id), title: redactPrivateText(title), fixture };
}

export function savedResult({ task, ...result }) {
  return {
    ...result,
    purchases: result.purchases?.map((purchase) => ({
      ...purchase, value: { answer: null, sources: null, brief: null },
      fieldStatus: Object.fromEntries(Object.entries(purchase.fieldStatus)
        .map(([field, status]) => [field, redactPrivateText(status)])),
    })),
    checks: result.checks?.map((check) => ({ ...check, stdout: '', stderr: '' })),
  };
}

/** @param {string} root @param {string} id */
function readRecords(root, id) {
  if (!runIdPattern.test(id)) return [];
  let contents;
  try {
    contents = readFileSync(join(root, 'runs', `${id}.jsonl`), 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  const lines = contents.split('\n');
  // A writer can be interrupted before the last line is complete.
  lines.pop();
  return lines.filter(Boolean).map((line) => JSON.parse(line));
}

/** @param {string} root */
function allRuns(root) {
  let files;
  try {
    files = readdirSync(join(root, 'runs')).filter((file) => file.endsWith('.jsonl'));
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  return files.map((file) => readRecords(root, file.slice(0, -6)))
    .filter(([start]) => start?.step === 'start');
}

/** @param {object[]} records */
function paidEvents(records) {
  return records.filter((record) => record.step === 'minerAsk' && record.ok === true);
}

/** @param {string} root */
export function dayStore(root) {
  const key = resolve(root);
  if (!stores.has(key)) {
    const days = new Map();
    stores.set(key, {
      get(day) {
        if (!days.has(day)) {
          let amount = 0n;
          for (const records of allRuns(key)) {
            const purchases = records.filter(({ step }) => step === 'minerAsk');
            for (const event of [...purchases, ...pendingPurchaseAttempts(records)]) {
              const budgetDay = event.budgetDay ?? (event.params?.recordedAt ?? records[0].at).slice(0, 10);
              if (budgetDay !== day) continue;
              const cost = event.ok ? event.costUsd : event.reservedUsd ?? 0;
              if (!Number.isFinite(cost) || cost < 0) throw new RangeError('Invalid recorded cost');
              // Older ledgers could contain fractional millionths. Preserve the charge in the
              // ledger and round the daily usage up when importing it into the budget.
              amount += usdToUnits(cost) ?? BigInt(Math.ceil(cost * 1_000_000));
            }
          }
          days.set(day, amount);
        }
        return days.get(day);
      },
      set(day, amount) { days.set(day, amount); },
      invalidate(day) { days.delete(day); },
    });
  }
  return stores.get(key);
}

/** @param {{ totalCostUsd: number, verifiedCount: number }} totals */
function withRatio(totals) {
  const totalCostUsd = usd(totals.totalCostUsd);
  return { ...totals, totalCostUsd,
    costPerVerifiedUsd: totals.verifiedCount ? usd(totalCostUsd / totals.verifiedCount) : null };
}

/** @param {string} root */
export function dashboard(root) {
  const counts = { totalCostUsd: 0, verifiedCount: 0, runCount: 0 };
  const byTask = new Map();
  const recentRuns = [];
  for (const records of allRuns(root)) {
    const { input, runId, at } = records[0];
    const summary = records.findLast(({ step }) => step === 'close')?.summary;
    const totalCostUsd = usd(paidEvents(records).reduce((sum, { costUsd }) => sum + costUsd, 0));
    const verified = typeof summary?.verifiedCandidate === 'string' ? 1 : 0;
    const { id: taskId, title } = taskMetadata(input.task);
    const group = byTask.get(taskId) ?? { taskId, title, totalCostUsd: 0, verifiedCount: 0, runCount: 0 };
    group.totalCostUsd += totalCostUsd;
    group.verifiedCount += verified;
    group.runCount++;
    byTask.set(taskId, group);
    counts.totalCostUsd += totalCostUsd;
    counts.verifiedCount += verified;
    counts.runCount++;
    if (summary) recentRuns.push({ runId, at, title, decision: summary.decision, totalCostUsd });
  }

  recentRuns.sort((a, b) => b.at.localeCompare(a.at) || b.runId.localeCompare(a.runId));
  const ranking = [...byTask.values()].map(withRatio).sort((a, b) =>
    (a.costPerVerifiedUsd ?? Infinity) - (b.costPerVerifiedUsd ?? Infinity) || a.taskId.localeCompare(b.taskId));
  return { leaderboard: { ...withRatio(counts), byTask: ranking }, recentRuns: recentRuns.slice(0, 20) };
}

/** @param {string} root @param {string} id */
export function getRun(root, id) {
  const records = readRecords(root, id);
  const close = records.findLast(({ step }) => step === 'close');
  if (!close?.summary) return null;
  return {
    completedAt: close.at, ...savedResult(close.summary), task: taskMetadata(records[0].input.task), ...dashboard(root),
  };
}
