import { createHash } from "node:crypto";
import { basename, extname, isAbsolute, join } from "node:path";
import {
  AudioEnhancePreset,
  AudioEnhancePresetSchema,
  CAPTION_THEME_IDS,
  COVER_STYLE_IDS,
  CaptionThemeIdSchema,
  CoverStyleIdSchema,
  CONFIG_DIR,
  REDACTION_STYLES,
  RedactionStyleSchema,
  RESOLUTION_CHOICES,
  ResolutionChoiceSchema,
  resolveColorGrade,
  SfxLevelSchema,
  wallpaperFile,
  wallpaperIndex,
  type CaptionThemeId,
  type CoverStyleId,
  type ColorGrade,
  type RedactionStyle,
  type ResolutionChoice,
  type ResolvedRedaction,
  type SfxLevel,
} from "@ossclip/core";
import { artifactPath, expandHome } from "../paths";

export function resolveWatermark(
  flag: boolean | undefined,
  configValue: boolean | undefined,
): boolean {
  return flag ?? configValue === true;
}

/**
 * The effective `--resolution` — `resolveWatermark`'s precedence verbatim: a
 * TYPED flag always wins, and only then does the config supply the default.
 *
 * The config side is ZOD-PARSED rather than trusted: `loadConfig` hands back
 * whatever the hand-editable JSON held, and an unparsed `"4k"` would reach
 * `Number("4k")` inside `resolveOutputFrame` as NaN and size the whole render
 * off it. A malformed value earns one warning naming the key and falls back
 * to 1080 — the value every existing run already produces, so a typo costs a
 * message rather than a surprise 4K render (CLAUDE.md: parse, never coerce).
 * Pure, so the flag × config matrix is testable without a config file.
 */
export function resolveResolution(
  flag: ResolutionChoice | undefined,
  configValue: unknown,
): ResolutionChoice {
  if (flag !== undefined) return flag;
  if (configValue === undefined) return "1080";
  const parsed = ResolutionChoiceSchema.safeParse(configValue);
  if (parsed.success) return parsed.data;
  console.log(
    `⚠ config resolution ignored — expected one of ${RESOLUTION_CHOICES.join(", ")}, using 1080`,
  );
  return "1080";
}

/**
 * The effective `--cover-in-video` switch — resolveWatermark's semantics
 * verbatim: a TYPED flag always wins (so `--no-cover-in-video` beats a
 * config-on), and only then does the config supply the default. The config
 * side is `=== true`, never truthiness: a hand-edited `"coverInVideo": "yes"`
 * must not coerce an overlay onto the first frames of every render
 * (parse-don't-coerce, CLAUDE.md). Pure, so the whole flag × config matrix is
 * testable without a config file on disk.
 */
export function resolveCoverInVideo(
  flag: boolean | undefined,
  configValue: boolean | undefined,
): boolean {
  return flag ?? configValue === true;
}

/**
 * `--color-grade`'s value classified into the ColorGradeSchema shape: a value
 * ending in `.cube` names a LUT file in `~/.ossclip/luts`, anything else
 * names a preset. Sniffed by extension rather than split into two flags
 * because the user already knows which they typed — `kodak.cube` cannot be a
 * preset id (presets never carry a dot) and a preset id cannot be a LUT
 * (`.cube` is the one format the parser reads), so the classification is
 * lossless. Case-insensitive on the extension: `KODAK.CUBE` is the same file
 * on the case-preserving filesystems the LUT dir lives on. Validation is NOT
 * here — the shape goes through `resolveColorGrade` like every other layer.
 */
function colorGradeFlagValue(value: string): { preset?: string; lut?: string } {
  return value.toLowerCase().endsWith(".cube") ? { lut: value } : { preset: value };
}

/**
 * The effective color grade across all three surfaces — override > flag >
 * config, `resolveWatermark`'s typed-beats-config precedence grown one layer:
 * the overrides doc is the editor's per-project say, so it beats even a typed
 * flag (the `resolveSrcTimingPins` rationale — a per-project decision made in
 * the editor outranks a per-run flag, never merges with it). An explicit
 * `false` at a switching layer (`colorGrade: false` in the doc, or a typed
 * `--no-color-grade`) is OFF, not fall-through: "no grade" is a decision, and
 * letting a lower layer overrule it would make the disable impossible to
 * express.
 *
 * Every layer is validated through `resolveColorGrade`, and an INVALID layer
 * is ignored — warned about by name, then the NEXT layer applies (decision
 * 2026-08-30): the alternative, an invalid override going all the way to
 * "off", would let one stale editor write silently strip the config grade a
 * channel's whole look depends on. Warnings are RETURNED, not printed
 * (`resolveSfxLevel`'s shape), so the whole matrix is testable without a TTY.
 * `source` names the winning layer so the ▸ line can say where a grade came
 * from — the watermark's "(from config; --no-… overrides)" visibility rule.
 */
