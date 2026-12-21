import { z } from "zod/v4";
import type { Transcript, Word } from "./schema";
import { mapFromKeptSpans, type KeptSpan, type TimeMap } from "./timemap";

export const CAPTION_THEME_IDS = [
  "default",
  "founder",
  "punch",
  "boxed",
  "minimal",
  "creator",
] as const;

export const CaptionThemeIdSchema = z.enum(CAPTION_THEME_IDS);
export type CaptionThemeId = z.infer<typeof CaptionThemeIdSchema>;

export const CaptionPhraseRoleSchema = z.enum(["hook", "body", "impact"]);
export type CaptionPhraseRole = z.infer<typeof CaptionPhraseRoleSchema>;

export const CaptionChoreographyWordSchema = z.object({
  /** Emphasis font-size multiplier, clamped to [1.0, 1.4]. Omit when 1.0. */
  emphasisScale: z.number().min(1).max(1.4).optional(),
});

export const CaptionChoreographyPhraseSchema = z.object({
  /** Source timestamp (srcStart) of the first word in this semantic phrase. */
  startSrcSec: z.number().finite().nonnegative(),
  /** Source timestamp (srcStart) of the last word in this semantic phrase. */
  endSrcSec: z.number().finite().nonnegative(),
  /** Semantic staging role; defaults to "body". */
  role: CaptionPhraseRoleSchema.optional(),
});

export const CaptionChoreographySchema = z.object({
  phrases: z.array(CaptionChoreographyPhraseSchema),
  /** Keyed by captionKeyFor(w.srcStart) ("w<ms>"), matching OverrideDoc.captions. */
  words: z.record(z.string(), CaptionChoreographyWordSchema).default({}),
});
export type CaptionChoreography = z.infer<typeof CaptionChoreographySchema>;

/**
 * Canonical source-timestamp key for a caption word ("w<ms>").
 * Defined in captions.ts and re-exported by overrides-captions-keys.ts so both
 * modules share one implementation without a circular dependency.
 */
export function captionKeyFor(srcStart: number): string {
  if (!Number.isFinite(srcStart)) {
    throw new Error(
      `captionKeyFor: caption words need a finite srcStart (§137), got ${String(srcStart)} — ` +
        `run backfillSrcStart on lines read from a pre-§137 render-props.json`,
    );
  }
  return `w${Math.round(srcStart * 1000)}`;
}

/**
 * Caption *timing* lives in OUTPUT time: `start`/`end` are what the renderer
 * draws against and they know nothing about cuts. `srcStart` is the deliberate
 * exception (§137) — it is SOURCE time, carried so a re-cut cannot move it.
 * Never read it as an output instant.
 */
export interface CaptionWord {
  text: string;
  start: number;
  end: number;
  /**
   * The word's start in SOURCE seconds (§137). `start`/`end` above are OUTPUT
   * times and a re-cut moves them; this does not, which is what lets a caption
   * edit survive one. The field the edit layer keys on — see
   * `captionKeyFor` above.
   */
  srcStart: number;
  /** Per-word font-size multiplier from AI choreography (1.0..1.4). */
  emphasisScale?: number;
}

export interface CaptionLine {
  words: CaptionWord[];
  start: number;
  end: number;
  /** Semantic role from AI choreography; absent on unchoreographed lines. */
  role?: CaptionPhraseRole;
}

/**
 * Fill in `srcStart` for caption lines read back from a `render-props.json`
 * written before the field existed (§137).
 */
export function backfillSrcStart(
  lines: readonly CaptionLine[],
  spans: readonly KeptSpan[],
): CaptionLine[] {
  /** The shape a legacy file actually holds, versus the one the type promises. */
  type LegacyWord = Omit<CaptionWord, "srcStart"> & { srcStart?: number };
  const legacy = (line: CaptionLine) => line.words as readonly LegacyWord[];
  if (lines.every((l) => legacy(l).every((w) => w.srcStart !== undefined))) return [...lines];
  const map = mapFromKeptSpans(spans);
  return lines.map((line) => ({
    ...line,
    words: legacy(line).map((w) =>
      w.srcStart === undefined ? { ...w, srcStart: map.toSource(w.start) } : (w as CaptionWord),
    ),
  }));
}

/**
 * Per-LINE direction from the text itself — the first-strong-character
 * heuristic (Unicode UAX #9 rules P2/P3), not the transcript's language code.
 */
