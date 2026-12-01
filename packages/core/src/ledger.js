import { appendFileSync, constants, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** @typedef {import('./telegraph.js').Telegraph} Telegraph */
/** @typedef {import('./telegraph.js').MinerId} MinerId */
/** @typedef {import('./telegraph.js').Params} Params */
/**
 * @typedef {{
 *   step: string, intent: string, params?: Params, minerId: MinerId, ok: boolean,
 *   kind?: string | null, reason?: string, costUsd?: number, reservedUsd?: number, reportedCostUsd?: number,
 *   signalHash?: string | null,
 *   receiptHashes?: string[], latencyMs?: number | null, fieldStatus?: Record<string, string>,
 *   resultExcerpt?: string | null
 * }} LedgerEvent
 * @typedef {{ line: number, signalHash: string | null, status: 'verified' | 'pending_verification' | 'mismatch' | 'not_found' | 'error' }} Verification
 */

export function isEvidenceHash(hash) {
  return typeof hash === 'string' && hash.length > 0 && hash.isWellFormed()
    && !/\s/u.test(hash) && hash !== '.' && hash !== '..' && !hash.includes('[REDACTED]');
}

function returnedReceiptHashes(response) {
  if (Object.hasOwn(response, 'receipt_hashes')) return response.receipt_hashes;
  if (Object.hasOwn(response, 'receipt_hash')) return [response.receipt_hash];
  const payments = response.fulfillment?.payments;
  return Array.isArray(payments) ? payments.map((payment) => payment?.receipt_hash) : [];
}

function matchesEvidence(response, signalHash, receiptHashes) {
  if (!response || typeof response !== 'object' || response.error != null) return false;
  if ((response.hash ?? response.signal_hash) !== signalHash
      || (response.signal_hash != null && response.signal_hash !== signalHash)) return false;
  const returned = returnedReceiptHashes(response);
  if (!Array.isArray(returned) || !returned.every(isEvidenceHash)) return false;
  const expected = new Set(receiptHashes);
  const actual = new Set(returned);
  return expected.size === actual.size && [...expected].every((hash) => actual.has(hash));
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
    step, intent, params, minerId, ok, kind = null, reason, costUsd = 0, reservedUsd, reportedCostUsd, signalHash = null,
    receiptHashes = [], latencyMs = null, fieldStatus = {}, resultExcerpt = null,
  }) {
    this.#append({
      step, intent, params, minerId, ok, kind, reason, costUsd, reservedUsd, reportedCostUsd, signalHash,
      receiptHashes, latencyMs, fieldStatus, resultExcerpt: resultExcerpt?.slice(0, 300) ?? null,
    });
  }

  /** @param {unknown} summary */
  close(summary) {
    this.#append({ step: 'close', at: new Date().toISOString(), summary });
    this.#activeFile = undefined;
  }

  #append(line) {
    if (!this.#activeFile) throw new Error('Start a ledger run before writing to it');
    appendFileSync(this.#activeFile, `${JSON.stringify(line)}\n`, { flag: constants.O_WRONLY | constants.O_APPEND });
  }

  /**
   * @param {string} runId
   * @param {Pick<Telegraph, 'getSignal'>} telegraph
   * @returns {Promise<Verification[]>}
   */
  async verifyRun(runId, telegraph) {
    const lines = readFileSync(this.#runFile(runId), 'utf8').split('\n');
    const results = [];
    for (const [index, text] of lines.entries()) {
      if (!text.trim()) continue;
      const line = index + 1;
      let record;
      try {
        record = JSON.parse(text);
        if (record === null || typeof record !== 'object' || Array.isArray(record)) {
          throw new TypeError('Invalid ledger line');
        }
      } catch {
        results.push({ line, signalHash: null, status: 'error' });
        continue;
      }
      if (record.ok !== true && record.kind !== 'charge_unknown') continue;
      const signalHash = isEvidenceHash(record.signalHash) ? record.signalHash : null;
      const { receiptHashes } = record;
      if (record.kind === 'charge_unknown' || !signalHash || !Array.isArray(receiptHashes)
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
      results.push({ line, signalHash, status });
    }
    return results;
  }
}
