import { analyze } from "../src/analyze";
import type { Analysis, Span, Transcript, Word } from "../src/schema";

export function speak(
  text: string,
  gaps: Record<number, number> = {},
): { transcript: Transcript; analysis: Analysis; duration: number } {
  const raw = text.split(/\s+/);
  const words: Word[] = [];
  const silences: Span[] = [];
  let t = 0;
  for (let i = 0; i < raw.length; i++) {
    const start = t;
    const end = t + 0.4;
    words.push({ text: raw[i]!, start, end });
    const gap = gaps[i] ?? 0.1;
    if (gap > 0.05) silences.push({ start: end, end: end + gap });
    t = end + gap;
  }
  const transcript: Transcript = { language: "en", words };
  const duration = Math.max(t, words[words.length - 1]!.end + 0.5);
  const analysis = analyze(transcript, silences, duration);
  return { transcript, analysis, duration };
}

export function wordsIn(t: Transcript, start: number, end: number): string {
  return t.words
    .slice(start, end + 1)
    .map((w) => w.text)
    .join(" ");
}