const STRONG_RTL =
  /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}]/u;
const STRONG_LTR = /\p{L}/u;

export function lineDirection(text: string): "rtl" | "ltr" {
  for (const ch of text) {
    if (STRONG_RTL.test(ch)) return "rtl";
    if (STRONG_LTR.test(ch)) return "ltr";
  }
  return "ltr";
}

export const NASTALIQ_FONT_NAME = "Noto Nastaliq Urdu";
export const NASTALIQ_FONT_REL = "fonts/NotoNastaliqUrdu-Bold.ttf";

export function captionsNeedNastaliq(lines: readonly CaptionLine[]): boolean {
  return lines.some((l) => lineDirection(l.words.map((w) => w.text).join(" ")) === "rtl");
}

export interface CaptionOptions {
  maxWordsPerLine?: number;
  maxLineDuration?: number;
  /** A speech gap longer than this starts a fresh line. */
  maxGap?: number;
  /** How long a line lingers after its last word (clamped to the next line). */
  hold?: number;
  /** Output times a line must not span — scene-cue starts/ends. */
  breakpoints?: number[];
  /**
   * Source-clock DISPLAY times per `transcript.words` index, from the
   * post-cut retime pass (caption-retime.ts). `srcStart` stays the transcript's stamp.
   */
  displayTimes?: ReadonlyMap<number, { start: number; end: number }>;
  /**
   * `transcript.words` indices the retime pass found the cut does not leave audible.
   */
  hiddenWords?: ReadonlySet<number>;
  /**
   * Words not in the transcript, each shown after `transcript.words[after]`, SOURCE clock.
   */
  addedWords?: readonly { after: number; text: string; start: number; end: number }[];
  /** Optional source-anchored AI choreography (phrase boundaries + word emphasis). */
  choreography?: CaptionChoreography;
  /** Safety word ceiling per choreographed phrase (defaults to 5 portrait, 8 landscape). */
  maxChoreographedWords?: number;
  /** Safety duration ceiling per choreographed phrase in seconds (defaults to 2.2s portrait, 3.2s landscape). */
  maxChoreographedDuration?: number;
}

export const MAX_CAPTION_WORD_LEAD_SEC = 1.5;
export const MIN_CAPTION_LINE_DWELL_SEC = 0.7;

export function enforceLineDwell(
  lines: readonly CaptionLine[],
  opts: { breakpoints?: readonly number[]; maxEnd?: number } = {},
): CaptionLine[] {
  const breakpoints = [...(opts.breakpoints ?? [])].toSorted((a, b) => a - b);
  return lines.map((line, i) => {
    if (line.end - line.start >= MIN_CAPTION_LINE_DWELL_SEC) return line;
    let end = line.start + MIN_CAPTION_LINE_DWELL_SEC;
    const next = lines[i + 1];
    if (next) end = Math.min(end, next.start);
    const boundary = breakpoints.find((b) => b > line.start + 1e-6);
    if (boundary !== undefined) end = Math.min(end, boundary);
    if (opts.maxEnd !== undefined) end = Math.min(end, opts.maxEnd);
    if (end <= line.end) return line;
    return { ...line, end };
  });
}

export function captionPackingFor(landscape: boolean): {
  maxWordsPerLine: number;
  maxLineDuration: number;
  maxChoreographedWords: number;
  maxChoreographedDuration: number;
} {
  return landscape
    ? {
        maxWordsPerLine: 6,
        maxLineDuration: 2.4,
        maxChoreographedWords: 8,
        maxChoreographedDuration: 3.2,
      }
    : {
        maxWordsPerLine: 3,
        maxLineDuration: 1.2,
        maxChoreographedWords: 5,
        maxChoreographedDuration: 2.2,
      };
}

function phraseIndexForWord(
  srcStart: number,
  phrases: readonly { startSrcSec: number; endSrcSec: number }[],
): number {
  for (let i = 0; i < phrases.length; i++) {
    const p = phrases[i]!;
    if (srcStart >= p.startSrcSec - 1e-6 && srcStart <= p.endSrcSec + 1e-6) {
      return i;
    }
  }
  return -1;
}

function groupAddedWords(
  addedWords: CaptionOptions["addedWords"],
): Map<number, Array<{ text: string; start: number; end: number }>> {
  const addedAfter = new Map<number, Array<{ text: string; start: number; end: number }>>();
  for (const a of addedWords ?? []) {
    const list = addedAfter.get(a.after) ?? [];
    list.push(a);
    addedAfter.set(a.after, list);
  }
  return addedAfter;
}

