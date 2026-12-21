import { z } from "zod/v4";
import type { OcrFrameObservation } from "../redact-detect";
import {
  clampRedactionRect,
  coalesceKeyframeRedactions,
  matchSecretTokens,
  type OcrWord,
  type Redaction,
  type RedactionRect,
  type RedactionStyle,
} from "../redactions";
import type { Transcript } from "../schema";
import {
  DEFAULT_HIGHLIGHT_COLOR,
  DEFAULT_SCREEN_EASE_SEC,
  DEFAULT_SCREEN_ZOOM_SCALE,
  HighlightStyleSchema,
  ScreenFocusKindSchema,
  type ScreenFocusCue,
} from "../screen-focus";
import type { LlmProvider } from "./provider";

/**
 * Bump whenever the Screen Taste Director prompt changes what it asks for
 * so cached plans never survive a prompt contract change.
 */
export const SCREEN_TASTE_PROMPT_VERSION = "v1";

const MAX_DIGEST_FRAMES = 40;
const MAX_LINES_PER_FRAME = 14;
const MAX_FOCUS_CUES = 16;
const MAX_PII_TERMS = 20;
const FOCUS_PAD_FRAC = 0.03;

export interface ScreenDigestLine {
  text: string;
  rect: RedactionRect;
}

export interface ScreenDigestEntry {
  tSec: number;
  lines: ScreenDigestLine[];
  spoken: string;
}

const RawRectSchema = z.object({
  x: z.number().finite().min(0).max(1),
  y: z.number().finite().min(0).max(1),
  w: z.number().finite().min(0.02).max(1),
  h: z.number().finite().min(0.02).max(1),
});

const RawFocusProposalSchema = z.object({
  srcStart: z.number().finite().nonnegative(),
  srcEnd: z.number().finite().nonnegative(),
  kind: ScreenFocusKindSchema.default("zoom+highlight"),
  highlightStyle: HighlightStyleSchema.default("spotlight"),
  zoomScale: z.number().finite().min(1).max(2.5).optional(),
  targetText: z.string().max(120).optional(),
  rect: RawRectSchema.optional(),
  reason: z.string().max(160),
});

const RawPiiProposalSchema = z.object({
  text: z.string().min(2).max(120),
  reason: z.string().max(120),
});

export const ScreenTasteOutputSchema = z.object({
  focusCues: z.array(RawFocusProposalSchema).max(MAX_FOCUS_CUES).default([]),
  piiTerms: z.array(RawPiiProposalSchema).max(MAX_PII_TERMS).default([]),
});

export type ScreenTasteOutput = z.infer<typeof ScreenTasteOutputSchema>;

export interface PlanScreenTasteArgs {
  transcript: Transcript;
  frames: readonly OcrFrameObservation[];
  sourceDurationSec: number;
  provider: LlmProvider;
  instructions?: string;
  intent?: string;
  redactionStyle?: RedactionStyle;
  highlightColor?: string;
}

export interface PlanScreenTasteResult {
  focusCues: ScreenFocusCue[];
  piiRedactions: Redaction[];
  piiTerms: string[];
  digestFrames: number;
}

function groupFrameWordsIntoLines(words: readonly OcrWord[]): ScreenDigestLine[] {
  if (words.length === 0) return [];
  const sorted = [...words].toSorted((a, b) => a.y - b.y || a.x - b.x);
  const groups: OcrWord[][] = [];

  for (const w of sorted) {
    const last = groups[groups.length - 1];
    if (last && Math.abs(w.y - last[0]!.y) <= Math.max(0.02, last[0]!.h * 0.75)) {
      last.push(w);
    } else {
      groups.push([w]);
    }
  }

  return groups
    .map((group) => {
      group.sort((a, b) => a.x - b.x);
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const w of group) {
        minX = Math.min(minX, w.x);
        minY = Math.min(minY, w.y);
        maxX = Math.max(maxX, w.x + w.w);
        maxY = Math.max(maxY, w.y + w.h);
      }
      const text = group
        .map((w) => w.text.trim())
        .filter(Boolean)
        .join(" ");
      return {
        text,
        rect: clampRedactionRect({
          x: minX,
          y: minY,
          w: maxX - minX,
          h: maxY - minY,
        }),
      };
    })
    .filter((line) => line.text.length > 0)
    .slice(0, MAX_LINES_PER_FRAME);
}

