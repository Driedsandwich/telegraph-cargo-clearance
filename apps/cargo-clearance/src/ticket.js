import { containsPrivateText } from '../../../packages/core/src/private_text.js';

/**
 * @typedef {{
 *   commodity: string, tons: number, counterparty: string, vessel?: string,
 *   loadPort: string, dischargePort: string, laycanDate: string,
 *   buyPriceUsd: number, sellPriceUsd: number
 * }} Ticket
 */

const textFields = {
  commodity: 'Commodity',
  counterparty: 'Counterparty',
  vessel: 'Vessel',
  loadPort: 'Load port',
  dischargePort: 'Discharge port',
  laycanDate: 'Laycan date',
};

/** @param {unknown} input @returns {{ ticket: Ticket } | { error: string }} */
export function parseTicket(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { error: 'Send one cargo ticket as a JSON object.' };
  }
  const raw = /** @type {Record<string, unknown>} */ (input);
  for (const field of Object.keys(raw)) {
    if (!Object.hasOwn(textFields, field) && !['tons', 'buyPriceUsd', 'sellPriceUsd'].includes(field)) {
      return { error: 'The ticket contains an unsupported field.' };
    }
  }
  if (typeof raw.tons !== 'number' || !Number.isFinite(raw.tons) || raw.tons <= 0) {
    return { error: 'Tons must be a positive number.' };
  }
  for (const field of ['buyPriceUsd', 'sellPriceUsd']) {
    if (typeof raw[field] !== 'number' || !Number.isFinite(raw[field]) || raw[field] < 0) {
      return { error: 'Buy and sell prices must be nonnegative USD numbers.' };
    }
  }

  const ticket = /** @type {Ticket} */ ({
    tons: raw.tons, buyPriceUsd: raw.buyPriceUsd, sellPriceUsd: raw.sellPriceUsd,
  });
  const key = process.env.TELEGRAPH_API_KEY;
  for (const [field, label] of Object.entries(textFields)) {
    if (field === 'vessel' && !Object.hasOwn(raw, field)) continue;
    const value = raw[field];
    if (typeof value !== 'string' || /[\u0000-\u001f\u007f]/u.test(value)) {
      return { error: `${label} must be single-line text.` };
    }
    if (key && value.includes(key)) {
      return { error: 'The ticket contains a credential. Enter public cargo details only.' };
    }
    if (field !== 'laycanDate' && containsPrivateText(value)) {
      return { error: label + ' must omit email addresses, phone numbers, and credentials.' };
    }
    const text = field === 'laycanDate' ? value : value.trim();
    if (!text && field === 'vessel') continue;
    if (!text || [...value].length > 160) {
      return { error: `${label} must contain 1 to 160 characters.` };
    }
    ticket[field] = text;
  }

  const date = new Date(ticket.laycanDate);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ticket.laycanDate) || !Number.isFinite(date.getTime())
    || date.getUTCFullYear() < 1
    || date.toISOString().slice(0, 10) !== ticket.laycanDate) {
    return { error: 'Laycan date must be a calendar date in YYYY-MM-DD format.' };
  }
  return { ticket };
}
