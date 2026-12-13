import {
  defaultTheme,
  FACE_MIN_DETECTION_RATIO,
  FACE_ONLY_MIN_FRAC,
  RESTART_PREFIX_CONFIDENCE,
  ThemeSchema,
  type FaceBox,
  type LlmEffort,
  type RetakeGroup,
  type Segment,
  type Theme,
} from "@ossclip/core";
import { modelImpliedLanguage } from "../setup/manifest";
import type { JumpCutsMode } from "./types";

export function resolveLlmEffort(
  flag: LlmEffort | undefined,
  configValue: unknown,
): { effort?: LlmEffort; warning?: string } {
  // Typed-beats-config, and typed also beats a MALFORMED config: the user
  // asking for an effort on the command line gets it, not a warning about a
  // config key they did not touch this run.
  if (flag !== undefined) return { effort: flag };
  if (configValue === undefined) return {};
  if (configValue === "low" || configValue === "medium" || configValue === "high") {
    return { effort: configValue };
  }
  return { warning: "⚠ config llmEffort ignored — expected low|medium|high" };
}

/**
 * How many browser tabs the render runs in parallel (2026-08-17 render-speed
 * pass). Precedence: `--concurrency` beats the config's `renderConcurrency`
 * beats the cpus-2 default (floor 2). The default is cpus-2 because the
 * render is decode-bound — every tab waits on OffthreadVideo's ffmpeg extract
 * workers — so saturating all cores with tabs starves the very processes the
 * tabs block on.
 *
 * The flag exists because cpus-2 is a CPU guess with no memory term in it
 * (2026-08-19 field case): a 14-core / 36GB Mac resolved to 12 tabs on a
 * 1080×1920 source and Chrome died WHOLE, twelve in-flight frames at a time.
 * `offthreadVideoCacheSizeInBytes` bounds the cache side of that
 * (render-options.ts); this is the hatch for the tab side, typed per run
 * rather than edited into a config file mid-investigation.
 *
 * The flag arrives already validated by commander (`concurrencyFlag` in
 * program.ts rejects a non-positive/non-integer at the front door, §93a), so
 * only the config value is checked here — the `dictionary` posture, since it
 * comes from hand-editable JSON loadConfig doesn't zod-parse: a positive
 * integer, or one warning and the default, never a coerced tab count. Pure so
 * the flag × config × cpu matrix is testable without a config file or real
 * cpus().
 */

export function dictionaryFlag(value: string | undefined): string[] | undefined {
  if (value === undefined) return undefined;
  return value
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);
}

/**
 * Consumer-side validation for the config's `dictionary` key — the
 * `watermark` posture applied to an array: the value comes from a
 * hand-editable JSON file loadConfig doesn't zod-parse, so a non-array, a
 * number in the list, or a term that trims to nothing means the whole key is
 * ignored (`undefined`) and the call site prints one warning naming the
 * problem. All-or-nothing on purpose: silently keeping the salvageable half
 * of a typo'd list would bias whisper with a vocabulary the user never
 * reviewed. Pure so the matrix is testable without a config file on disk.
 */
export function validDictionary(value: unknown): string[] | undefined {
  if (!Array.isArray(value) || value.length === 0) return undefined;
  if (!value.every((t) => typeof t === "string" && t.trim().length > 0)) return undefined;
  return value.map((t: string) => t.trim());
}

/**
 * The effective whisper `-l` for a run — typed-beats-config precedence like
 * `--dictionary`, with a third rung under both: the curated model table's
 * implied language (`modelImpliedLanguage`), so `--whisper-model medium-urdu`
 * alone decodes Urdu instead of silently decoding English garbage (the Urdu
 * field test's exact first-run failure, 2026-08-05). The config side is
 * typeof+trim, never truthiness — `language` comes from a hand-editable JSON
 * file loadConfig doesn't zod-parse, and a malformed value earns one warning
 * and falls through, never a coerced `-l`. `source` rides along so the call
 * site can say where a non-flag language came from. Pure so the whole
 * flag × config × model matrix is testable without a config file on disk.
 */
