import { decimalUsdToUnits, unitsToUsd, usdToUnits } from './money.js';

/** @typedef {{ perRunUsd?: number, perCallUsd?: number, perDayUsd?: number }} Caps */
/** @typedef {Pick<Map<string, number | bigint>, 'get' | 'set'>} DaySpendStore */
/** @typedef {{ allowed: boolean, reason: 'invalid_estimate' | 'per_call' | 'per_run' | 'per_day' | 'charge_unknown' | 'provider_limit' | null }} Decision */
/** @typedef {{ day: string, bidUsd: number }} Reservation */

const defaultDaySpend = new Map();
const stores = new WeakMap();
const queues = new WeakMap();

/**
 * Serialize the spending decision and charge across cross-checks sharing a store.
 * @template T
 * @param {Budget} budget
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
  const units = usdToUnits(amount);
  if (units === null || (value == null && fromEnv && decimalUsdToUnits(fromEnv) !== units)) {
    throw new RangeError(`${envName} must be a nonnegative decimal USD amount with up to six decimal places in the supported range`);
  }
  return amount;
}

function utcDay() {
  return new Date().toISOString().slice(0, 10);
}

export function configuredBudgetCaps({ perRunUsd, perCallUsd, perDayUsd } = {}) {
  return {
    perRunUsd: cap(perRunUsd, 'BUDGET_PER_RUN_USD', 0.30),
    perCallUsd: cap(perCallUsd, 'BUDGET_PER_CALL_USD', 0.03),
    perDayUsd: cap(perDayUsd, 'BUDGET_PER_DAY_USD', 2),
  };
}

export class Budget {
  #store;
  #runSpend = 0n;
  #stopReason = null;
  #pendingChargeCount = 0;
  #reservedUnits = 0n;
  #perRunUnits;
  #perCallUnits;
  #perDayUnits;

  /** @param {Caps} [caps] @param {DaySpendStore} [daySpendStore] */
  constructor(caps, daySpendStore = defaultDaySpend) {
    const { perRunUsd, perCallUsd, perDayUsd } = configuredBudgetCaps(caps);
    this.#perRunUnits = usdToUnits(perRunUsd);
    this.#perCallUnits = usdToUnits(perCallUsd);
    this.#perDayUnits = usdToUnits(perDayUsd);
    this.#store = daySpendStore;
    stores.set(this, daySpendStore);
  }

  get stopReason() {
    return this.#stopReason;
  }

  get pendingCharges() {
    if (this.#pendingChargeCount === 0) return undefined;
    return { count: this.#pendingChargeCount, reservedUsd: unitsToUsd(this.#reservedUnits), reason: 'charge_unknown' };
  }

  get remainingRunUsd() {
    const remaining = this.#perRunUnits - this.#runSpend;
    return remaining > 0n ? unitsToUsd(remaining) : 0;
  }

  #dayUnits(day) {
    const amount = this.#store.get(day) ?? 0;
    const units = typeof amount === 'bigint' ? amount : usdToUnits(amount);
    if (units === null || units < 0n) throw new RangeError('Invalid daily spend');
    return units;
  }

  stopPurchases(reason) {
    this.#stopReason = reason;
  }

  /** @param {number} estimateUsd @returns {Decision} */
  canSpend(estimateUsd) {
    return this.#check(estimateUsd, utcDay());
  }

  #check(estimateUsd, day) {
    if (this.#stopReason) return { allowed: false, reason: this.#stopReason };
    const estimate = usdToUnits(estimateUsd);
    if (estimate === null) {
      return { allowed: false, reason: 'invalid_estimate' };
    }
    if (estimate > this.#perCallUnits) return { allowed: false, reason: 'per_call' };
    if (this.#runSpend + estimate > this.#perRunUnits) {
      return { allowed: false, reason: 'per_run' };
    }
    if (this.#dayUnits(day) + estimate > this.#perDayUnits) {
      return { allowed: false, reason: 'per_day' };
    }
    return { allowed: true, reason: null };
  }

  /** Reserve a bid for the duration of the shared budget lock. @param {number} bidUsd */
  reserve(bidUsd) {
    const day = utcDay();
    const decision = this.#check(bidUsd, day);
    return decision.allowed ? { ...decision, reservation: { day, bidUsd } } : decision;
  }

  /** @param {Reservation} reservation @param {number} [costUsd] */
  settle({ day, bidUsd }, costUsd) {
    if (costUsd === undefined) {
      this.#record(bidUsd, day);
      this.#reservedUnits += usdToUnits(bidUsd);
      this.#pendingChargeCount++;
      this.stopPurchases('charge_unknown');
      return 'charge_unknown';
    }
    const reason = this.#check(costUsd, day).reason
      ?? (usdToUnits(costUsd) > usdToUnits(bidUsd) ? 'provider_limit' : null);
    this.#record(costUsd, day);
    if (reason) this.stopPurchases('provider_limit');
    return reason;
  }

  /** @param {number} costUsd */
  record(costUsd) {
    this.#record(costUsd, utcDay());
  }

  #record(costUsd, day) {
    const cost = usdToUnits(costUsd);
    if (cost === null) {
      throw new RangeError('costUsd must be a nonnegative USD amount in whole millionths');
    }
    const total = this.#dayUnits(day) + cost;
    const totalUsd = unitsToUsd(total);
    this.#store.set(day, usdToUnits(totalUsd) === total ? totalUsd : total);
    this.#runSpend += cost;
  }
}
