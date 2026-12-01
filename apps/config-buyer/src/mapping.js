/**
 * Resolve a bare answer first, then look for an unambiguous delimited mention.
 * Return the canonical allowlist member. Answer text is display data.
 * @param {unknown} answer
 * @param {string[]} candidates
 * @returns {string | null}
 */
export function mapAnswer(answer, candidates) {
  if (typeof answer !== 'string') return null;
  const exact = candidates.find((candidate) => candidate === answer.trim());
  if (exact !== undefined) return exact;

  const matches = candidates.filter((candidate) => {
    const escaped = candidate.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const end = "[\\s\u0060\"')\\]}]";
    const token = new RegExp(
      "(?:^|[\\s\u0060\"'(\\[{])" + escaped + "(?=$|" + end + "|[,.!?](?=$|" + end + "))",
      'u',
    );
    return token.test(answer);
  });
  return matches.length === 1 ? matches[0] : null;
}