export function resolveWhisperLanguage(
  flag: string | undefined,
  configValue: unknown,
  modelImplied: string | undefined,
): { language: string | undefined; source: "flag" | "config" | "model" | null; warning?: string } {
  if (flag !== undefined) return { language: flag, source: "flag" };
  const configOk = typeof configValue === "string" && configValue.trim().length > 0;
  const warning =
    configValue !== undefined && !configOk
      ? "⚠ config language ignored — expected a non-empty language code string"
      : undefined;
  if (configOk) return { language: (configValue as string).trim(), source: "config" };
  if (modelImplied !== undefined) return { language: modelImplied, source: "model", ...(warning ? { warning } : {}) };
  return { language: undefined, source: null, ...(warning ? { warning } : {}) };
}

/**
 * The BASE theme a run starts from: the config's `theme` merged over
 * `defaultTheme` (F6, 2026-08-16). Precedence overall is overrides.json >
 * config theme > defaultTheme — this helper builds the bottom two layers,
 * and it must feed BOTH `resolveTheme`'s base and props.baseTheme: the
 * editor re-applies overrides onto `baseTheme`, so a reset there must fall
 * back to the user's global colors, not to factory defaults.
 *
 * All-or-nothing: `ThemeSchema.partial().safeParse` — one malformed key (a
 * numeric `accent`, an unknown-shaped value) voids the WHOLE config theme
 * with a warning naming the issue, because half-applying a palette the
 * schema rejected would render colors the user never chose. The warning is
 * RETURNED, not printed — pure, so the precedence matrix is testable without
 * a config file or a captured console.
 */
export function configuredBaseTheme(cfgTheme: unknown): { theme: Theme; warning?: string } {
  if (cfgTheme === undefined) return { theme: defaultTheme };
  const parsed = ThemeSchema.partial().strict().safeParse(cfgTheme);
  if (!parsed.success) {
    return {
      theme: defaultTheme,
      warning:
        `⚠ config theme ignored — ${parsed.error.issues
          .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
          .join("; ")}`,
    };
  }
  // Re-parse the merge so zod's defaults fill anything the partial left out —
  // the same construction defaultTheme itself uses.
  return { theme: ThemeSchema.parse({ ...defaultTheme, ...parsed.data }) };
}

/**
 * The concept cache's filename: keyed on who is asked, with what steer,
 * about which words (the Y2 pack-key shape) — audience/brief/titleAngle are
 * steer, so a changed one regenerates. ONE function shared by thumbnailStep
 * and the pre-render approval step, so the approval's cache seed can never
 * drift from the file the step would write. Pure so the key's inputs are
 * pinned by a test.
 */

export function inferredRetakesEnabled(blooperMarker: string | undefined): boolean {
  return typeof blooperMarker === "string" && blooperMarker.trim().length > 0;
}

/**
 * RetakeGroup cuts → `buildCutlist`'s `retakes` entries. The exact-prefix
 * restart rule carries RESTART_PREFIX_CONFIDENCE (0.85) instead of the 0.9
 * default a similarity-matched retake earns — the group's `rule` is the only
 * place that distinction lives, and it's dropped by the flatMap, so the
 * confidence has to be attached here. Pure so the mapping is testable
 * without a run.
 */
export function retakeCutsFor(
  groups: readonly RetakeGroup[],
): { startWord: number; endWord: number; startSec: number; endSec: number; confidence?: number }[] {
  return groups.flatMap((g) =>
    g.cuts.map((c) =>
      g.rule === "exact-prefix" ? { ...c, confidence: RESTART_PREFIX_CONFIDENCE } : c,
    ),
  );
}

/**
 * How much of the source a cover crop into `frame` keeps, and on which axis.
 * Cover scales the picture until BOTH frame axes are filled, then trims
 * whichever source axis overflows: a source wider than the frame loses width
 * (kept = frameAspect / contentAspect), a narrower one loses height (the
 * inverse). `null` means either nothing is trimmed (matching aspects) or a
 * dimension is degenerate and no claim can be made. Orientation-neutral on
 * purpose: the old call-site warning was gated on `!landscape`, assuming a
 * 16:9 output never meaningfully crops a 16:9-ish source — and the
 * 2026-08-16 incident was exactly that, a 1.547:1 screen recording in a 16:9
 * frame with 13% of the height silently gone (28% post-normalization) and no
 * line in the log ever mentioning it. Pure so the whole orientation matrix
 * is testable without probing a real video.
 */