function spokenWindowText(transcript: Transcript, fromSec: number, toSec: number): string {
  const words = transcript.words.filter((w) => w.end >= fromSec && w.start <= toSec);
  return words
    .map((w) => w.text)
    .join(" ")
    .trim();
}

function frameSignatureText(lines: readonly ScreenDigestLine[]): string {
  return lines
    .slice(0, 6)
    .map((l) => l.text.toLowerCase())
    .join("|");
}

/**
 * Build a compact, spatially grounded digest pairing sampled OCR keyframes
 * with the spoken transcript around each frame. Consecutive identical screens
 * are deduplicated so long static intervals don't waste context tokens.
 */
export function buildScreenTimelineDigest(
  frames: readonly OcrFrameObservation[],
  transcript: Transcript,
  maxFrames: number = MAX_DIGEST_FRAMES,
): ScreenDigestEntry[] {
  const sorted = [...frames].toSorted((a, b) => a.tSec - b.tSec);
  const rawEntries: ScreenDigestEntry[] = [];
  let prevSig = "";

  for (let i = 0; i < sorted.length; i++) {
    const frame = sorted[i]!;
    const lines = groupFrameWordsIntoLines(frame.words);
    if (lines.length === 0) continue;
    const sig = frameSignatureText(lines);
    if (sig === prevSig && i < sorted.length - 1) continue;
    prevSig = sig;
    const nextT = i + 1 < sorted.length ? sorted[i + 1]!.tSec : frame.tSec + 4;
    const spoken = spokenWindowText(
      transcript,
      Math.max(0, frame.tSec - 1),
      Math.min(frame.tSec + 6, nextT),
    );
    rawEntries.push({ tSec: frame.tSec, lines, spoken });
  }

  if (rawEntries.length <= maxFrames) return rawEntries;
  const step = rawEntries.length / maxFrames;
  const sampled: ScreenDigestEntry[] = [];
  for (let i = 0; i < maxFrames; i++) {
    sampled.push(rawEntries[Math.floor(i * step)]!);
  }
  return sampled;
}

function padRect(rect: RedactionRect, pad: number): RedactionRect {
  return clampRedactionRect({
    x: rect.x - pad,
    y: rect.y - pad,
    w: rect.w + pad * 2,
    h: rect.h + pad * 2,
  });
}

function locateTargetTextRect(
  frames: readonly OcrFrameObservation[],
  targetText: string,
  srcStart: number,
  srcEnd: number,
): RedactionRect | null {
  const needle = targetText.trim().toLowerCase();
  if (needle.length < 2) return null;

  const candidates = frames.filter((f) => f.tSec >= srcStart - 1.5 && f.tSec <= srcEnd + 1.5);
  const searchPool = candidates.length > 0 ? candidates : frames;

  for (const frame of searchPool) {
    const lines = groupFrameWordsIntoLines(frame.words);
    for (const line of lines) {
      if (line.text.toLowerCase().includes(needle)) {
        return padRect(line.rect, FOCUS_PAD_FRAC);
      }
    }
  }
  return null;
}

function formatDigestForPrompt(digest: readonly ScreenDigestEntry[]): string {
  return digest
    .map((entry) => {
      const linesStr = entry.lines
        .map((l) => {
          const r = l.rect;
          return `  [${r.x.toFixed(2)},${r.y.toFixed(2)},${r.w.toFixed(2)},${r.h.toFixed(2)}] ${l.text}`;
        })
        .join("\n");
      return `@${entry.tSec.toFixed(1)}s | speech: "${entry.spoken}"\n${linesStr}`;
    })
    .join("\n\n");
}

