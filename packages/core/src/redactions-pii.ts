/**
 * Deterministic Personal Identifiable Information (PII) matchers for screen
 * recordings: email addresses, phone numbers, non-loopback IPv4 addresses,
 * OS home directory usernames, and Luhn-validated payment card numbers.
 *
 * Kept separate from `DEFAULT_SECRET_PATTERNS` so secret scanning stays
 * byte-identical by default while `--redact-pii` (or Screen Taste) opts in.
 */

export const DEFAULT_PII_PATTERNS: readonly RegExp[] = [
  // Email addresses (skip placeholder domains like example.com in post-check? No, standard email match).
  /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/,
  // International / North American phone numbers (requires separators so plain IDs/ports don't match).
  /(?<![\d.])(?:\+\d{1,3}[\s.-])?(?:\(\d{2,4}\)[\s.-]?|\d{3}[\s.-])\d{3}[\s.-]\d{4}(?![\d.])/,
  // IPv4 addresses excluding loopback (127.0.0.1) and unspecified (0.0.0.0).
  /\b(?!127\.0\.0\.1\b|0\.0\.0\.0\b)(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\b/,
  // macOS / Linux home directory usernames — group 1 blurs only the username segment.
  /(?:\/Users\/|\/home\/)([A-Za-z0-9._-]+)(?=\/|$)/,
  // Windows home directory usernames — group 1 blurs only the username segment.
  /[A-Za-z]:\\Users\\([A-Za-z0-9._-]+)(?=\\|$)/,
];

const CARD_CANDIDATE_RE = /(?<!\d)(?:\d[ -]?){13,19}(?!\d)/g;

export function passesLuhnCheck(digits: string): boolean {
  if (digits.length < 13 || digits.length > 19) return false;
  if (/^(\d)\1+$/.test(digits)) return false;
  let sum = 0;
  let doubleNext = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = digits.charCodeAt(i) - 48;
    if (n < 0 || n > 9) return false;
    if (doubleNext) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    doubleNext = !doubleNext;
  }
  return sum % 10 === 0;
}

export function looksLikeCreditCard(raw: string): boolean {
  const digits = raw.replace(/[ -]/g, "");
  return /^\d{13,19}$/.test(digits) && passesLuhnCheck(digits);
}

export function collectPiiCardSpans(lineText: string): Array<[number, number]> {
  const spans: Array<[number, number]> = [];
  for (const m of lineText.matchAll(CARD_CANDIDATE_RE)) {
    const raw = m[0].trim();
    if (!looksLikeCreditCard(raw)) continue;
    const start = (m.index ?? 0) + m[0].indexOf(raw);
    spans.push([start, start + raw.length]);
  }
  return spans;
}