function mapSingleTranscriptWord(
  w: Word,
  shown: { start: number; end: number } | undefined,
  map: TimeMap,
  choreoWords: CaptionChoreography["words"] | undefined,
): CaptionWord | null {
  const m = map.mapWord(shown !== undefined ? { ...w, ...shown } : w);
  if (!m) return null;
  const start = Math.max(m.start, m.end - MAX_CAPTION_WORD_LEAD_SEC);
  const scale = choreoWords?.[captionKeyFor(w.start)]?.emphasisScale;
  return {
    text: w.text,
    start,
    end: m.end,
    srcStart: w.start,
    ...(scale !== undefined && scale > 1 ? { emphasisScale: scale } : {}),
  };
}

function mapCaptionWords(
  transcript: Transcript,
  map: TimeMap,
  opts: CaptionOptions,
): CaptionWord[] {
  const mapped: CaptionWord[] = [];
  const addedAfter = groupAddedWords(opts.addedWords);
  const choreoWords = opts.choreography?.words;
  const pushAdded = (i: number): void => {
    for (const a of addedAfter.get(i) ?? []) {
      const m = map.mapWord({ text: a.text, start: a.start, end: a.end });
      if (m) mapped.push({ text: a.text, start: m.start, end: m.end, srcStart: a.start });
    }
  };
  for (const [i, w] of transcript.words.entries()) {
    if (!opts.hiddenWords?.has(i)) {
      const mappedWord = mapSingleTranscriptWord(w, opts.displayTimes?.get(i), map, choreoWords);
      if (mappedWord) mapped.push(mappedWord);
    }
    pushAdded(i);
  }
  return mapped;
}

interface PackLimits {
  maxWords: number;
  maxDur: number;
  maxGap: number;
}

function crossesBreakpoint(
  current: readonly CaptionWord[],
  w: CaptionWord,
  breakpoints: readonly number[],
): boolean {
  if (current.length === 0) return false;
  const lineStart = current[0]!.start;
  return breakpoints.some((b) => b > lineStart + 1e-6 && b <= w.start + 1e-6);
}

function shouldBreakLine(
  current: readonly CaptionWord[],
  w: CaptionWord,
  breakpoints: readonly number[],
  limits: PackLimits,
): boolean {
  if (current.length === 0) return false;
  const lineStart = current[0]!.start;
  const prevEnd = current[current.length - 1]!.end;
  if (current.length >= limits.maxWords || w.end - lineStart > limits.maxDur) return true;
  if (w.start - prevEnd > limits.maxGap) return true;
  return crossesBreakpoint(current, w, breakpoints);
}

function packStandardLines(
  mapped: readonly CaptionWord[],
  breakpoints: readonly number[],
  limits: PackLimits,
): CaptionLine[] {
  const lines: CaptionLine[] = [];
  let current: CaptionWord[] = [];
  const flush = () => {
    if (current.length === 0) return;
    lines.push({ words: current, start: current[0]!.start, end: current[current.length - 1]!.end });
    current = [];
  };
  for (const w of mapped) {
    if (shouldBreakLine(current, w, breakpoints, limits)) flush();
    current.push(w);
  }
  flush();
  return lines;
}

interface PendingChoreoLine {
  words: CaptionWord[];
  start: number;
  end: number;
  phraseIdx: number;
  splitByBreakpoint: boolean;
}

function activeLimitsForPhrase(
  phraseIdx: number,
  limits: PackLimits & { maxChoreoWords: number; maxChoreoDur: number },
): PackLimits {
  if (phraseIdx < 0) return limits;
  return { maxWords: limits.maxChoreoWords, maxDur: limits.maxChoreoDur, maxGap: limits.maxGap };
}