function buildScreenTasteSystemPrompt(instructions?: string): string {
  const base =
    "You are a senior technical video editor directing a screen recording.\n" +
    "You receive sampled screen OCR lines with normalized bounding boxes [x,y,w,h] (0..1) paired with what the speaker says.\n" +
    "Decide TWO things with restraint and taste:\n" +
    "1. focusCues: Moments where zooming in (zoom), spotlighting/boxing (highlight), or both (zoom+highlight) makes a specific code line, terminal command, UI control, or metric clearly readable. Prefer citing the exact on-screen `targetText` so the renderer snaps to the exact pixels. Keep cues 1.5–8s long, non-overlapping, and selective (only the genuinely important moments — never zoom constantly).\n" +
    "2. piiTerms: Contextual personal identifiable data visible on screen that regex might miss (personal names, private emails/handles, internal domains, client names, private repo paths). Return the EXACT verbatim substring from the OCR lines so it can be pixel-blurred. Return [] if none.";

  if (!instructions || instructions.trim().length === 0) return base;
  return `${base}\n\nCreator taste instructions (follow these closely):\n${instructions.trim()}`;
}

function groundSingleFocusProposal(
  item: ScreenTasteOutput["focusCues"][number],
  index: number,
  color: string,
  args: PlanScreenTasteArgs,
): ScreenFocusCue | null {
  const srcStart = Math.max(0, Math.min(args.sourceDurationSec, item.srcStart));
  const srcEnd = Math.max(0, Math.min(args.sourceDurationSec, item.srcEnd));
  if (srcEnd - srcStart < 0.4) return null;
  const fromText = item.targetText
    ? locateTargetTextRect(args.frames, item.targetText, srcStart, srcEnd)
    : null;
  const groundedRect = fromText ?? (item.rect ? clampRedactionRect(item.rect) : null);
  if (!groundedRect) return null;
  return {
    id: `focus-auto-${index + 1}`,
    srcStart,
    srcEnd,
    rect: groundedRect,
    kind: item.kind,
    zoomScale: item.zoomScale ?? DEFAULT_SCREEN_ZOOM_SCALE,
    highlightStyle: item.highlightStyle,
    color,
    easeSec: DEFAULT_SCREEN_EASE_SEC,
    reason: item.reason,
    source: "auto",
  };
}

function groundFocusProposals(
  proposals: ScreenTasteOutput["focusCues"],
  args: PlanScreenTasteArgs,
): ScreenFocusCue[] {
  const color = args.highlightColor ?? DEFAULT_HIGHLIGHT_COLOR;
  const out: ScreenFocusCue[] = [];
  for (let i = 0; i < proposals.length; i++) {
    const cue = groundSingleFocusProposal(proposals[i]!, i, color, args);
    if (cue) out.push(cue);
  }
  return out;
}

function groundPiiTerms(piiTerms: readonly string[], args: PlanScreenTasteArgs): Redaction[] {
  if (piiTerms.length === 0) return [];
  const style = args.redactionStyle ?? "blur";
  const detected = args.frames.map((frame) => ({
    tSec: frame.tSec,
    rects: matchSecretTokens(frame.words, {
      includeDefaults: false,
      includePii: false,
      texts: piiTerms,
    }),
    style,
  }));
  return coalesceKeyframeRedactions(detected, args.sourceDurationSec).map((r, i) => ({
    ...r,
    id: `redact-pii-llm-${i + 1}`,
    label: "pii",
    source: "auto",
  }));
}

export async function planScreenTaste(args: PlanScreenTasteArgs): Promise<PlanScreenTasteResult> {
  const digest = buildScreenTimelineDigest(args.frames, args.transcript);
  if (digest.length === 0) {
    return { focusCues: [], piiRedactions: [], piiTerms: [], digestFrames: 0 };
  }

  const system = buildScreenTasteSystemPrompt(args.instructions);
  const userParts = [
    `Source duration: ${args.sourceDurationSec.toFixed(1)}s.`,
    ...(args.intent ? [`Video intent: ${args.intent}`] : []),
    "Screen timeline digest:",
    formatDigestForPrompt(digest),
  ];

  const raw = await args.provider.complete({
    system,
    user: userParts.join("\n\n"),
    schema: ScreenTasteOutputSchema,
    schemaName: "ScreenTasteOutput",
    tier: "editorial",
  });

  const focusCues = groundFocusProposals(raw.focusCues, args);
  const piiTerms = [
    ...new Set(raw.piiTerms.map((p) => p.text.trim()).filter((t) => t.length >= 2)),
  ];
  const piiRedactions = groundPiiTerms(piiTerms, args);

  return {
    focusCues,
    piiRedactions,
    piiTerms,
    digestFrames: digest.length,
  };
}
