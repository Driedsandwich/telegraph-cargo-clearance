import { usdToUnits } from '../../../packages/core/src/money.js';
import { containsPrivateText } from '../../../packages/core/src/private_text.js';
import { MACHINES } from './machines.js';

export class InputError extends Error {}

const scenarios = ['balanced', 'tight-budget', 'guardrails'];
const siteFields = {
  rover: ['origin', 'destination'],
  station: ['node_or_zone', 'interval_start'],
  drone: ['site'],
};

function shape(value, keys, path) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
      || Object.keys(value).length !== keys.length
      || keys.some((key) => !Object.hasOwn(value, key))) {
    throw new InputError(`${path} must contain exactly ${keys.join(', ')}.`);
  }
}

function money(value, path) {
  if (usdToUnits(value) === null || value > 1_000_000) {
    throw new InputError(`${path} must be between 0 and 1,000,000 USD with up to six decimal places.`);
  }
  return value;
}

function site(value, path) {
  if (typeof value !== 'string' || [...value].length > 160 || !value.trim() || /[\x00-\x1f\x7f]/u.test(value)) {
    throw new InputError(`${path} must be public text between 1 and 160 characters.`);
  }
  if (process.env.TELEGRAPH_API_KEY && value.includes(process.env.TELEGRAPH_API_KEY)) {
    throw new InputError('Run input must contain public site data only.');
  }
  if (path !== 'station.interval_start' && containsPrivateText(value)) {
    throw new InputError(path + ' must omit email addresses, phone numbers, and credentials.');
  }
  if (path.endsWith('.interval_start')
      && (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(value)
        || !Number.isFinite(Date.parse(value))
        || new Date(value).toISOString().replace('.000Z', 'Z') !== value)) {
    throw new InputError('station.interval_start must be a UTC timestamp such as 2026-07-15T17:00:00Z.');
  }
  return value;
}

/** Validate and rebuild the public run input before any IPC or ledger writes. @param {unknown} input */
export function validateInput(input) {
  shape(input, ['budgetUsd', 'scenario', 'machines'], 'Run input');
  if (!scenarios.includes(input.scenario)) throw new InputError('Choose a supported scenario.');
  const ids = Object.keys(MACHINES);
  shape(input.machines, ids, 'machines');
  const machines = Object.fromEntries(ids.map((id) => {
    const fields = siteFields[id];
    const machine = input.machines[id];
    shape(machine, ['quotaUsd', 'estimatedLossUsd', ...fields], id);
    return [id, {
      quotaUsd: money(machine.quotaUsd, `${id}.quotaUsd`),
      estimatedLossUsd: money(machine.estimatedLossUsd, `${id}.estimatedLossUsd`),
      ...Object.fromEntries(fields.map((field) => [field, site(machine[field], `${id}.${field}`)])),
    }];
  }));
  return { budgetUsd: money(input.budgetUsd, 'budgetUsd'), scenario: input.scenario, machines };
}
