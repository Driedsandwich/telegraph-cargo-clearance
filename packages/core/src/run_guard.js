import { createHash, timingSafeEqual } from 'node:crypto';

/** @param {string | string[] | undefined} provided */
export function matchesRunToken(provided) {
  const expected = process.env.RUN_TOKEN;
  if (expected === undefined) return true;
  if (!expected || typeof provided !== 'string') return false;
  const digest = (value) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(provided), digest(expected));
}
