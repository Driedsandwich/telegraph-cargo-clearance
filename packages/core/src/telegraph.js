import { jsonNumberUsdToUnits, usdToUnits } from './money.js';

/**
 * @typedef {string | number} MinerId
 * @typedef {Record<string, unknown>} Params
 * @typedef {{ intent: string, params?: Params, maxSpendUsd?: number }} MinerQuestion
 * @typedef {MinerQuestion & { query?: string }} RoutedQuestion
 * @typedef {{ id: MinerId, slug: string, name: string } & Record<string, unknown>} Miner
 * @typedef {{ effectiveBalance: string, escrowBalance: string, unbilled: string }} EscrowBalance
 * @typedef {{ miner: MinerId, intent: string, amount_uusdc: number, receipt_hash: string }} Payment
 * @typedef {'bad_request' | 'payment_required' | 'forbidden' | 'busy' | 'rate_limited' | 'server' | 'timeout' | 'network'} ErrorKind
 * @typedef {{ ok: false, kind: ErrorKind, status: number | null, message: string,
 *   chargeStatus?: 'unpaid' | 'unknown', reportedCostUsd?: number, reportedCostText?: string, minerId?: MinerId,
 *   intent?: string, signalHash?: string, payments?: Payment[] }} Failure
 * @typedef {{
 *   ok: true, minerId: MinerId, intent: string, result: unknown, resultShape: string,
 *   fieldStatus: Record<string, string>, costUsd: number, signalHash: string,
 *   payments: Payment[], status: number, latencyMs: number, at: string
 * }} Purchase
 * @typedef {{
 *   apiKey?: string, backendBase?: string, nodeBase?: string,
 *   fetchImpl?: typeof fetch, timeoutMs?: number
 * }} TelegraphOptions
 */

const httpKinds = new Map([
  [400, 'bad_request'],
  [401, 'forbidden'],
  [402, 'payment_required'],
  [403, 'forbidden'],
  [409, 'busy'],
  [429, 'rate_limited'],
]);
const redirectStatuses = new Set([301, 302, 303, 307, 308]);
const maxPublicRedirects = 4;

function sameOriginRedirect(url, location) {
  if (!location) return null;
  try {
    const current = new URL(url);
    const next = new URL(location, current);
    if (current.origin === next.origin && !next.username && !next.password) return next.href;
  } catch {
    // Invalid Location headers leave the redirect response as an HTTP error.
  }
  return null;
}

function httpKind(status) {
  return httpKinds.get(status) ?? (status >= 500 ? 'server' : 'bad_request');
}

export function isMinerId(id) {
  return Number.isFinite(id) || (typeof id === 'string' && id.trim() !== '' && id.isWellFormed()
    && id !== '.' && id !== '..');
}

async function responseMessage(response) {
  let body;
  if (typeof response.text === 'function') {
    const text = await response.text();
    if (!text.trim()) return null;
    try {
      body = JSON.parse(text);
    } catch {
      return text;
    }
  } else {
    body = await response.json();
  }
  return [body?.message, body?.error?.message, body?.error, body?.detail, body]
    .find((candidate) => typeof candidate === 'string' && candidate.trim());
}

function errorMessage(error, fallback) {
  if (typeof error?.message === 'string') return error.message;
  return typeof error === 'string' ? error : fallback;
}

async function readPaidResponse(response) {
  const sources = new WeakMap();
  const data = JSON.parse(await response.text(), function (key, value, context) {
    if (key === 'cost_usd' && typeof value === 'number') sources.set(this, context?.source);
    return value;
  });
  // The backend wraps the paid answer as { result: {...cost_usd, signal_hash}, receipt: {...receipt_hash} }.
  if (data && typeof data === 'object' && data.result && typeof data.result === 'object'
      && Object.hasOwn(data.result, 'cost_usd') && !Object.hasOwn(data, 'cost_usd')) {
    const inner = data.result;
    const payments = Array.isArray(inner.fulfillment?.payments) ? inner.fulfillment.payments
      : data.receipt && typeof data.receipt === 'object' ? [data.receipt] : [];
    return { data: { ...inner, receipt: data.receipt, fulfillment: { ...(inner.fulfillment ?? {}), payments } },
      costSource: sources.get(inner) };
  }
  return { data, costSource: sources.get(data) };
}

export class Telegraph {
  #apiKey;
  #backendBase;
  #nodeBase;
  #fetch;
  #timeoutMs;

