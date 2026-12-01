import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** @typedef {import('./telegraph.js').Telegraph} Telegraph */
/** @typedef {import('./telegraph.js').MinerId} MinerId */
/** @typedef {import('./telegraph.js').Params} Params */
/**
 * @typedef {{
 *   step: string, intent: string, params?: Params, minerId: MinerId, ok: boolean,
 *   kind?: string | null, reason?: string, costUsd?: number, signalHash?: string | null,
 *   receiptHashes?: string[], latencyMs?: number | null, fieldStatus?: Record<string, string>,
 *   resultExcerpt?: string | null
 * }} LedgerEvent
 * @typedef {{ line: number, signalHash: string | null, status: 'verified' | 'not_found' | 'error' }} Verification
 */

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
    mkdirSync(this.#dir, { recursive: true });
    const start = { step: 'start', runId, at: new Date().toISOString(), input };
    writeFileSync(file, `${JSON.stringify(start)}\n`, { flag: 'wx' });
    this.#activeFile = file;
  }

  /** @param {LedgerEvent} event */
  add({
    step, intent, params, minerId, ok, kind = null, reason, costUsd = 0, signalHash = null,
    receiptHashes = [], latencyMs = null, fieldStatus = {}, resultExcerpt = null,
  }) {
    this.#append({
      step, intent, params, minerId, ok, kind, reason, costUsd, signalHash,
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
    appendFileSync(this.#activeFile, `${JSON.stringify(line)}\n`, { flag: 'a' });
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
      } catch {
        results.push({ line, signalHash: null, status: 'error' });
        continue;
      }
      const signalHash = record?.signalHash;
      if (typeof signalHash !== 'string' || !signalHash) continue;
      let status;
      try {
        const response = await telegraph.getSignal(signalHash);
        status = response?.ok === false
          ? (response.status === 404 ? 'not_found' : 'error')
          : 'verified';
      } catch {
        status = 'error';
      }
      results.push({ line, signalHash, status });
    }
    return results;
  }
}
