const email = /[\p{L}\p{N}._%+!#$&'*/=?^{}|~-]+@(?:[\p{L}\p{N}-]+\.)+[\p{L}]{2,}/gu;
const phone = /(?<![\p{L}\p{N}])(?:\+?\d|\(\d{1,4}\))(?:[ .\t\p{Pd}]?(?:\d|\(\d{1,4}\)))*(?![\p{L}\p{N}])/gu;
const token = /(?:sk|pk|api|token|key|gh[pousr]|github_pat)[_-][a-z\d_-]{16,}|[a-z\d]{20,}/gi;
const mask = '[REDACTED]';

function redact(text) {
  return text.replace(email, mask).replace(phone, (match) => {
    const digits = match.replace(/\D/g, '').length;
    const isDate = /^\d{4}-\d{2}-\d{2}$/.test(match);
    return digits >= 7 && digits <= 15 && !isDate ? mask : match;
  }).replace(token, mask);
}

/** Mask common contact details and key-shaped text before displaying unstructured data. */
export function redactPrivateText(text) {
  const redacted = redact(text);
  const normalized = redacted.normalize('NFKC');
  const normalizedRedacted = redact(normalized);
  return normalizedRedacted === normalized ? redacted : normalizedRedacted;
}

export function containsPrivateText(text) {
  return redactPrivateText(text) !== text;
}