  /** @param {TelegraphOptions} [options] */
  constructor({
    apiKey = process.env.TELEGRAPH_API_KEY,
    backendBase = 'https://backend.telegraphprotocol.com',
    nodeBase = 'https://devnode.telegraphprotocol.com',
    fetchImpl = globalThis.fetch,
    timeoutMs = 60_000,
  } = {}) {
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || timeoutMs > 2_147_483_647) {
      throw new RangeError('timeoutMs must be positive and fit within a Node.js timer');
    }
    if (typeof fetchImpl !== 'function') throw new TypeError('fetchImpl must be a function');

    this.#apiKey = apiKey;
    this.#backendBase = backendBase.replace(/\/+$/, '');
    this.#nodeBase = nodeBase.replace(/\/+$/, '');
    this.#fetch = fetchImpl;
    this.#timeoutMs = timeoutMs;
  }

  /** @returns {Promise<unknown | Failure>} */
  listIntents() {
    return this.#request(this.#nodeBase, '/engine/v1/intents');
  }

  /** @param {string} name @returns {Promise<unknown | Failure>} */
  getIntent(name) {
    return this.#request(this.#nodeBase, `/engine/v1/intents/${encodeURIComponent(name)}`);
  }

  /** @param {string} intent @returns {Promise<{ miners: Miner[] } | Failure>} */
  listMiners(intent) {
    return this.#request(this.#nodeBase, `/engine/v1/intents/${encodeURIComponent(intent)}/miners`);
  }

  /** @param {string} hash @returns {Promise<unknown | Failure>} */
  getSignal(hash) {
    return this.#request(this.#nodeBase, `/engine/v1/signal/${encodeURIComponent(hash)}`);
  }

  /** @param {RoutedQuestion} question @returns {Promise<Purchase | Failure>} */
  routedAsk({ intent, params, query, maxSpendUsd }) {
    return this.#request(this.#backendBase, '/engine/ask', {
      authorized: true,
      body: { intent, params, query, maxSpendUsd },
    });
  }

  /**
   * @param {MinerId} minerId
   * @param {MinerQuestion} question
   * @returns {Promise<Purchase | Failure>}
   */
  minerAsk(minerId, { intent, params, maxSpendUsd }) {
    if (!isMinerId(minerId)) {
      return Promise.resolve({ ...this.#failure('bad_request', null, 'Invalid miner ID'), chargeStatus: 'unpaid' });
    }
    return this.#request(this.#backendBase, `/engine/ask/${encodeURIComponent(minerId)}`, {
      authorized: true,
      body: { intent, params, maxSpendUsd },
    });
  }

  /** @returns {Promise<EscrowBalance | Failure>} */
  escrowBalance() {
    return this.#request(this.#backendBase, '/engine/escrow/balance', { authorized: true });
  }

  /** @returns {Promise<unknown | Failure>} */
  spend() {
    return this.#request(this.#backendBase, '/agent/spend', { authorized: true });
  }

  #redact(value) {
    if (!this.#apiKey) return value;
    if (typeof value === 'string') {
      if (!value.includes(this.#apiKey)) return value;
      const masked = value.replaceAll(this.#apiKey, '[REDACTED]');
      return masked.includes(this.#apiKey) ? '' : masked;
    }
    if (Array.isArray(value)) return value.map((item) => this.#redact(item));
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [
        this.#redact(key), this.#redact(item),
      ]));
    }
    return value;
  }

  #failure(kind, status, message) {
    return { ok: false, kind, status, message: this.#redact(message) };
  }

  async #request(base, path, { authorized = false, body } = {}) {
    const paid = body !== undefined;
    // A 4xx other than a timeout is rejected before the miner runs, so nothing was charged.
    const fail = (kind, status, message, unpaid = status === 402 || (status >= 400 && status < 500 && status !== 408)) => ({
      ...this.#failure(kind, status, message),
      ...(paid ? { chargeStatus: unpaid ? 'unpaid' : 'unknown' } : {}),
    });
    const headers = { Accept: 'application/json' };
    if (authorized) {
      if (!this.#apiKey) return fail('forbidden', null, 'TELEGRAPH_API_KEY is required', true);
      headers.Authorization = `Bearer ${this.#apiKey}`;
    }

    let encodedBody;
    if (paid) {
      if (body.maxSpendUsd !== undefined && usdToUnits(body.maxSpendUsd) === null) {
        return fail('bad_request', null, 'maxSpendUsd must be a nonnegative USD amount in whole millionths', true);
      }
      headers['Content-Type'] = 'application/json';
      try {
        // The cap is enforced locally before sending; the backend rejects an unknown maxSpendUsd field.
        const { maxSpendUsd: _cap, ...wire } = body;
        encodedBody = JSON.stringify(wire);
      } catch (error) {
        return fail('bad_request', null, errorMessage(error, 'Could not encode request'), true);
      }
    }

    const fetchImpl = this.#fetch;
    const started = performance.now();
    for (let attempt = 0; ; attempt++) {
      const controller = new AbortController();
      let response;
      let timer;
      let timedOut = false;
      const deadline = new Promise((_, reject) => {
        timer = setTimeout(() => {
          timedOut = true;
          reject(new Error('Request timed out'));
          controller.abort();
        }, this.#timeoutMs);
      });
      const request = async () => {
        let url = `${base}${path}`;
        const requestOptions = {
          method: paid ? 'POST' : 'GET',
          headers,
          body: encodedBody,
          signal: controller.signal,
          redirect: 'manual',
        };
        for (let redirects = 0; ; redirects++) {
          response = undefined;
          response = await fetchImpl(url, requestOptions);
          if (paid || authorized || redirects >= maxPublicRedirects || !redirectStatuses.has(response.status)) break;
          const next = sameOriginRedirect(url, response.headers.get('Location'));
          if (!next) break;
          url = next;
        }
        if (!response.ok) {
          const text = typeof response.text === 'function' ? await response.text() : JSON.stringify(await response.json());
          let errorBody = null;
          try { errorBody = JSON.parse(text); } catch { errorBody = null; }
          const message = !text.trim() ? null
            : [errorBody?.message, errorBody?.error?.message, errorBody?.error, errorBody?.detail]
              .find((candidate) => typeof candidate === 'string' && candidate.trim()) ?? (errorBody ? null : text);
          // Measured on the testnet (2026-12-01): every 5xx that came back as a JSON error without a receipt or cost
          // ("upstream call failed", "upstream error 400", "no_compatible_miner") left the escrow's unbilled total
          // unchanged, while each receipt added exactly its 0.01 charge. Such a reply is treated as unpaid.
          const minerFailed = response.status >= 500 && errorBody !== null && typeof errorBody === 'object'
            && typeof errorBody.error === 'string' && !Object.hasOwn(errorBody, 'receipt')
            && !Object.hasOwn(errorBody, 'cost_usd');
          return fail(httpKind(response.status), response.status, message ?? `HTTP ${response.status}`,
            minerFailed ? true : undefined);
        }

        if (!paid) return this.#redact(await response.json());
        const { data, costSource } = await readPaidResponse(response);
        const evidence = {
          minerId: data?.miner_id, intent: data?.intent, signalHash: data?.signal_hash,
          payments: data?.fulfillment?.payments,
        };
        const cost = usdToUnits(data?.cost_usd);
        if (cost === null || jsonNumberUsdToUnits(costSource) !== cost) {
          const failure = fail('server', response.status, 'Paid response has an invalid cost_usd');
          return this.#redact({ ...failure, ...evidence,
            ...(Number.isFinite(data?.cost_usd) && data.cost_usd >= 0 ? { reportedCostUsd: data.cost_usd } : {}),
            ...(costSource && costSource.length <= 128 ? { reportedCostText: costSource } : {}),
          });
        }
        return this.#redact({
          ok: true,
          minerId: data.miner_id,
          intent: data.intent,
          result: data.result,
          resultShape: data.result_shape,
          fieldStatus: data.field_status ?? {},
          costUsd: data.cost_usd,
          signalHash: data.signal_hash,
          payments: data.fulfillment?.payments ?? [],
          status: response.status,
          latencyMs: Math.round(performance.now() - started),
          at: new Date().toISOString(),
        });
      };
      try {
        return await Promise.race([deadline, request()]);
      } catch (error) {
        const status = response?.status ?? null;
        if (response && !response.ok) {
          return fail(httpKind(status), status, `HTTP ${status}`);
        }
        if (timedOut || error?.name === 'TimeoutError') {
          return fail('timeout', status, 'Request timed out');
        }
        if (!paid && !response && attempt === 0) continue;
        const kind = response ? 'server' : 'network';
        return fail(kind, status, errorMessage(error, 'Request failed'));
      } finally {
        clearTimeout(timer);
      }
    }
  }
}