export function coverKeepFraction(
  content: { width: number; height: number },
  frame: { width: number; height: number },
): { axis: "width" | "height"; kept: number } | null {
  if (content.width <= 0 || content.height <= 0 || frame.width <= 0 || frame.height <= 0) {
    return null;
  }
  const contentAspect = content.width / content.height;
  const frameAspect = frame.width / frame.height;
  if (contentAspect > frameAspect) return { axis: "width", kept: frameAspect / contentAspect };
  if (contentAspect < frameAspect) return { axis: "height", kept: contentAspect / frameAspect };
  return null;
}

/**
 * What the whole-take face measurement says the frame's SUBJECT is — the
 * same rule `segmentIsFaceOnly` (core) applies per segment, here on the
 * global median box that feeds `face` in render-props. "screen" tells the
 * stage's cover bias to stay centered instead of chasing the face: in the
 * 2026-08-16 incident the global 9-sample median landed on the camera PiP
 * (sizeFrac 0.119, bottom-right) and pinned objectPosY to 1.0, cutting the
 * speaker's head off at the top of every full-frame stretch — a PiP-sized
 * face must not steer the cover. Accepts `measureFace`'s own return shape
 * (null = no face found at all), and reads null the way segmentIsFaceOnly
 * does: no face, one below FACE_ONLY_MIN_FRAC, or one seen in under
 * FACE_MIN_DETECTION_RATIO of the samples means the picture is the subject.
 * Pure so the classification matrix is testable without a video or the
 * detector.
 */
export function faceSubject(faceBox: FaceBox | null): "face" | "screen" {
  if (!faceBox) return "screen";
  if (faceBox.sizeFrac < FACE_ONLY_MIN_FRAC) return "screen";
  return faceBox.framesSampled > 0 &&
    faceBox.framesDetected / faceBox.framesSampled >= FACE_MIN_DETECTION_RATIO
    ? "face"
    : "screen";
}

/**
 * Reunites commander's two jump-cut keys into the one tri-state
 * `ProduceOptions.jumpCuts`. Unlike the watermark pair — one key, positive
 * declared first so the untyped default stays undefined — this pair's
 * positive is spelled `--add-jump-cuts` (bare "--jump-cuts" reads as adding
 * CUTS, not the zooms that conceal them), and commander only folds a
 * negative onto the key its exact positive spelling owns: `--no-jump-cuts`
 * alone creates `jumpCuts` defaulting TRUE, while `--add-jump-cuts` lands on
 * `addJumpCuts`. So "typed --no-jump-cuts" is indistinguishable from "not
 * typed" by value — the caller passes commander's getOptionValueSource
 * verdict instead. Both typed is a contradiction and must be a loud error,
 * never a precedence rule the user has to memorize. Pure so the whole
 * flag matrix is testable without commander in the loop.
 */
export function jumpCutsFlag(
  addJumpCuts: boolean | undefined,
  noJumpCutsTyped: boolean,
): boolean | undefined {
  if (addJumpCuts === true && noJumpCutsTyped) {
    throw new Error("--add-jump-cuts contradicts --no-jump-cuts — pass at most one");
  }
  if (addJumpCuts === true) return true;
  return noJumpCutsTyped ? false : undefined;
}

/**
 * The effective jump-cut punch mode from the tri-state flag. "auto" (not
 * typed) and "force" (--add-jump-cuts) punch identically TODAY — the split
 * exists so a future config key can turn the default off while a typed
 * --add-jump-cuts still beats it, resolveWatermark's flag-beats-config
 * precedence declared before the config side even exists. Pure so the
 * matrix is testable without a flag parse.
 */

export function resolveJumpCuts(flag: boolean | undefined): JumpCutsMode {
  if (flag === true) return "force";
  if (flag === false) return "off";
  return "auto";
}

/**
 * Resolves `--review` against the two flags it overlaps: produce without
 * rendering, then open the editor to review the cut — so the ONE render
 * happens from the editor's Render button, not before the user could look.
 *
 * `--review --no-render` is agreement, not a contradiction — both point the
 * same way (don't render here), unlike the jump-cuts pair — so it resolves
 * silently. `--review --no-open-editor` IS the contradiction (reviewing is
 * opening the editor) and follows jumpCutsFlag's rule: a loud error, never a
 * precedence the user has to memorize. Without --review everything passes
 * through untouched, tri-states included. Pure so the whole matrix is
 * assertable without commander or a TTY.
 */
