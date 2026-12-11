import type { CaptionThemeId } from "../captions";
import { clampRedactionRect, type Redaction, type RedactionStyle } from "../redactions";
import type { SceneComponentId } from "../scene-schema";
import type { Transcript } from "../schema";
import type { SfxLevel } from "./sfx";
import type { AiVisualRedaction } from "./beats-schema";

export interface ProducerLockedDecisions {
  /** Whether captions are enabled (`false` when `--no-captions` / disabled). */
  captionsEnabled: boolean;
  /** Resolved caption theme (`default | founder | punch | boxed | minimal | creator`). */
  captionTheme?: CaptionThemeId;
  /** Whether the caption theme was explicitly locked by override/CLI/config. */
  captionThemeLocked?: boolean;
  /** Whether jump-cut punches are enabled (`false` when `--no-jump-cuts`). */
  jumpCutsEnabled: boolean;
  /** Locked graphic component (`--force-component`), if any. */
  forceComponent?: SceneComponentId;
  /** Whether sound effects are enabled (`--sfx` / `--sfx-level`). */
  sfxEnabled: boolean;
  /** Active SFX level when `sfxEnabled` is true. */
  sfxLevel?: SfxLevel;
  /** Whether AI caption choreography is enabled (`--choreograph-captions`). */
  choreographCaptions: boolean;
  /** Whether visual redactions / privacy blurs are enabled (`--redact`, `--redact-pii`, `--screen-taste`). */
  redactionsEnabled: boolean;
  /** Active color grade label (preset or `.cube` filename), or `"off"` when explicitly disabled. */
  colorGrade?: string;
}

export interface ProducerDirectorContext {
  /** What the user told us the video is about (`--intent`). */
  intent?: string;
  /** Who is on camera (`--speaker`). */
  speaker?: string;
  /** Target output aspect ratio (`9:16` | `16:9`). */
  aspect?: "9:16" | "16:9";
  /** Custom Markdown taste instructions (`--instructions` content). */
  instructions?: string;
  /** Explicit user/config/override decisions that the AI must respect and complement. */
  locked?: ProducerLockedDecisions;
}

const DEFAULT_MAX_INSTRUCTIONS_CHARS = 2000;

function trimCapped(text: string | undefined, maxChars: number): string | undefined {
  const trimmed = text?.trim();
  if (!trimmed) return undefined;
  return trimmed.length <= maxChars ? trimmed : `${trimmed.slice(0, maxChars).trimEnd()}…`;
}

function formatCaptionsLock(locked: ProducerLockedDecisions): string {
  if (!locked.captionsEnabled) return "OFF (--no-captions)";
  const theme = locked.captionTheme ?? "default";
  return `ON (theme: ${theme}${locked.captionThemeLocked ? " (user-locked)" : ""})`;
}

function formatLocksBlock(locked: ProducerLockedDecisions): string {
  const lines = [
    `- captions: ${formatCaptionsLock(locked)}`,
    `- jump-cuts: ${locked.jumpCutsEnabled ? "ON" : "OFF (--no-jump-cuts)"}`,
    ...(locked.colorGrade ? [`- color-grade: ${locked.colorGrade}`] : []),
    ...(locked.forceComponent ? [`- force-component: ${locked.forceComponent} (locked)`] : []),
    `- sfx: ${locked.sfxEnabled ? `ON (level: ${locked.sfxLevel ?? "normal"})` : "OFF"}`,
    `- caption-choreography: ${locked.choreographCaptions ? "ON" : "OFF"}`,
    `- visual-redactions: ${locked.redactionsEnabled ? "ON (emit visualRedactions if sensitive on-screen info appears)" : "OFF (do NOT emit visualRedactions)"}`,
  ];
  return `Locked user decisions (DO NOT override or contradict these):\n${lines.join("\n")}`;
}

export function formatDirectorContext(
  ctx: ProducerDirectorContext | undefined,
  opts: {
    includeIntentAndSpeaker?: boolean;
    includeAspect?: boolean;
    includeLocks?: boolean;
    maxInstructionsChars?: number;
  } = {},
): string {
  if (!ctx) return "";
  const sections: string[] = [];
  if (opts.includeIntentAndSpeaker !== false) {
    const intent = ctx.intent?.trim();
    const speaker = ctx.speaker?.trim();
    if (intent) sections.push(`Video about (user intent): ${intent}`);
    if (speaker) sections.push(`Speaker: ${speaker}`);
  }
  if (opts.includeAspect && ctx.aspect) {
    sections.push(`Target frame: ${ctx.aspect}`);
  }
  if (opts.includeLocks !== false && ctx.locked) {
    sections.push(formatLocksBlock(ctx.locked));
  }
  const instructions = trimCapped(
    ctx.instructions,
    opts.maxInstructionsChars ?? DEFAULT_MAX_INSTRUCTIONS_CHARS,
  );
  if (instructions) {
    sections.push(`User taste instructions (--instructions):\n${instructions}`);
  }
  return sections.join("\n\n");
}

export function aiVisualRedactionsToRedactions(
  visualRedactions: readonly AiVisualRedaction[] | undefined,
  transcript: Transcript,
  style: RedactionStyle = "blur",
): Redaction[] {
  if (!visualRedactions || visualRedactions.length === 0 || transcript.words.length === 0) {
    return [];
  }
  const maxIdx = transcript.words.length - 1;
  const out: Redaction[] = [];
  for (let i = 0; i < visualRedactions.length; i++) {
    const r = visualRedactions[i]!;
    const startIdx = Math.max(0, Math.min(maxIdx, r.startWord));
    const endIdx = Math.max(startIdx, Math.min(maxIdx, r.endWord));
    const startWord = transcript.words[startIdx];
    const endWord = transcript.words[endIdx];
    if (!startWord || !endWord || !(endWord.end > startWord.start)) continue;
    out.push({
      id: `ai-redact-${i}-${startIdx}-${endIdx}`,
      srcStart: startWord.start,
      srcEnd: endWord.end,
      rect: clampRedactionRect({ x: r.x, y: r.y, w: r.w, h: r.h }),
      style,
      ...(r.label ? { label: r.label } : {}),
      source: "auto",
    });
  }
  return out;
}
