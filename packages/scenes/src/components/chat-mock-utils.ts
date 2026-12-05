/**
 * The comment-CTA keyword gets the reference's quote-and-caps treatment —
 * `"AGENTS"` — wherever it appears in a message. The producer only marks the
 * word (props.keyword); formatting lives here, never in LLM output
 * (FINDINGS §16). Quotes the LLM already added are absorbed, not doubled.
 */
export function applyCtaKeyword(text: string, keyword: string | undefined): string {
  if (!keyword) return text;
  const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return text.replace(new RegExp(`"?\\b${escaped}\\b"?`, "gi"), `"${keyword.toUpperCase()}"`);
}