function tryColorGradeLayer(
  raw: unknown,
  label: string,
  source: "override" | "flag" | "config",
  warnings: string[],
): { grade?: ColorGrade; source?: "override" | "flag" | "config"; warnings: string[] } | null {
  const r = resolveColorGrade(raw, label);
  if (r.grade) return { grade: r.grade, source, warnings };
  if (r.warning) warnings.push(r.warning);
  return null;
}

export function resolveProductionColorGrade(p: {
  override: ColorGrade | false | undefined;
  flag: string | false | undefined;
  config: unknown;
}): { grade?: ColorGrade; source?: "override" | "flag" | "config"; warnings: string[] } {
  const warnings: string[] = [];
  if (p.override === false) return { warnings };
  if (p.override !== undefined) {
    const hit = tryColorGradeLayer(p.override, "overrides.json", "override", warnings);
    if (hit) return hit;
  }
  if (p.flag === false) return { warnings };
  if (p.flag !== undefined) {
    const hit = tryColorGradeLayer(colorGradeFlagValue(p.flag), "--color-grade", "flag", warnings);
    if (hit) return hit;
  }
  return tryColorGradeLayer(p.config, "config", "config", warnings) ?? { warnings };
}

export function sfxFlag(
  sfx: boolean | undefined,
  sfxLevel: SfxLevel | undefined,
): boolean | undefined {
  return sfxLevel !== undefined ? true : sfx;
}

/**
 * The effective `--sfx` switch — `resolveCoverInVideo`'s semantics verbatim: a
 * TYPED flag wins, and only then does the config's `sfx` supply the default,
 * `=== true` rather than truthy so a hand-edited `"sfx": "yes"` cannot coerce
 * sound effects onto every render.
 */
export function resolveSfx(flag: boolean | undefined, configValue: unknown): boolean {
  return flag ?? configValue === true;
}

/**
 * The effective `--choreograph-captions` switch: a typed flag wins (`--no-choreograph-captions`
 * beats config-on), and only then does the config's `choreographCaptions` supply the default
 * (`=== true`, never truthy).
 */
export function resolveChoreographCaptions(
  flag: boolean | undefined,
  configValue: unknown,
): boolean {
  return flag ?? configValue === true;
}

/**
 * The effective caption theme across all three surfaces:
 * `override > flag > config > "default"`.
 * Also returns `baseTheme` (the pre-override resolution from `flag > config > "default"`)
 * so `render-props.json` and `command.json` can preserve the CLI/config baseline.
 */
export function resolveProductionCaptionTheme(p: {
  override?: CaptionThemeId;
  flag?: CaptionThemeId;
  config?: unknown;
}): {
  theme: CaptionThemeId;
  baseTheme: CaptionThemeId;
  source?: "override" | "flag" | "config";
  warning?: string;
} {
  let baseTheme: CaptionThemeId = "default";
  let baseSource: "flag" | "config" | undefined;
  let warning: string | undefined;

  if (p.flag !== undefined) {
    baseTheme = p.flag;
    baseSource = "flag";
  } else if (p.config !== undefined) {
    const parsed = CaptionThemeIdSchema.safeParse(p.config);
    if (parsed.success) {
      baseTheme = parsed.data;
      baseSource = "config";
    } else {
      warning = `⚠ config captionTheme ignored — expected one of ${CAPTION_THEME_IDS.join(", ")}, using default`;
    }
  }

  if (p.override !== undefined) {
    return {
      theme: p.override,
      baseTheme,
      source: "override",
      ...(warning ? { warning } : {}),
    };
  }

  return {
    theme: baseTheme,
    baseTheme,
    ...(baseSource ? { source: baseSource } : {}),
    ...(warning ? { warning } : {}),
  };
}

export function logCaptionThemeResolution(res: ReturnType<typeof resolveProductionCaptionTheme>): void {
  if (res.warning) console.log(res.warning);
  if (res.theme === "default") return;
  const note =
    res.source === "config"
      ? " (from config; --caption-theme overrides)"
      : res.source === "override"
        ? " (from overrides.json)"
        : "";
  console.log(`▸ caption theme: ${res.theme}${note}`);
}

