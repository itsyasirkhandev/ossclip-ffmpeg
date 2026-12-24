import type {
  AgentCliName,
  AudioEnhancePreset,
  CaptionThemeId,
  CleanupLevel,
  CoverStyleId,
  LlmEffort,
  OcrWorkerLike,
  ProviderName,
  RedactionStyle,
  ResolutionChoice,
  SceneComponentId,
  SfxLevel,
} from "@clipyk/core";
import type { PhaseTimings } from "../phase-timing";

export const RENDER_FPS = 30;

export interface ProduceResult {
  workdir: string;
  out?: string;
  rendered: boolean;
  /**
   * Telemetry inputs (FINDINGS §134), surfaced here so the command layer can
   * build the event without produce() knowing telemetry exists. The duration
   * is only ever SENT as a bucket, and the provider is the resolved NAME —
   * never a key, never a path.
   */
  sourceDurationSec: number;
  sceneCount: number;
  /** Resolved provider name when the LLM ran; undefined without --produce. */
  llmProvider?: string;
  /**
   * Milliseconds per attributed phase (FINDINGS §140) — same contract as the
   * fields above: produce() surfaces the raw numbers, the command layer
   * buckets them before anything crosses the wire (`phaseBucketProps`). A
   * phase that never ran (cached transcript, --no-render) is absent, not 0.
   */
  phaseTimings: PhaseTimings;
}

/**
 * What produced the workdir's transcript.json — written beside it as
 * transcript-key.json (review fix, Urdu field test 2026-08-05). Parsed with
 * zod like the transcript itself: a hand-edited or truncated key must error,
 * not silently decide whether a cache is reused.
 */

export type JumpCutsMode = "off" | "auto" | "force";