export function reviewFlag(
  review: boolean,
  render: boolean,
  openEditor: boolean | undefined,
): { render: boolean; openEditor: boolean | undefined } {
  if (!review) return { render, openEditor };
  if (openEditor === false) {
    throw new Error("--review contradicts --no-open-editor — reviewing means opening the editor");
  }
  return { render: false, openEditor: true };
}

/**
 * The one loud line for cleanup vetoes actually changing this run's cut (cut
 * review step 3) — the `▸ N user cut(s) removed …` voice, inverted: per
 * declined reason, how many removals came back and how much source time they
 * restore. Pure so the whole phrasing is assertable without running produce;
 * callers only print it when `vetoed` is non-empty (a silent no-change run
 * must stay silent, like the user-cut line's own `cuts.length > 0` gate).
 */
export function cleanupChoicesLine(vetoed: readonly Segment[], outputDuration: number): string {
  const byReason = new Map<string, { count: number; sec: number }>();
  for (const seg of vetoed) {
    const key = seg.reason ?? "unlabeled";
    const entry = byReason.get(key) ?? { count: 0, sec: 0 };
    entry.count += 1;
    entry.sec += seg.srcOut - seg.srcIn;
    byReason.set(key, entry);
  }
  const parts = [...byReason.entries()].map(
    ([reason, { count, sec }]) => `${count} ${reason} removal(s) (+${sec.toFixed(1)}s)`,
  );
  return `▸ cleanup choices kept ${parts.join(", ")} — ${outputDuration.toFixed(1)}s output`;
}

/**
 * The punch scale for spans the plan allows — ~1.5%, replacing the legacy 7%
 * (user decision 2026-08-16, "minimal, ~1%"): the 1.07 punch visibly SLID
 * screen content sideways at every cut on the incident's screen recording,
 * and even on a talking head a 7% lurch reads as the camera stumbling. Big
 * enough to break up the jump, small enough to pass as sensor noise.
 */
/**
 * How long a silent antigravity call runs before the spinner admits it (§149).
 * Well clear of the 17-46s a healthy call takes, so a normal run never shows
 * the notice, and well short of AGY_PRINT_TIMEOUT, so it lands while the wait
 * still has somewhere to go.
 */

export function resolveCaptionsHidden(
  flag: boolean | undefined,
  overrideHidden: boolean | undefined,
): boolean {
  return flag === false || overrideHidden === true;
}

/**
 * Whether the LLM phonetic repair pass should run. When `--no-captions` is on
 * and neither `--produce` nor `--youtube` is enabled, nothing rendered on
 * screen or generated downstream consumes repaired words, so skipping repair
 * also avoids waking up an auto-detected LLM provider (e.g. `agy`).
 */
export function shouldRepairTranscript(opts: {
  repair?: boolean;
  noLlm?: boolean;
  captions?: boolean;
  produce?: boolean;
  youtube?: boolean;
}) {
  if (opts.noLlm === true) return false;
  if (opts.repair === false) return false;
  if (opts.captions === false && opts.produce !== true && opts.youtube !== true) {
    return false;
  }
  return true;
}

/**
 * Caption packing per orientation (2026-08-16 v2 review, user screenshot:
 * "we can actually even have more letters at a time on the screen").
 * Landscape draws captions at 44px on a 1920px frame against portrait's
 * 64px on 1080px (`captionFontSizeFor`) — roughly 2.6× the horizontal text
 * budget (1920/44 ≈ 44 character-widths vs 1080/64 ≈ 17) — so the portrait
 * default's 3-word lines look sparse there; landscape packs 6 words over
 * 2.4s, double the core defaults. Portrait returns those defaults VERBATIM
 * — stated explicitly at the call site rather than changed in captions.ts,
 * because the core defaults are portrait's contract and its output must
 * stay byte-identical. Pure so the matrix is testable without a produce
 * run.
 */
// Moved to core (captions.ts) so the editor's live caption rebuild packs
// with the SAME matrix (cut-review rework follow-up: captions over revived
// material). Re-exported here so existing imports and tests keep working.