function collectChoreoPendingLines(
  mapped: readonly CaptionWord[],
  choreography: CaptionChoreography,
  breakpoints: readonly number[],
  limits: PackLimits & { maxChoreoWords: number; maxChoreoDur: number },
): PendingChoreoLine[] {
  const pending: PendingChoreoLine[] = [];
  let current: CaptionWord[] = [];
  let currentPhraseIdx = -1;
  let currentSplitByBreakpoint = false;

  const flush = (splitByBreakpoint: boolean) => {
    if (current.length === 0) return;
    pending.push({
      words: current,
      start: current[0]!.start,
      end: current[current.length - 1]!.end,
      phraseIdx: currentPhraseIdx,
      splitByBreakpoint: currentSplitByBreakpoint || splitByBreakpoint,
    });
    current = [];
    currentSplitByBreakpoint = splitByBreakpoint;
  };

  for (const w of mapped) {
    const nextPhraseIdx = phraseIndexForWord(w.srcStart, choreography.phrases);
    const phraseChanged = current.length > 0 && currentPhraseIdx !== nextPhraseIdx;
    const activeLimits = activeLimitsForPhrase(currentPhraseIdx, limits);
    if (phraseChanged || shouldBreakLine(current, w, breakpoints, activeLimits)) {
      const crossed = !phraseChanged && crossesBreakpoint(current, w, breakpoints);
      flush(crossed);
      if (phraseChanged) currentSplitByBreakpoint = false;
    }
    if (current.length === 0) currentPhraseIdx = nextPhraseIdx;
    current.push(w);
  }
  flush(false);
  return pending;
}

function assignChoreoRoles(
  pending: readonly PendingChoreoLine[],
  choreography: CaptionChoreography,
): CaptionLine[] {
  const phraseLineCounts = new Map<number, number>();
  const phraseBreakpointSplit = new Set<number>();
  for (const p of pending) {
    if (p.phraseIdx < 0) continue;
    phraseLineCounts.set(p.phraseIdx, (phraseLineCounts.get(p.phraseIdx) ?? 0) + 1);
    if (p.splitByBreakpoint) phraseBreakpointSplit.add(p.phraseIdx);
  }

  const seenHookPhrase = new Set<number>();
  const resolveRole = (phraseIdx: number): CaptionPhraseRole | undefined => {
    if (phraseIdx < 0 || phraseBreakpointSplit.has(phraseIdx)) return undefined;
    const phraseRole = choreography.phrases[phraseIdx]?.role;
    if (phraseRole === "hook" && !seenHookPhrase.has(phraseIdx)) {
      seenHookPhrase.add(phraseIdx);
      return "hook";
    }
    if (phraseRole === "impact" && phraseLineCounts.get(phraseIdx) === 1) {
      return "impact";
    }
    return undefined;
  };
  return pending.map((p) => {
    const role = resolveRole(p.phraseIdx);
    return { words: p.words, start: p.start, end: p.end, ...(role ? { role } : {}) };
  });
}

function extendLineHolds(
  lines: CaptionLine[],
  breakpoints: readonly number[],
  hold: number,
  outputDuration: number,
): void {
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const next = lines[i + 1];
    const lastWordEnd = line.words[line.words.length - 1]!.end;
    const boundary = breakpoints.find((b) => b > line.start + 1e-6);
    let end = line.end + hold;
    if (next) end = Math.min(end, next.start);
    if (boundary !== undefined) end = Math.min(end, boundary);
    line.end = Math.min(Math.max(end, lastWordEnd), outputDuration);
  }
}

export function buildCaptionLines(
  transcript: Transcript,
  map: TimeMap,
  opts: CaptionOptions = {},
): CaptionLine[] {
  const maxWords = opts.maxWordsPerLine ?? 3;
  const limits: PackLimits = {
    maxWords,
    maxDur: opts.maxLineDuration ?? 1.2,
    maxGap: opts.maxGap ?? 0.6,
  };
  const hold = opts.hold ?? 0.35;
  const breakpoints = [...(opts.breakpoints ?? [])].toSorted((a, b) => a - b);
  const mapped = mapCaptionWords(transcript, map, opts);

  const lines = opts.choreography
    ? assignChoreoRoles(
        collectChoreoPendingLines(mapped, opts.choreography, breakpoints, {
          ...limits,
          maxChoreoWords: opts.maxChoreographedWords ?? (maxWords >= 6 ? 8 : 5),
          maxChoreoDur: opts.maxChoreographedDuration ?? (maxWords >= 6 ? 3.2 : 2.2),
        }),
        opts.choreography,
      )
    : packStandardLines(mapped, breakpoints, limits);

  extendLineHolds(lines, breakpoints, hold, map.outputDuration);
  return enforceLineDwell(lines, { breakpoints, maxEnd: map.outputDuration });
}
