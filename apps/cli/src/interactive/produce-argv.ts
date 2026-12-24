import type {
  AgentCliName,
  AudioEnhancePreset,
  CaptionThemeId,
  CoverStyleId,
  LlmEffort,
  ProviderName,
  RedactionStyle,
  ResolutionChoice,
  SfxLevel,
} from "@clipyk/core";

/**
 * Wizard answers → the argv a user could have typed.
 *
 * This is the load-bearing shape of the whole interactive layer: the wizard
 * produces ARGUMENTS, not a ProduceOptions, so the zod parses in program.ts
 * stay the only validation path and the printed command is the executed one.
 */

export interface ProduceExtras {
  clip?: number;
  sourceFit?: "cover" | "contain";
  colorGrade?: string;
  speaker?: string;
  dictionary?: string;
  whisperModel?: string;
  whisperLanguage?: string;
  groq?: boolean;
  whisperTranslate?: boolean;
  // No `collapseRetakes` (2026-08-16): retake collapse runs automatically
  // with --blooper-marker (inferredRetakesEnabled, produce.ts), so the
  // wizard never emits the legacy --collapse-retakes flag — it survives only
  // as a parseable no-op for recorded command.json replays.
  blooperMarker?: string;
  sourceIsEdited?: boolean;
  /** Opt-in "made with clipyk" credit. The wizard only ever turns it ON —
   * off is the default, and a config-on user who wants it off for one run
   * types `--no-watermark`, a flags-only surface like --sort. */
  watermark?: boolean;
  /** Captions tri-state, the watermark's mirror image: ON is the default,
   * so the wizard only ever turns them OFF (`false` → `--no-captions`) and
   * the positive `--captions` stays flags-only — it exists for replay
   * pinning, and emitting it here would restate the default. */
  captions?: boolean;
  /** Jump-cut punch tri-state, captions' twin polarity: auto (unset) already
   * punches face-only takes, so the wizard only ever turns it OFF (`false` →
   * `--no-jump-cuts`) and the positive `--add-jump-cuts` stays flags-only —
   * it exists to beat a future config-off, and emitting it here would
   * restate the default. */
  jumpCuts?: boolean;
  /** Static camera tri-state (`false` → `--no-zoom`): kills all camera motion
   * (both idle push and cut punch-ins). */
  zoom?: boolean;
  /** Subject tracking (per-span face measurement): default OFF, so the
   * wizard only ever turns it ON (`true` → `--subject-tracking`). */
  subjectTracking?: boolean;
  /** Automatic credential OCR redaction: default OFF, so the wizard only
   * ever turns it ON (`true` → `--redact`). */
  redact?: boolean;
  /** Automatic PII OCR redaction (emails, phones, IPs, cards, usernames). */
  redactPii?: boolean;
  /** Redaction visual style (`blur` is CLI default, elided when `"blur"`). */
  redactStyle?: RedactionStyle;
  /** Custom literal strings to redact in addition to built-in patterns. */
  redactText?: string[];
  /** AI Screen Taste Director (zoom, spotlight highlights, contextual PII blur). */
  screenTaste?: boolean;
  /** Optional Markdown taste instructions file path (`--instructions`). */
  instructions?: string;
  /** Sound effects, the watermark's polarity with a level attached: PRESENT
   * means on (the wizard only ever turns it ON — off is the default, there is
   * no `--no-sfx` spelling to mirror, and a config-on user who wants silence
   * for one run edits the config's `sfx` key), and the value is whatever the
   * level follow-up answered. Typed as core's `SfxLevel`, not an inline
   * union, for `llm`'s reason: a level added to `SfxLevelSchema` must not be
   * silently unofferable here. Only reachable under graphics — sound effects
   * are placed against the producer's beat sheet, so `extrasFor` gates the
   * entry the way it gates `--clip`. */
  sfx?: SfxLevel;
  /** The YouTube pack (Y2): the wizard only ever turns it ON — off is the
   * default, and a config-on user who wants it off for one run types
   * `--no-youtube`, flags-only like `--no-watermark`. */
  youtube?: boolean;
  /** Portrait photo path for the pack's AI thumbnail — the youtube entry's
   * follow-up prompt; empty answers never reach here (the wizard skips the
   * flag and the frame-grab cover stands). */
  portrait?: string;
  /** Who the channel is for — the youtube entry's first follow-up, skipped
   * when the config's `audience` already answers it. Empty answers never
   * reach here (default-elision: the config decides). */
  audience?: string;
  /** The durable thumbnail steer — the youtube entry's optional follow-up;
   * empty answers never reach here, same elision as `audience`. */
  thumbnailBrief?: string;
  /** core's ProviderName, not an inline union — a provider added there must
   * not be silently unofferable here (the pre-§132 union had already
   * drifted: it never listed "antigravity"). */
  /** Coding-CLI full agent workflow (`--agent <tool>`). */
  agent?: AgentCliName;
  llm?: ProviderName;
  llmModel?: string;
  llmEffort?: LlmEffort;
  /** Caption visual theme preset (`default | founder | punch | boxed | minimal | creator`).
   * `"default"` is the CLI's default, so `produceArgv` elides it. */
  captionTheme?: CaptionThemeId;
  /** Opt-in AI caption phrase choreography (`--choreograph-captions`). */
  choreographCaptions?: boolean;
  /** Built-in speech audio enhancement preset (`off | clean | studio`).
   * `"off"` is the CLI's default, so `produceArgv` elides it. */
  audioEnhance?: AudioEnhancePreset;
  /** Output path for a generated cover image (`--cover <path>`). */
  cover?: string;
  /** Cover layout style (`banner` is CLI default, elided when `"banner"`). */
  coverStyle?: CoverStyleId;
  /** Overlay the cover image on opening frames (`--cover-in-video`). */
  coverInVideo?: boolean;
}