/**
 * The effective `--sfx-level`. `resolveLlmEffort`'s shape — the warning is
 * RETURNED, not printed, so the resolution stays pure — and its precedence: a
 * typed flag beats a config key, and a malformed config key costs a warning
 * and the default rather than a coerced level. The default matters: `meme`
 * unlocks the meme-tagged sounds, so a typo must never fall UP into it.
 */
export function resolveSfxLevel(
  flag: SfxLevel | undefined,
  configValue: unknown,
): { level: SfxLevel; warning?: string } {
  if (flag !== undefined) return { level: flag };
  if (configValue === undefined) return { level: "normal" };
  const parsed = SfxLevelSchema.safeParse(configValue);
  if (parsed.success) return { level: parsed.data };
  return {
    level: "normal",
    warning: `⚠ config sfxLevel ignored — expected ${SfxLevelSchema.options.join("|")}, using normal`,
  };
}

/**
 * The effective audio enhancement preset. Typed flag beats config key;
 * malformed config earns a warning and falls back to "off". Pure so it can be tested without a TTY.
 */
export function resolveAudioEnhance(
  flag: AudioEnhancePreset | undefined,
  configValue: unknown,
): { enhance: AudioEnhancePreset; warning?: string } {
  if (flag !== undefined) return { enhance: flag };
  if (configValue === undefined) return { enhance: "off" };
  const parsed = AudioEnhancePresetSchema.safeParse(configValue);
  if (parsed.success) return { enhance: parsed.data };
  return {
    enhance: "off",
    warning: `⚠ config audioEnhance ignored — expected ${AudioEnhancePresetSchema.options.join("|")}, using off`,
  };
}

/**
 * What `sfx-<key>.json` holds: the normalized plan plus the accounting a
 * cached re-run would otherwise have to invent — `planned` is the count the
 * MODEL returned, which nothing on disk could re-derive, and `issues` are the
 * planning drops the report explains the shortfall with (the beat-sheet
 * cache's `graphics`/`issues` rule, §78).
 *
 * Parsed on read, never trusted: a workdir file is as hand-editable as
 * anything else here, and a mangled one must cost a re-plan, not a crash.
 */

export function coverInVideoCandidates(p: {
  provenanceOut?: string | null;
  outPath: string;
}): string[] {
  const out: string[] = [];
  if (p.provenanceOut) out.push(p.provenanceOut);
  out.push(artifactPath(p.outPath, ".cover.jpg"));
  return out;
}

/**
 * Fixed subfolder the staged cover overlay lands in, never the public dir's
 * root — `SIDE_IMAGE_SUBDIR`'s reasoning applied to a file produce names
 * itself. The rule predates the public dir becoming the workdir
 * (2026-09-28); it used to be about not overwriting a file of the user's
 * beside their input, and is now about not shadowing a pipeline artifact in
 * the workdir root (`linkRenderSource`'s link, `render-raw.mp4`). Nothing
 * else writes into this subfolder, so a collision is impossible by
 * construction either way.
 */
const COVER_IN_VIDEO_SUBDIR = "cover-in-video";

/**
 * The staged overlay's SERVED name, from the cover image being copied. Keeps
 * the source's own extension (lowercased) so a `.png` cover is not served as
 * a `.jpg`, and stays POSIX-literal — never `path.join` — because this string
 * is a URL read back by `staticFile()` and the editor's `/media/` mount, both
 * of which split on `/` only (sideImageDestRel's Windows lesson).
 */
export function coverInVideoFileName(source: string): string {
  return `${COVER_IN_VIDEO_SUBDIR}/cover${extname(source).toLowerCase()}`;
}

/**
 * The effective `--youtube` switch — resolveWatermark's semantics verbatim:
 * a TYPED flag always wins (so `--no-youtube` beats a config-on), and only
 * then does the config supply the default. The config side is `=== true`,
 * never truthiness, for the same parse-don't-coerce reason: the value comes
 * from a hand-editable JSON file loadConfig doesn't zod-parse, and a typo'd
 * `"youtube": "no"` must not switch a metadata+thumbnail pipeline ON. Off is
 * the only safe reading of anything malformed for an opt-in extra. Pure so
 * the flag × config matrix is testable without a config file on disk.
 */
