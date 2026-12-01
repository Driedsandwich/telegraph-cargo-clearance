const scale = 1_000_000;
const maxUnits = BigInt(Number.MAX_SAFE_INTEGER);

/** Parse plain decimal USD without rounding to a smaller unit. */
export function decimalUsdToUnits(text) {
  if (!/^(?:\d+(?:\.\d{0,6})?|\.\d{1,6})$/u.test(text)) return null;
  const [whole, fraction = ''] = text.split('.');
  const units = BigInt(whole + fraction.padEnd(6, '0'));
  return units <= maxUnits ? units : null;
}

export function usdToUnits(amount) {
  return typeof amount === 'number' ? decimalUsdToUnits(String(amount)) : null;
}

export function unitsToUsd(units) {
  return Number(units) / scale;
}