export interface ProduceOptions {
  out?: string;
  cleanup: CleanupLevel;
  transcript?: string;
  render: boolean;
  /**
   * This run is a `--review` (cut review step 1/3): `render` is already
   * false (reviewFlag resolved that in the action) and the editor opens on
   * the workdir afterwards. Produce only reads it to phrase the no-render
   * exit — "the editor is opening" instead of the `--no-render` skip line
   * plus an `clipyk edit` hint for an editor that is about to open itself.
   */
  review?: boolean;
  mezzanine: boolean;
  workdir?: string;
  preset?: string;
  crf?: number;
  inspect?: boolean;
  /** Override the measured silence threshold (dBFS). */
  noiseDb?: number;
  /** Hand-authored scenes JSON (Scene[]) — skips the LLM entirely. */
  scenes?: string;
  /** Run the producer brain to plan scenes. */
  produce?: boolean;
  intent?: string;
  provider?: ProviderName;
  /** Delegate the full editorial + AI graphics + render workflow to a coding CLI agent. */
  agent?: AgentCliName;
  /** Stage the coding-CLI brief & prompt without spawning the agent process. */
  agentPromptOnly?: boolean;
  llmModel?: string;
  /** Model for mechanical calls; "same" sends everything to the main model. */
  llmFastModel?: string;
  /**
   * `agy --effort` for the antigravity provider (§143). Already zod-parsed to
   * the union by program.ts — the CONFIG's `llmEffort` arrives separately, as
   * an unvalidated string, and `resolveLlmEffort` arbitrates.
   */
  llmEffort?: LlmEffort;
  /** Who is on camera — steers repair and exempts their name from grounding. */
  speaker?: string;
  /** Repair ASR mishearings before captions/producer/grounding (default on). */
  repair?: boolean;
  /** Skip all internal LLM calls and scene-to-caption copy reconciliation. */
  noLlm?: boolean;
  /** Alias for `repair: false` — skip transcript repair and scene-to-caption copy reconciliation. */
  noRepair?: boolean;
  /** Override the whisper model for this run (A/B base.en vs small.en). */
  whisperModel?: string;
  /**
   * `-l` language code for whisper (e.g. "ur", "auto"). Unset keeps whisper's
   * English default — required for a non-English fine-tune, which otherwise
   * decodes garbage (Urdu field test 2026-08-05).
   */
  whisperLanguage?: string;
  /**
   * `--whisper-translate`: whisper's TRANSLATE task (`-tr`) — non-English
   * speech decoded straight to ENGLISH text. Distinct from
   * `whisperLanguage`, which says what is SPOKEN; the two are passed
   * together (whisper decodes better knowing the source language).
   */
  whisperTranslate?: boolean;
  /**
   * `--whisper-backend`, already zod-parsed to the union by program.ts
   * (2026-09-01 weak-CPU field report). Undefined means "not typed", which
   * is what lets a configured `whisperUrl` select remote — the flag is
   * mainly `local`, the per-run opt-out.
   */
  whisperBackend?: "local" | "remote";
  /** Use Groq Whisper API (whisper-large-v3-turbo with auto-chunking). */
  groq?: boolean;
  /** Deterministic agent-authored screen-plan.json (zooms, spotlights, redactions). */
  screenPlan?: string;
  /** Deterministic agent-authored chapters.json for YouTube chapters & chunk boundaries. */
  chapters?: string;
  /** Deterministic agent-verified cut decisions JSON (keep/cut overrides). */
  cuts?: string;
  /** Deterministic agent-authored caption-choreography.json (phrases + word emphasis). */
  captionChoreography?: string;
  /** Deterministic agent-authored sfx-plan.json (level + placements). */
  sfxPlan?: string;
  /**
   * Audio enhancement preset for mastering: "off" (default) | "clean" | "studio".
   * Undefined means "not typed", so a configured audioEnhance key can supply it.
   */
  audioEnhance?: AudioEnhancePreset;
  /**
   * Vocabulary terms for this run (`--dictionary`, F4 2026-08-16), already
   * split/trimmed by the action. Wholesale beats the config's `dictionary`
   * — typed-beats-config like the watermark, and never merged: a per-run
   * list is a deliberate substitution, not an addition.
   */
  dictionary?: string[];
  /** Debug: force every graphic moment to this component. */
  forceComponent?: SceneComponentId;
  /**
   * Write a cover image beside the video — opt-in, not a default. A caller
   * that omits it (every test, `transcribe`, anything reaching for a render
   * without deciding) renders NO cover, which is what makes the CLI's
   * `--cover <path>` the only on-switch: the flag forwards `true` here and
   * nothing else does.
   */
  cover?: boolean;
  /** Explicit cover output path; `<out>.cover.jpg` when cover is on without one. */
  coverPath?: string;
  /** Cover layout style (`banner` default | `pill`). */
  coverStyle?: CoverStyleId;
  /**
   * `--cover-text-reset` — opt back into the GENERATED cover headline on a
   * workdir whose `cover.json` holds a user-typed one (`coverTextHold`).
   * Deleting `cover.json` does the same thing.
   */
  coverTextReset?: boolean;
  /** Treat the source as an already-edited reel with burned-in graphics. */
  sourceIsEdited?: boolean;
  /**
   * Spoken blooper marker (R27 §122) — `--blooper-marker blooper`. Saying it
   * on camera cuts the attempt it spoiled, back to that sentence's start.
   */
  blooperMarker?: string;
  /**
   * `--collapse-retakes` — legacy no-op (2026-08-16). Retake collapse (R27
   * §128) now runs automatically whenever `--blooper-marker` is given and
   * never otherwise (`inferredRetakesEnabled` quotes the user's rule). The
   * flag stays parseable so old command.json replays don't error; typing it
   * without a marker earns a notice instead of a silent ignore.
   */
  collapseRetakes?: boolean;
  /**
   * How the source meets the vertical frame. `cover` (default) crops it to
   * fill; `contain` shows the WHOLE frame inset against the backdrop, which is
   * the answer for a landscape take whose content matters beyond the speaker's
   * face.
   */
  sourceFit?: "cover" | "contain";
  /**
   * Output shape (R15). `9:16` is the vertical default every layout was tuned
   * for; `16:9` exports 1920×1080 for YouTube/desktop, where there is no
   * platform chrome to dodge and a landscape source needs no cropping at all.
   */
  aspect?: "9:16" | "16:9" | "original";
  /**
   * `--resolution <height>`: how big the output actually renders. `auto`
   * keeps what the source has (capped at 2160); an explicit height scales the
   * 1080-wide composition to it. Already validated by commander (or by
   * `ResolutionChoiceSchema` when it comes from the config), so this is a
   * choice, never a raw string. `resolveOutputFrame` owns the math and the
   * why; the value reaches THREE stages that would otherwise each pin 1080p:
   * the folder-concat target, the mezzanine, and the render's own scale.
   */
  resolution?: ResolutionChoice;
  /**
   * `--concurrency <n>`: how many browser tabs the render opens at once,
   * beating the config's `renderConcurrency` and the cpus-2 default
   * (`resolveRenderConcurrency`). Already validated by commander
   * (`concurrencyFlag`), so a number here is always a positive integer.
   */
  concurrency?: number;
  /**
   * `--clip <seconds>` (R19 §93): produce only the strongest ~N-second window
   * of a long take, chosen by the producer in the same editorial call as the
   * beat sheet. Requires `--produce`; a source already at or under the target
   * (+20% tolerance) is a no-op, not an error.
   */
  clip?: number;
  /**
   * `--clip-window <start:end>` (§93g): the RESOLVED window's word range,
   * recorded into `command.json` so the editor's Render replays the SAME
   * window with zero LLM calls. Written by clip runs; not for hand use.
   */
  clipWindow?: string;
  /**
   * `--no-zoom` (field complaint 2026-08-13): switches off BOTH automatic
   * camera-motion drivers — the idle push (zoom.ts) and EdlVideo's cut
   * punch-in — in one flag. The per-scene editor switch (`autoZoom`) already
   * existed, but the complaint was a whole take whose compounded motion
   * cropped the crown on a close-up, and per-scene relief for a global
   * problem is the wrong shape. `false` when typed; undefined means on.
   */
  zoom?: boolean;
  /**
   * `--watermark` / `--no-watermark` tri-state: true/false when TYPED,
   * undefined when not — undefined lets the config's `watermark` key supply
   * the default (`resolveWatermark`). Opt-in by design: the default is off
   * for everyone, because a forced watermark on an open-source tool reads as
   * a free-tier limitation; this is voluntary attribution.
   */
  watermark?: boolean;
  /** `--no-caption-retime` sets false: skip the post-cut caption retime pass. Default on. */
  captionRetime?: boolean;
  /**
   * `--cover-in-video` / `--no-cover-in-video` tri-state, the watermark's
   * contract verbatim: true/false when TYPED, undefined when not — undefined
   * lets the config's `coverInVideo` key supply the default
   * (`resolveCoverInVideo`). Default OFF: the overlay paints over the first
   * fraction of the hook, which only earns its place on the platforms that
   * ignore an uploaded cover.
   */
  coverInVideo?: boolean;
  /**
   * `--color-grade <look>` / `--no-color-grade` — the watermark's tri-state
   * carrying a VALUE: a string when typed (a preset id, or a `.cube`
   * filename — `colorGradeFlagValue` classifies by extension), `false` for a
   * typed --no-color-grade, undefined when neither so overrides.json and
   * then the config's `colorGrade` decide (`resolveProductionColorGrade`).
   * Deliberately unparsed in transit: validation warns-and-proceeds at the
   * use site, because a grade typo must cost the look, never the run.
   */
  colorGrade?: string | false;
  /**
   * `--youtube` / `--no-youtube` tri-state, the watermark's exact contract:
   * true/false when TYPED, undefined when not — undefined lets the config's
   * `youtube` key supply the default (`resolveYoutube`). One flag covers the
   * whole pack (SEO metadata + AI thumbnail) by user decision 2026-08-16.
   */
  youtube?: boolean;
  /**
   * `--portrait <path>`: the creator's portrait photo, the likeness
   * reference for the `--youtube` AI thumbnail. Typed-beats-config like the
   * dictionary; validated at USE (the thumbnail step), where an absent file
   * is a loud skip and the frame-grab cover stands.
   */
  portrait?: string;
  /**
   * `--audience <text>`: who watches the channel, steering BOTH the youtube
   * pack's titles/tags and the thumbnail concept. Typed-beats-config like
   * `--portrait`; the config's `audience` supplies the default, validated
   * with `typeof === "string"` at use.
   */
  audience?: string;
  /**
   * `--thumbnail-brief <text>`: the durable thumbnail steer, fed to the
   * concept call as a must-honor creator brief. Same typed-beats-config
   * contract as `audience` (config key `thumbnailBrief`).
   */
  thumbnailBrief?: string;
  /**
   * `--captions` / `--no-captions` tri-state: true/false when TYPED,
   * undefined when not. Unlike `watermark` above there is no config key —
   * undefined simply means the default, which is ON. Kept tri-state anyway
   * so command.json can pin the resolved flag state (`recordedProduceArgs`)
   * and a future config key or default change can never re-resolve an old
   * record differently.
   */
  captions?: boolean;
  /**
   * `--caption-theme <preset>`: visual caption preset (`default | founder | punch | boxed | minimal`).
   */
  captionTheme?: CaptionThemeId;
  /**
   * `--accent <color>`: primary accent hex (or named color) for captions and graphic cards.
   */
  accent?: string;
  /**
   * `--accent2 <color>`: secondary accent hex (or named color) for graphic cards.
   */
  accent2?: string;
  /**
   * `--choreograph-captions` / `--no-choreograph-captions` tri-state: true/false
   * when TYPED, undefined when not so the config's `choreographCaptions` key can supply the default.
   */
  choreographCaptions?: boolean;
  /**
   * `--add-jump-cuts` / `--no-jump-cuts` tri-state: true/false when TYPED,
   * undefined when not ("auto", the default — punch, face-only). Resolved by
   * `resolveJumpCuts`; scope is the cut punch-in ONLY, narrower than `zoom`,
   * which kills every motion driver at once. Note `true` does NOT override
   * the face-only guard (`punchPlanFor` has the why) — it exists to beat a
   * future config-off, nothing else.
   */
  jumpCuts?: boolean;
  /**
   * `--subject-tracking`: measure whether each span is face or screen
   * (spawns ffmpeg face detection across spans). Default is off — spans
   * share the whole-take verdict.
   */
  subjectTracking?: boolean;
  /**
   * `<input>` a DIRECTORY: order its clips before concatenating them into the
   * source produce runs on (folder-input-brief.md). `name` (default) is a
   * plain codepoint sort, matching `ls`; `mtime` is oldest-first. Ignored for
   * a file input.
   */
  sort?: "name" | "mtime";
  /**
   * `--sfx` (2026-08-29): place sound effects from the loaded pack on the
   * beats the producer planned. Tri-state like `watermark` — true/false when
   * TYPED, undefined when not, so the config's `sfx` key can supply the
   * default (`resolveSfx`). Requires a beat sheet, so it rides `--produce`;
   * without one the step says so and skips.
   */
  sfx?: boolean;
  /**
   * `--sfx-level`: how much sound design (`subtle | normal | meme`). Already
   * zod-parsed to the union by program.ts, which also folds the implication
   * (`sfxFlag`: a typed level turns `sfx` on); the CONFIG's `sfxLevel` arrives
   * separately as an unvalidated value and `resolveSfxLevel` arbitrates.
   */
  sfxLevel?: SfxLevel;
  /**
   * The overlay library folder (overlay-library plan Global Constraints, test
   * isolation): `~/.clipyk/library/` when absent. The hidden
   * `--library-dir` reaches it, so tests and the verify-clipyk drive point
   * a fresh run at a temp library instead of the user's. Already
   * `expandHome`d by program.ts.
   */
  libraryDir?: string;
  /**
   * TEST SEAM, no flag reaches it: the logo finder's fetch (logo-finder spec
   * §Step 2). Production always uses `createGuardedFetch()`, which refuses
   * private addresses at connect time; tests inject a fake so no test
   * touches the network (plan Global Constraints).
   */
  logoFetch?: typeof fetch;
  /** TEST SEAM, no flag reaches it: the finder's 30 s fetch budget, so a test can expire it. */
  logoFinderBudgetMs?: number;
  /**
   * Whether `--sort` was TYPED, as opposed to commander filling in its
   * `"name"` default. `sort` alone can't tell those apart, and `--sort` does
   * nothing on a file input — final-review fix wave, cheap minor c: print a
   * notice instead of silently ignoring a flag the user explicitly reached
   * for.
   */
  sortExplicit?: boolean;
  /**
   * Automatic credential OCR redaction (default OFF; `--redact` enables).
   * Manual `overrideDoc.redactions` are still resolved through `TimeMap` even
   * when this is false/unset.
   */
  redact?: boolean;
  /** Include PII patterns (emails, phones, IPs, credit cards, OS usernames) in OCR redaction. */
  redactPii?: boolean;
  /** Run the Screen Taste Director (LLM + OCR) to plan screen zooms, highlights, and contextual PII blur. */
  screenTaste?: boolean;
  /** Optional path to a Markdown taste/editing guide (e.g. INSTRUCTIONS.md) for the Screen Taste Director. */
  instructions?: string;
  /** Visual style applied to auto-detected credential regions (default `"blur"`). */
  redactStyle?: RedactionStyle;
  /** Repeatable literal secret strings to redact (`--redact-text`). */
  redactText?: string[];
  /** Repeatable custom regex patterns to redact (`--redact-pattern`). */
  redactPattern?: string[];
  /**
   * Optional OCR worker factory forwarded to `detectRedactions`, allowing
   * offline tests to exercise `produce()` without fetching traineddata.
   */
  createOcrWorker?: () => Promise<OcrWorkerLike>;
}

/**
 * The effective watermark switch: a TYPED flag always wins (so
 * `--no-watermark` beats a config-on), and only then does the config supply
 * the default. The config side is `=== true`, never truthiness — the value
 * comes from a hand-editable JSON file loadConfig doesn't zod-parse, and a
 * typo'd `"watermark": "no"` coercing a credit ON is exactly the
 * parse-don't-coerce failure CLAUDE.md forbids; for an opt-in credit, off is
 * the only safe reading of anything malformed. Pure so the whole
 * flag × config matrix is testable without a config file on disk.
 */

export interface MediaTools {
  ffmpegPath: string;
  ffprobePath: string;
}
