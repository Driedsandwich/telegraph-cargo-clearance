/** @typedef {import('./telegraph.js').Telegraph} Telegraph */
/** @typedef {import('./telegraph.js').MinerId} MinerId */

function hashSeed(seed) {
  let hash = 2166136261;
  const text = String(seed);
  for (let index = 0; index < text.length; index++) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 16777619);
  }
  return hash >>> 0;
}

/**
 * Selects one miner outside the top n when the list has more than n entries.
 * @param {Pick<Telegraph, 'listMiners'>} telegraph
 * @param {string} intent
 * @param {number} [n]
 * @param {string | number} [seed]
 * @returns {Promise<MinerId[]>}
 */
export async function pickMiners(telegraph, intent, n = 3, seed = 0) {
  if (!Number.isInteger(n) || n < 0) throw new RangeError('n must be a nonnegative integer');
  if (n === 0) return [];

  const response = await telegraph.listMiners(intent);
  if ('ok' in response && response.ok === false) throw new Error(response.message);
  const { miners } = response;
  if (miners.length <= n) return miners.map(({ id }) => id);

  const selected = miners.slice(0, n - 1).map(({ id }) => id);
  selected.push(miners[n + hashSeed(seed) % (miners.length - n)].id);
  return selected;
}