/**
 * Where a bundled wallpaper's bytes live inside the installed editor page
 * dir, or `undefined` when the name is not one of the catalog (or there is
 * no page dir to look in).
 *
 * The path is REBUILT from a validated index rather than joined from the
 * stored string, and that is the whole point: `overrides.json` is
 * hand-editable, so joining its `file` straight onto the package dir would
 * let `wallpapers/../../../etc/passwd` walk out of it. Only 1..17 survive
 * `wallpaperIndex`, so the join has nothing to interpolate but a number —
 * the stored string is never read again after the index comes back.
 */
export function frameWallpaperSource(
  file: string,
  pageDir: string | null | undefined,
): string | undefined {
  const n = wallpaperIndex(file);
  if (n === 0 || pageDir === null || pageDir === undefined) return undefined;
  return join(pageDir, wallpaperFile(n));
}

export function resolveYoutube(
  flag: boolean | undefined,
  configValue: boolean | undefined,
): boolean {
  return flag ?? configValue === true;
}

/**
 * Parse `--redact-style` with zod, never coercing: a typo'd `--redact-style blr`
 * must fail loudly naming the allowed styles rather than silently falling back.
 */
export function redactStyleFlag(value: string): RedactionStyle {
  const parsed = RedactionStyleSchema.safeParse(value.trim());
  if (!parsed.success) {
    throw new Error(`--redact-style wants one of ${REDACTION_STYLES.join(", ")}, got "${value}"`);
  }
  return parsed.data;
}

/**
 * Validate and compile a `--redact-pattern` regular expression. Rejecting an
 * invalid or empty pattern up front prevents silently shipping unredacted
 * credentials or crashing mid-pipeline after expensive transcription.
 */
export function compileRedactPattern(raw: string): RegExp {
  if (raw.length === 0) {
    throw new Error("--redact-pattern wants a non-empty regular expression");
  }
  try {
    return new RegExp(raw);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`--redact-pattern invalid regex "${raw}": ${msg}`);
  }
}

/**
 * Merge auto-detected credential redactions with manual `overrides.json`
 * entries. Manual entries override auto entries sharing the same `id`, and
 * additional manual regions are appended.
 */

/**
 * Format the single `▸ redactions:` run-log line. Pure so every branch
 * (disabled, none found, cut away, manual-only, active styles) stays
 * testable without running ffmpeg or OCR.
 */
export function shouldRunOcrScan(redactEnabled: boolean, redactPii?: boolean): boolean {
  return redactEnabled || redactPii === true;
}

export function formatRedactionStatus(opts: {
  enabled: boolean;
  autoCount: number;
  resolved: readonly ResolvedRedaction[];
}): string {
  if (opts.resolved.length === 0) {
    if (!opts.enabled) return "▸ redactions: off (--redact to scan)";
    if (opts.autoCount > 0) {
      return `▸ redactions: ${opts.autoCount} detected in cut footage, 0 in output`;
    }
    return "▸ redactions: none found";
  }
  const styles = [...new Set(opts.resolved.map((r) => r.style))].join(", ");
  if (!opts.enabled) {
    return `▸ redactions: ${opts.resolved.length} manual region(s) (${styles})`;
  }
  const verb = styles === "blur" ? "blurred" : styles === "pixelate" ? "pixelated" : "redacted";
  return `▸ redactions: ${opts.resolved.length} region(s) ${verb} (${styles})`;
}

/**
 * The effective `--llm-effort` — reasoning effort for the antigravity
 * provider's `agy --effort` flag (§143: exposed after the hang incident;
 * untested at real scale whether it moves the hang, but the knob existed and
 * we passed nothing). A TYPED flag always wins, and it arrives already
 * zod-parsed by program.ts; only the config value is checked here — the
 * `dictionary` posture, since it comes from hand-editable JSON loadConfig
 * doesn't zod-parse: exactly low|medium|high, or one warning and agy's
 * default, never a coerced effort level. Pure so the flag × config matrix is
 * testable without a config file on disk.
 */

export function resolveCoverStyle(
  flag: CoverStyleId | undefined,
  config: string | undefined,
): CoverStyleId {
  if (flag !== undefined) return flag;
  if (config !== undefined) {
    const parsed = CoverStyleIdSchema.safeParse(config);
    if (parsed.success) return parsed.data;
    console.log(
      `⚠ config coverStyle ignored — expected one of ${COVER_STYLE_IDS.join(", ")}, using banner`,
    );
  }
  return "banner";
}
