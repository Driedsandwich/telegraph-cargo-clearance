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

/** Convert the original JSON number to millionths without floating-point rounding. */
export function jsonNumberUsdToUnits(text) {
  if (typeof text !== 'string') return null;
  const parsed = /^(-?)(0|[1-9]\d*)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/u.exec(text);
  if (!parsed) return null;
  const [, sign, whole, fraction = '', exponent = '0'] = parsed;
  const digits = (whole + fraction).replace(/^0+/u, '');
  if (!digits) return 0n;
  if (sign) return null;

  let end = digits.length;
  while (digits[end - 1] === '0') end--;
  const zeros = Number(exponent) - fraction.length + digits.length - end + 6;
  if (!Number.isSafeInteger(zeros) || zeros < 0 || end + zeros > maxUnits.toString().length) return null;
  const units = BigInt(digits.slice(0, end) + '0'.repeat(zeros));
  return units <= maxUnits ? units : null;
}

export function unitsToUsd(units) {
  return Number(units) / scale;
}
