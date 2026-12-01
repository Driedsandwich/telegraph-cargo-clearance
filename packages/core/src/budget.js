/** @typedef {{ perRunUsd?: number, perCallUsd?: number, perDayUsd?: number }} Caps */
/** @typedef {Pick<Map<string, number>, 'get' | 'set'>} DaySpendStore */
/** @typedef {{ allowed: boolean, reason: 'invalid_estimate' | 'per_call' | 'per_run' | 'per_day' | null }} Decision */

const defaultDaySpend = new Map();
const stores = new WeakMap();
const queues = new WeakMap();

/**
 * Serialize the spending decision and charge across cross-checks sharing a store.
 * @template T
 * @param {Pick<Budget, 'canSpend' | 'record'>} budget
 * @param {() => Promise<T>} operation
 * @returns {Promise<T>}
 */
export function withBudgetLock(budget, operation) {
  const scope = stores.get(budget) ?? budget;
  const previous = queues.get(scope) ?? Promise.resolve();
  const pending = previous.then(operation);
  queues.set(scope, pending.catch(() => {}));
  return pending;
}

function cap(value, envName, fallback) {
  const fromEnv = process.env[envName]?.trim();
  const amount = value ?? (fromEnv ? Number(fromEnv) : fallback);
  if (!Number.isFinite(amount) || amount < 0) {
    throw new RangeError(`${envName} must be a finite, nonnegative number`);
  }
  return amount;
}

function utcDay() {
  return new Date().toISOString().slice(0, 10);
}

function addUsd(left, right) {
  // Remove floating-point noise when adding decimal USD amounts.
  return Number((left + right).toPrecision(15));
}

export class Budget {
  #store;
  #runSpend = 0;
  #perRunUsd;
  #perCallUsd;
  #perDayUsd;

  /** @param {Caps} [caps] @param {DaySpendStore} [daySpendStore] */
  constructor({ perRunUsd, perCallUsd, perDayUsd } = {}, daySpendStore = defaultDaySpend) {
    this.#perRunUsd = cap(perRunUsd, 'BUDGET_PER_RUN_USD', 0.30);
    this.#perCallUsd = cap(perCallUsd, 'BUDGET_PER_CALL_USD', 0.03);
    this.#perDayUsd = cap(perDayUsd, 'BUDGET_PER_DAY_USD', 2.00);
    this.#store = daySpendStore;
    stores.set(this, daySpendStore);
  }

  /** @param {number} estimateUsd @returns {Decision} */
  canSpend(estimateUsd) {
    if (!Number.isFinite(estimateUsd) || estimateUsd < 0) {
      return { allowed: false, reason: 'invalid_estimate' };
    }
    if (estimateUsd > this.#perCallUsd) return { allowed: false, reason: 'per_call' };
    if (addUsd(this.#runSpend, estimateUsd) > this.#perRunUsd) {
      return { allowed: false, reason: 'per_run' };
    }
    if (addUsd(this.#store.get(utcDay()) ?? 0, estimateUsd) > this.#perDayUsd) {
      return { allowed: false, reason: 'per_day' };
    }
    return { allowed: true, reason: null };
  }

  /** @param {number} costUsd */
  record(costUsd) {
    if (!Number.isFinite(costUsd) || costUsd < 0) {
      throw new RangeError('costUsd must be a finite, nonnegative number');
    }
    const day = utcDay();
    this.#store.set(day, addUsd(this.#store.get(day) ?? 0, costUsd));
    this.#runSpend = addUsd(this.#runSpend, costUsd);
  }
}
