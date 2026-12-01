import { randomUUID } from 'node:crypto';
import { appendFileSync, constants, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** @typedef {import('./telegraph.js').Telegraph} Telegraph */
/** @typedef {import('./telegraph.js').MinerId} MinerId */
/**
 * @typedef {{
 *   step: string, intent: string, minerId: MinerId, ok: boolean,
 *   kind?: string | null, reason?: string, costUsd?: number, reservedUsd?: number,
 *   reportedCostUsd?: number, reportedCostText?: string,
 *   budgetDay?: string, attemptId?: string, returnedMinerId?: MinerId | null,
 *   returnedIntent?: string | null, evidenceIssue?: string,
 *   signalHash?: string | null,
 *   receiptHashes?: string[], paymentCount?: number, missingReceiptCount?: number,
 *   latencyMs?: number | null, fieldStatus?: Record<string, string>
 * }} LedgerEvent
 * @typedef {'verified' | 'mismatch' | 'not_found' | 'error'} EvidenceStatus
 * @typedef {{ line: number, signalHash: string | null, status: EvidenceStatus | 'pending_verification',
 *   evidenceStatus?: EvidenceStatus }} Verification
 */

export function isEvidenceHash(hash) {
  return typeof hash === 'string' && hash.length > 0 && hash.isWellFormed()
    && !/\s/u.test(hash) && hash !== '.' && hash !== '..' && !hash.includes('[REDACTED]');
}

export function pendingPurchaseAttempts(records) {
  const finished = new Set(records.filter(({ step, attemptId }) => step === 'minerAsk' && attemptId)
    .map(({ attemptId }) => attemptId));
  return records.filter(({ step, attemptId }) => step === 'minerAskStarted' && !finished.has(attemptId));
}

function sameReceiptSet(returned, expected) {
  if (!Array.isArray(returned) || !returned.every(isEvidenceHash)) return false;
  const actual = new Set(returned);
  return expected.size === actual.size && [...expected].every((hash) => actual.has(hash));
}

function matchesEvidence(response, signalHash, receiptHashes) {
  if (!response || typeof response !== 'object' || response.error != null) return false;
  if ((response.hash ?? response.signal_hash) !== signalHash
      || (response.signal_hash != null && response.signal_hash !== signalHash)) return false;
  const expected = new Set(receiptHashes);
  const payments = response.fulfillment?.payments;
  const nested = Array.isArray(payments) ? payments.map((payment) => payment?.receipt_hash) : payments;
  const collections = [response.receipt_hashes, nested].filter((value) => value != null);
  const single = response.receipt_hash;
  if (!collections.length) return sameReceiptSet([single], expected);
  return collections.every((returned) => sameReceiptSet(returned, expected))
    && (single == null || expected.has(single));
}

export class Ledger {
  #dir;
  #activeFile;

  /** @param {string} dir */
  constructor(dir) {
    this.#dir = join(dir, 'runs');
  }

  #runFile(runId) {
    if (typeof runId !== 'string' || !/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(runId)) {
      throw new TypeError('Invalid run ID');
    }
    return join(this.#dir, `${runId}.jsonl`);
  }

  /** @param {string} runId @param {unknown} input */
  start(runId, input) {
    if (this.#activeFile) throw new Error('A ledger run is already open');
    const file = this.#runFile(runId);
    mkdirSync(this.#dir, { recursive: true, mode: 0o700 });
    const start = { step: 'start', runId, at: new Date().toISOString(), input };
    writeFileSync(file, `${JSON.stringify(start)}\n`, { flag: 'wx', mode: 0o600 });
    this.#activeFile = file;
  }

  /** @param {LedgerEvent} event */
  add({
    step, intent, minerId, ok, kind = null, reason, costUsd = 0, reservedUsd, reportedCostUsd, reportedCostText,
    budgetDay, attemptId, signalHash = null,
    receiptHashes = [], paymentCount, missingReceiptCount, latencyMs = null, fieldStatus = {},
    returnedMinerId, returnedIntent, evidenceIssue,
  }) {
    this.#append({
      step, intent, minerId, ok, kind, reason, costUsd, reservedUsd, reportedCostUsd, reportedCostText,
      budgetDay, attemptId, signalHash,
      receiptHashes, paymentCount, missingReceiptCount, latencyMs, fieldStatus, returnedMinerId, returnedIntent, evidenceIssue,
    }, attemptId !== undefined);
  }

  beginPurchase({ intent, minerId, budgetDay, reservedUsd }) {
    const attemptId = randomUUID();
    this.#append({ step: 'minerAskStarted', attemptId, intent, minerId, budgetDay, reservedUsd }, true);
    return attemptId;
  }

  /** @param {unknown} summary */
  close(summary) {
    this.#append({ step: 'close', at: new Date().toISOString(), summary });
    this.#activeFile = undefined;
  }

  #append(line, flush = false) {
    if (!this.#activeFile) throw new Error('Start a ledger run before writing to it');
    appendFileSync(this.#activeFile, `${JSON.stringify(line)}\n`, {
      flag: constants.O_WRONLY | constants.O_APPEND, flush,
    });
  }

  /**
   * @param {string} runId
   * @param {Pick<Telegraph, 'getSignal'>} telegraph
   * @returns {Promise<Verification[]>}
   */
  async verifyRun(runId, telegraph) {
    const lines = readFileSync(this.#runFile(runId), 'utf8').split('\n');
    const entries = lines.map((text, index) => {
      if (!text.trim()) return null;
      try {
        const record = JSON.parse(text);
        if (record === null || typeof record !== 'object' || Array.isArray(record)) {
          throw new TypeError('Invalid ledger line');
        }
        if (record.attemptId && index === lines.length - 1) return { line: index + 1 };
        return { line: index + 1, record };
      } catch {
        return { line: index + 1 };
      }
    }).filter(Boolean);
    const pending = new Set(pendingPurchaseAttempts(entries.flatMap(({ record }) => record ? [record] : [])));
    const results = [];
    for (const { line, record } of entries) {
      if (!record) {
        results.push({ line, signalHash: null, status: 'error' });
        continue;
      }
      if (pending.has(record)) {
        results.push({ line, signalHash: null, status: 'pending_verification' });
      }
      if (record.ok !== true && record.kind !== 'charge_unknown') continue;
      const signalHash = isEvidenceHash(record.signalHash) ? record.signalHash : null;
      const { receiptHashes } = record;
      if (record.evidenceIssue) {
        results.push({ line, signalHash, status: 'mismatch' });
        continue;
      }
      if (record.kind === 'pending_verification' || record.missingReceiptCount > 0
          || !signalHash || !Array.isArray(receiptHashes)
          || receiptHashes.length === 0 || !receiptHashes.every(isEvidenceHash)) {
        results.push({ line, signalHash, status: 'pending_verification' });
        continue;
      }
      let status;
      try {
        const response = await telegraph.getSignal(signalHash);
        status = response?.ok === false
          ? (response.status === 404 ? 'not_found' : 'error')
          : matchesEvidence(response, signalHash, receiptHashes) ? 'verified' : 'mismatch';
      } catch {
        status = 'error';
      }
      results.push(record.kind === 'charge_unknown'
        ? { line, signalHash, status: 'pending_verification', evidenceStatus: status }
        : { line, signalHash, status });
    }
    return results;
  }
}