export interface ProduceAnswers {
  input: string;
  aspect: "9:16" | "16:9" | "original";
  resolution?: ResolutionChoice;
  cleanup: "exact" | "light" | "standard" | "aggressive" | "tight";
  graphics: boolean;
  intent?: string;
  out?: string;
  /**
   * Review the cut in the editor instead of rendering now (§148). A main-flow
   * answer like `graphics`, not an extra: it decides what the run DOES, and
   * burying it in "Anything else?" would hide it from the people the wizard
   * exists for. The only answer whose wizard default (review) differs from
   * the CLI's (render) — which costs nothing here, because the elision rule
   * below keys off the CLI default, not off what the prompt preselected.
   */
  review?: boolean;
  extras: ProduceExtras;
}

function pushIf(argv: string[], cond: boolean, ...tokens: string[]): void {
  if (cond) argv.push(...tokens);
}

function pushVal(argv: string[], flag: string, value: string | undefined): void {
  if (value) argv.push(flag, value);
}

function pushNonDefault(
  argv: string[],
  flag: string,
  value: string | undefined,
  defaultValue: string,
): void {
  if (value && value !== defaultValue) argv.push(flag, value);
}

function appendFramingAndSpeechFlags(argv: string[], e: ProduceExtras): void {
  if (e.clip !== undefined) argv.push("--clip", String(e.clip));
  pushIf(argv, e.sourceFit === "contain", "--source-fit", "contain");
  pushVal(argv, "--color-grade", e.colorGrade);
  pushVal(argv, "--speaker", e.speaker);
  pushVal(argv, "--dictionary", e.dictionary);
  pushVal(argv, "--whisper-model", e.whisperModel);
  pushVal(argv, "--whisper-language", e.whisperLanguage);
  pushIf(argv, e.groq === true, "--groq");
  pushIf(argv, e.whisperTranslate === true, "--whisper-translate");
  pushVal(argv, "--blooper-marker", e.blooperMarker);
  pushIf(argv, e.sourceIsEdited === true, "--source-is-edited");
}

function appendVisualAndAudioFlags(argv: string[], e: ProduceExtras): void {
  pushVal(argv, "--cover", e.cover);
  pushNonDefault(argv, "--cover-style", e.coverStyle, "banner");
  pushIf(argv, e.coverInVideo === true, "--cover-in-video");
  pushIf(argv, e.watermark === true, "--watermark");
  pushIf(argv, e.captions === false, "--no-captions");
  pushIf(argv, e.jumpCuts === false, "--no-jump-cuts");
  pushIf(argv, e.zoom === false, "--no-zoom");
  pushIf(argv, e.subjectTracking === true, "--subject-tracking");
  pushNonDefault(argv, "--caption-theme", e.captionTheme, "default");
  pushIf(argv, e.choreographCaptions === true, "--choreograph-captions");
  pushNonDefault(argv, "--audio-enhance", e.audioEnhance, "off");
  if (e.sfx === "normal") argv.push("--sfx");
  else if (e.sfx !== undefined) argv.push("--sfx-level", e.sfx);
}

function appendRedactionAndOutputFlags(argv: string[], e: ProduceExtras): void {
  pushIf(argv, e.redact === true, "--redact");
  pushIf(argv, e.redactPii === true, "--redact-pii");
  pushNonDefault(argv, "--redact-style", e.redactStyle, "blur");
  for (const text of e.redactText ?? []) {
    pushVal(argv, "--redact-text", text.trim());
  }
  pushIf(argv, e.screenTaste === true, "--screen-taste");
  pushVal(argv, "--instructions", e.instructions);
  pushIf(argv, e.youtube === true, "--youtube");
  pushVal(argv, "--audience", e.audience);
  pushVal(argv, "--portrait", e.portrait);
  pushVal(argv, "--thumbnail-brief", e.thumbnailBrief);
  pushVal(argv, "--agent", e.agent);
  pushVal(argv, "--llm", e.llm);
  pushVal(argv, "--llm-model", e.llmModel);
  pushVal(argv, "--llm-effort", e.llmEffort);
}

function appendExtraFlags(argv: string[], e: ProduceExtras): void {
  appendFramingAndSpeechFlags(argv, e);
  appendVisualAndAudioFlags(argv, e);
  appendRedactionAndOutputFlags(argv, e);
}

export function produceArgv(a: ProduceAnswers): string[] {
  const argv = ["produce", a.input];
  pushIf(argv, a.aspect !== "9:16", "--aspect", a.aspect);
  pushIf(
    argv,
    Boolean(a.resolution && a.resolution !== "1080"),
    "--resolution",
    a.resolution ?? "",
  );
  pushIf(argv, a.cleanup !== "standard", "--cleanup", a.cleanup);
  pushVal(argv, "--out", a.out);
  pushIf(argv, a.review === true, "--review");
  if (a.graphics) {
    argv.push("--produce");
    pushVal(argv, "--intent", a.intent);
  }
  appendExtraFlags(argv, a.extras);
  return argv;
}
