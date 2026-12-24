import { resolve } from "node:path";
import { Command, InvalidArgumentError, Option } from "commander";
import { z } from "zod/v4";
import {
  AgentCliNameSchema,
  AudioEnhancePresetSchema,
  LlmEffortSchema,
  ProviderNameSchema,
  CAPTION_THEME_IDS,
  COVER_STYLE_IDS,
  CaptionThemeIdSchema,
  CoverStyleIdSchema,
  CleanupLevelSchema,
  REDACTION_STYLES,
  RESOLUTION_CHOICES,
  ResolutionChoiceSchema,
  SceneComponentIdSchema,
  SfxLevelSchema,
  type CaptionThemeId,
  type CoverStyleId,
} from "@clipyk/core";
import { expandHome } from "./paths";
import {
  compileRedactPattern,
  dictionaryFlag,
  jumpCutsFlag,
  redactStyleFlag,
  reviewFlag,
  sfxFlag,
  type ProduceOptions,
} from "./produce";
import { addWhisperOptions, concurrencyFlag, parseWhisperFlags } from "./program-helpers";

/**
 * `--caption-theme <preset>` → one of the curated caption theme IDs.
 * Parse, never coerce: a typo'd `--caption-theme neon` fails loudly naming
 * the valid presets rather than silently rendering default captions.
 */
const NAMED_ACCENT_COLORS: Record<string, string> = {
  purple: "#A855F7",
  violet: "#8B5CF6",
  blue: "#3B82F6",
  cobalt: "#60A5FA",
  cyan: "#06B6D4",
  teal: "#14B8A6",
  green: "#22C55E",
  emerald: "#10B981",
  yellow: "#FFE14D",
  amber: "#F59E0B",
  orange: "#F97316",
  red: "#EF4444",
  pink: "#EC4899",
  white: "#F8FAFC",
};

function parseAccentColor(flag: string, raw: string): string {
  const v = raw.trim().toLowerCase();
  if (NAMED_ACCENT_COLORS[v]) return NAMED_ACCENT_COLORS[v];
  if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/.test(v)) {
    if (v.length === 4) {
      return `#${v[1]}${v[1]}${v[2]}${v[2]}${v[3]}${v[3]}`.toUpperCase();
    }
    return v.toUpperCase();
  }
  throw new InvalidArgumentError(
    `${flag} wants a hex color (#A855F7) or name (${Object.keys(NAMED_ACCENT_COLORS).join(", ")}), got "${raw}"`,
  );
}

export function captionThemeFlag(v: string): CaptionThemeId {
  const parsed = CaptionThemeIdSchema.safeParse(v.trim());
  if (!parsed.success) {
    throw new InvalidArgumentError(
      `--caption-theme wants one of ${CAPTION_THEME_IDS.join(", ")}, got "${v}"`,
    );
  }
  return parsed.data;
}

function coverStyleFlag(v: string): CoverStyleId {
  const parsed = CoverStyleIdSchema.safeParse(v.trim());
  if (!parsed.success) {
    throw new InvalidArgumentError(
      `--cover-style wants one of ${COVER_STYLE_IDS.join(", ")}, got "${v}"`,
    );
  }
  return parsed.data;
}

export function registerProduceOptions(cmd: Command): Command {
  cmd
    .option("-o, --out <path>", "output video path (default: <input>.clipyk.mp4)")
    .option("--cleanup <level>", "exact | light | standard | aggressive | tight", "standard")
    .option("--transcript <path>", "inject a transcript JSON instead of running whisper")
    .option("--no-render", "stop after writing production.json / render props")
    .option(
      "--plan-only",
      "alias for --no-render: write render-props.json and scene assets without rendering",
    )
    .option(
      "--mezzanine",
      "re-encode a dense-keyframe mezzanine file before rendering (default: off)",
    )
    .option(
      "--no-mezzanine",
      "render straight from the source instead of a dense-keyframe mezzanine (default)",
    )
    .option("--noise-db <db>", "override the measured silence threshold, e.g. -30", parseFloat)
    .option("--workdir <dir>", "cache/work directory (default: <input dir>/.clipyk)")
    .option(
      "--sort <order>",
      "when <input> is a folder: order its clips before concatenating them — " +
        "name (default, plain codepoint sort, matches `ls`) or mtime (oldest first)",
      "name",
    )
    .option(
      "--aspect <ratio>",
      "output shape: 9:16 (vertical, default), 16:9 (landscape, 1920x1080), or original",
      "9:16",
    )
    .option(
      "--resolution <height>",
      "output height: 1080 (default), 1440, 2160, or auto (keep what the source has, " +
        'capped at 2160). Config key: "resolution"',
      (v: string) => {
        // Parse, never coerce (CLAUDE.md): a typo'd `--resolution 2610` must
        // not silently render 1080p, and `Number()` on "auto" is NaN.
        const normalized = v.trim().replace(/^(\d+)p$/i, "$1");
        const parsed = ResolutionChoiceSchema.safeParse(normalized);
        if (!parsed.success) {
          throw new InvalidArgumentError(
            `--resolution wants one of ${RESOLUTION_CHOICES.join(", ")}, got "${v}"`,
          );
        }
        return parsed.data;
      },
    )
    .option(
      "--crf <value>",
      'video quality CRF (Constant Rate Factor, 0–51). Lower means higher quality. Default: 18 (visually near-lossless). Config key: "crf"',
      (v: string) => {
        const n = Number.parseInt(v.trim(), 10);
        if (!Number.isFinite(n) || n < 0 || n > 51) {
          throw new InvalidArgumentError(`--crf wants an integer between 0 and 51, got "${v}"`);
        }
        return n;
      },
    )
    .option(
      "--preset <preset>",
      'x264 encoding preset (ultrafast | veryfast | fast | medium | slow | slower | veryslow). Default: veryfast. Config key: "ffmpegPreset"',
    )
    .option("--produce", "run the LLM producer brain to plan title cards & graphics", false)
    .option(
      "--clip <seconds>",
      "produce only the strongest ~N-second window of a long take (requires --produce; " +
        "a source already at or under the target is produced whole)",
      (v: string) => {
        // §93a: reject rather than coerce — `--clip 0`, negatives and typos must
        // not silently become "no clip" or NaN-length windows.
        const n = Number.parseFloat(v);
        if (!Number.isFinite(n) || n <= 0) {
          throw new InvalidArgumentError(`--clip wants a positive number of seconds, got "${v}"`);
        }
        return n;
      },
    )
    .option(
      "--clip-window <start:end>",
      "internal: the resolved highlight's word range, recorded into command.json by --clip " +
        "runs so the editor's Render replays the same window without an LLM call",
    )
    .option("--intent <text>", "what the video should be ('educational video about agents…')")
    .option(
      "--sfx",
      // No commander default, the `--watermark` contract: untyped must stay
      // UNDEFINED so the config's `sfx` key can supply it — a `false` default
      // here would make every run's flag beat the config it was written for.
      "place sound effects from the bundled pack (and any pack in ~/.clipyk/sfx) " +
        'on the beats the producer planned. Requires --produce. Config key: "sfx"',
    )
    .option(
      "--sfx-level <level>",
      "how much sound design: subtle | normal (default) | meme (unlocks the " +
        'meme-tagged sounds). Implies --sfx. Config key: "sfxLevel"',
      (v: string) => {
        // Parse, never coerce (CLAUDE.md): a typo'd `--sfx-level mem` must not
        // silently fall back to `normal` — the level decides whether a vine
        // boom can land in the video at all.
        const parsed = SfxLevelSchema.safeParse(v.trim());
        if (!parsed.success) {
          throw new InvalidArgumentError(
            `--sfx-level wants one of ${SfxLevelSchema.options.join(", ")}, got "${v}"`,
          );
        }
        return parsed.data;
      },
    )
    .option(
      "--audio-enhance <preset>",
      'clean and enhance speech audio: off (default) | clean (remove background hiss & mic rumble) | studio (denoise + de-ess + presence boost). Config key: "audioEnhance"',
      (v: string) => {
        const parsed = AudioEnhancePresetSchema.safeParse(v.trim());
        if (!parsed.success) {
          throw new InvalidArgumentError(
            `--audio-enhance wants one of ${AudioEnhancePresetSchema.options.join(", ")}, got "${v}"`,
          );
        }
        return parsed.data;
      },
    )
    .addOption(
      new Option(
        "--library-dir <dir>",
        "internal: overlay library folder (default ~/.clipyk/library)",
      ).hideHelp(),
    )
    .option(
      "--llm <provider>",
      // Must state `defaultProviderName`'s real order — the old text omitted
      // the GEMINI-first branch and promised claude-first (field report
      // 2026-08-07); the drift test in llm-help.test.ts pins the agreement.
      // Order changed 2026-08: subscription CLIs beat ambient env keys
      // (FINDINGS §132, antigravity provider).
      "antigravity | claude | claude-cli | codex-cli | gemini | mock. Default: antigravity if the agy " +
        "CLI is installed (your logged-in Google Antigravity, no API charges), else " +
        "claude-cli if the claude CLI is installed (your logged-in Claude Code — Pro/Max/Ultra " +
        "subscription, no API charges), else codex-cli if the codex CLI is installed (your logged-in " +
        "OpenAI Codex CLI, no API charges), else gemini if GEMINI_API_KEY is set, else claude " +
        "if ANTHROPIC_API_KEY is set, else claude-cli",
    )
    .option("--llm-model <id>", "override the provider's default model")
    .option(
      "--llm-effort <level>",
      "reasoning effort for antigravity, codex-cli, or gemini (low|medium|high|xhigh)",
    )
    .option(
      "--llm-fast-model <id>",
      "model for mechanical calls (repair, scene props); 'same' disables tiering",
    )
    .option(
      "--speaker <who>",
      'who is on camera, e.g. "Ahsan, host of Code with Ahsan" — helps repair recognise mangled names',
    )
    .option("--scenes <path>", "hand-authored scenes JSON (Scene[]) — no LLM in the loop")
    .option(
      "--no-llm",
      "disable all internal LLM calls (repair, producer, logo finder, scene-caption reconciliation)",
    )
    .option(
      "--agent [tool]",
      "run the full editorial, AI graphics, and --no-llm render workflow in your coding CLI (auto | antigravity | claude-code | codex | gemini-cli)",
    )
    .option(
      "--agent-prompt-only",
      "with --agent, stage BRIEF.json and PROMPT.md and print the launch command without spawning the coding CLI",
    )
    .option(
      "--screen-plan <path>",
      "deterministic screen-plan.json (zooms, spotlights, PII/secret redactions)",
    )
    .option(
      "--chapters <path>",
      "deterministic chapters.json for YouTube chapters & chunk boundaries",
    )
    .option("--cuts <path>", "deterministic cut-review JSON (approve/veto candidate cuts)")
    .option(
      "--caption-choreography <path>",
      "deterministic caption-choreography.json (phrases + word emphasis) — no LLM in the loop",
    )
    .option(
      "--sfx-plan <path>",
      "deterministic sfx-plan.json (level + placements) — no LLM in the loop",
    )
    .option(
      "--no-repair",
      "skip the ASR mishearing repair pass (captions then show the raw transcription)",
    );
  addWhisperOptions(cmd, true);
  cmd
    // COMMA-SEPARATED in one value, not variadic: a variadic option swallows
    // the optional positional [input] whenever the flag precedes the path,
    // and commander offers no way to give the positional priority.
    .option(
      "--dictionary <terms>",
      'comma-separated terms of art the speaker uses, e.g. "JSON, clipyk, Genkit" — ' +
        "biases transcription toward these spellings, vouches them for repair, and " +
        "canonicalizes their casing in captions. Replaces the config's dictionary for " +
        "this run. Needs a whisper-cli new enough to know --prompt (older builds " +
        "reject it with their own error)",
    )
    .option(
      "--force-component <id>",
      "debug: render every graphic with this component (e.g. FlowDiagram) to exercise it on real copy",
    )
    .option(
      "--source-fit <mode>",
      "cover | contain. cover (default) crops the source to fill the vertical " +
        "frame; contain shows the WHOLE frame inset against the backdrop — the " +
        "answer for a landscape take whose content matters beyond the speaker",
      "cover",
    )
    .option(
      "--source-is-edited",
      "the source is already an edited reel with burned-in text — keep clipyk's graphics off it without waiting on detection",
    )
    .option(
      "--blooper-marker <word>",
      "cut the flubbed take whenever you say this word out loud (e.g. blooper): " +
        "removal runs back to the start of the sentence it spoiled. Off unless given",
    )
    .option(
      "--collapse-retakes",
      "legacy no-op: retake collapsing runs automatically with --blooper-marker " +
        "(bloopers and retakes go hand-in-hand — no marker, no retake cuts). " +
        "Kept parseable so recorded command.json replays don't error",
      false,
    )
    // Declared as the same tri-state pair as --open-editor/--no-open-editor:
    // positive first so commander's default stays undefined ("not typed"),
    // which is what lets the config supply the default while a typed
    // --no-watermark still beats a config-on.
    .option(
      "--watermark",
      'credit the tool: a small "made with clipyk" wordmark in the top-left safe area ' +
        "(set it once with watermark: true in ~/.clipyk/config.json)",
    )
    .option("--no-watermark", "no wordmark, even when the config turns it on")
    .option(
      "--no-caption-retime",
      "time captions from the transcript's stamps instead of re-timing them on the cut audio (one extra whisper pass)",
    )
    // Same tri-state shape as --watermark above (positive declared first so
    // commander's default stays undefined = "not typed"): the config's
    // `coverInVideo` key supplies the default (resolveCoverInVideo), and a
    // typed --no-cover-in-video still beats a config-on. A separate key from
    // --cover/--no-cover, which is about WRITING the cover file at all.
    .option(
      "--cover-in-video",
      "overlay the cover image on the video's first frames, for the platforms that ignore " +
        "an uploaded cover and use frame 1. Nothing is inserted — the overlay ends at the " +
        "first spoken word (max 0.5s), so no timing moves " +
        "(set it once with coverInVideo: true in ~/.clipyk/config.json)",
    )
    .option("--no-cover-in-video", "no cover overlay, even when the config turns it on")
    // The watermark's tri-state carrying a VALUE: commander folds the pair
    // onto one key (string when typed, false for --no-color-grade, undefined
    // when neither — which is what lets overrides.json and then the config's
    // `colorGrade` decide). The value is NOT parsed here, unlike --sfx-level:
    // it may be a preset id OR a .cube filename, so an enum parse can't hold
    // it — classification and validation live at the consumer
    // (colorGradeFlagValue / resolveProductionColorGrade in produce.ts),
    // where a typo warns and the run proceeds ungraded rather than dying.
    .option(
      "--color-grade <look>",
      "color grade the footage: a preset (talking-head | teal-orange | filmic-fade | " +
        "cwa | punchy | mono) or a .cube LUT filename from ~/.clipyk/luts " +
        '(set it once with colorGrade: {"preset": "..."} in ~/.clipyk/config.json)',
    )
    .option("--no-color-grade", "no color grade, even when the config sets one")
    // Same tri-state shape as --watermark above (positive declared first so
    // commander's default stays undefined = "not typed"): the config's
    // `youtube` key supplies the default (resolveYoutube), and a typed
    // --no-youtube still beats a config-on.
    .option(
      "--youtube",
      "write a YouTube pack beside the video: SEO title options, description, hashtags " +
        "and comma-separated tags (<out>.youtube.md), plus an AI thumbnail " +
        "(set it once with youtube: true in ~/.clipyk/config.json)",
    )
    .option("--no-youtube", "no YouTube pack, even when the config turns it on")
    .option(
      "--portrait <path>",
      "your portrait photo, the likeness reference for the --youtube AI thumbnail " +
        "(default: `portrait` in ~/.clipyk/config.json; without one the frame-grab " +
        "cover stands)",
    )
    .option(
      "--audience <text>",
      'who watches the channel, e.g. "junior web devs learning AI tooling" — steers ' +
        "the --youtube pack's titles/tags and the AI thumbnail's concept " +
        "(default: `audience` in ~/.clipyk/config.json)",
    )
    .option(
      "--thumbnail-brief <text>",
      "a standing instruction the AI thumbnail concept must honor, e.g. " +
        '"always show the terminal, never stock imagery" ' +
        "(default: `thumbnailBrief` in ~/.clipyk/config.json)",
    )
    // Same tri-state shape as --watermark above (positive declared first so
    // commander's default stays undefined = "not typed"), though captions
    // have no config key to fill the gap: the tri-state exists so
    // command.json can pin the resolved flag state for replay determinism
    // (recordedProduceArgs) — a bare boolean default would make "not typed"
    // and "typed --captions" indistinguishable to the pin.
    .option(
      "--captions",
      "burned-in captions — already the default; exists so a recorded replay can pin the state",
    )
    .option(
      "--no-captions",
      "no burned-in captions. The CTA keyword styling rides the caption track, so it goes too",
    )
    .option(
      "--caption-theme <preset>",
      'visual caption preset: default | founder | punch | boxed | minimal | creator (config key: "captionTheme")',
      captionThemeFlag,
    )
    .option(
      "--accent <color>",
      'primary accent color for captions and cards: hex (#A855F7) or name (purple, blue, green, yellow, red, ...). Config key: "theme.accent"',
      (v: string) => parseAccentColor("--accent", v),
    )
    .option(
      "--accent2 <color>",
      'secondary accent color for graphic cards: hex (#FF5E5E) or name (purple, blue, green, yellow, red, ...). Config key: "theme.accent2"',
      (v: string) => parseAccentColor("--accent2", v),
    )
    .option(
      "--choreograph-captions",
      'use the fast LLM to group captions into semantic phrases and emphasize key words (config key: "choreographCaptions")',
    )
    .option(
      "--no-choreograph-captions",
      "disable AI caption choreography, even when the config turns it on",
    )
    // A tri-state like --watermark/--captions above, but on TWO commander
    // keys instead of one: the positive is spelled --add-jump-cuts (bare
    // "--jump-cuts" would read as adding CUTS, not the concealing zooms), so
    // commander cannot fold the pair onto one key — --no-jump-cuts creates
    // `jumpCuts` defaulting TRUE, --add-jump-cuts lands on `addJumpCuts`,
    // and the action below reunites them via jumpCutsFlag, reading
    // getOptionValueSource to tell a typed --no-jump-cuts from the default.
    .option(
      "--add-jump-cuts",
      "force the subtle punch-in zooms that conceal jump cuts (already the default). " +
        "The face-only guard still applies — a screen share is never punched, because " +
        "the zoom slides its content — this only beats a config that turns them off",
    )
    .option(
      "--no-jump-cuts",
      "no punch-in zooms at cut boundaries. Narrower than --no-zoom, which kills ALL " +
        "camera motion (the idle push included), not just the cut punch-in",
    )
    .option(
      "--subject-tracking",
      "measure whether each span is face or screen (spawns ffmpeg face detection per span). " +
        "Default is off — all spans share the whole-take verdict",
    )
    // Cover is OPT-IN (2026-09-28): `--cover <path>` is the only way ON, so an
    // untyped run, the wizard (which never emits a cover flag) and the editor's
    // Render replay all render no cover unless a path was typed. The explicit
    // `false` third argument is the whole mechanism — commander otherwise
    // defaults a `--no-*` option to `true` (the pre-flip ON), and that default
    // is what `opts.cover` is read from. `--no-cover` stays declared as the
    // spelling that is now a no-op: recorded command.json replays and scripts
    // typed before the flip must keep parsing, which is the collapse-retakes
    // precedent.
    .option(
      "--no-cover",
      "no cover image beside the video (that is the default; --cover <path> writes one)",
      false,
    )
    .option(
      "--no-zoom",
      "static camera: no idle push, no cut punch-in — for close framings where " +
        "any motion crops the head. Per-scene control stays in the editor (autoZoom)",
    )
    .option("--cover <path>", "write the cover image to <path>, e.g. --cover reel.cover.jpg")
    .option(
      "--cover-style <style>",
      'cover layout style: banner (default) | pill (config key: "coverStyle")',
      coverStyleFlag,
    )
    .option(
      "--cover-text-reset",
      "use this run's generated cover headline even if `clipyk cover --text` set one — " +
        "that headline is user-owned and kept by default (deleting cover.json does the same)",
    )
    .option("--open-editor", "open the editor when the run finishes")
    .option(
      "--no-open-editor",
      "don't open the editor, and don't ask (overrides openEditorAfterProduce)",
    )
    // Implies --no-render and forces the editor open — resolved by reviewFlag
    // in the action, where typing --no-render alongside it is agreement and
    // --no-open-editor is the loud contradiction.
    .option(
      "--review",
      "produce without rendering, then open the editor to review the cut before rendering once",
    )
    .option(
      "--editor-port <n>",
      "port for the editor started by --open-editor",
      (v) => Number.parseInt(v, 10),
      5174,
    )
    // No default: undefined = "not typed" is what lets the config's
    // renderConcurrency (and then the cpus-2 guess) supply the value —
    // resolveRenderConcurrency owns the precedence. Recorded runs need nothing
    // special to replay it: command.json stores the argv verbatim
    // (recordedProduceArgs), so a typed --concurrency is already in there, and
    // the editor's Render replays it through THIS parse.
    .option(
      "--concurrency <n>",
      "how many browser tabs render frames in parallel (default: CPU cores - 2, " +
        "floor 2). Turn it DOWN if the render logs 'The browser crashed while " +
        "rendering frame N' — that is the whole browser running out of memory, " +
        "not one frame failing",
      concurrencyFlag,
    )
    // Tri-state like --watermark/--captions (positive declared first so
    // commander's default stays undefined = "not typed"): auto credential OCR
    // is OPT-IN (default OFF) — `--redact` enables the scan, and `--no-redact`
    // stays parseable for older scripts/replays while keeping it off.
    .option(
      "--redact",
      "scan frames with OCR to blur/redact exposed API keys and credentials (default: off)",
    )
    .option(
      "--redact-pii",
      "also redact personal identifiable data (emails, phone numbers, IPs, credit cards, home usernames); implies --redact",
    )
    .option(
      "--screen-taste",
      "run the Screen Taste Director (LLM + OCR) to plan screen-recording zooms, spotlight highlights, and contextual PII blur",
    )
    .option(
      "--instructions <path>",
      "path to a Markdown taste/editing guide (e.g. INSTRUCTIONS.md) for the Screen Taste Director",
    )
    .option(
      "--no-redact",
      "disable automatic credential OCR detection (default; manual overrides still apply)",
    )
    .option(
      "--redact-style <style>",
      `redaction style for detected credentials: ${REDACTION_STYLES.join(" | ")} (default: blur)`,
      (v: string) => {
        // Parse, never coerce (AGENTS.md): reject typos loudly rather than
        // silently falling back to blur.
        try {
          return redactStyleFlag(v);
        } catch (err) {
          throw new InvalidArgumentError(err instanceof Error ? err.message : String(err));
        }
      },
      "blur",
    )
    .option(
      "--redact-text <text>",
      "literal secret text to redact in addition to built-in patterns (repeatable; commas preserved)",
      (val: string, prev: string[] | undefined) => [...(prev ?? []), val],
    )
    .option(
      "--redact-pattern <regex>",
      "custom regular expression to redact in addition to built-in patterns (repeatable)",
      (val: string, prev: string[] | undefined) => {
        try {
          compileRedactPattern(val);
        } catch (err) {
          throw new InvalidArgumentError(err instanceof Error ? err.message : String(err));
        }
        return [...(prev ?? []), val];
      },
    );
  return cmd;
}

function resolveAspectFlag(raw: unknown): "16:9" | "original" | "9:16" {
  if (raw === "16:9") return "16:9";
  if (raw === "original") return "original";
  return "9:16";
}

function parseValidatedProduceEnums(opts: Record<string, any>) {
  return {
    cleanup: CleanupLevelSchema.parse(opts.cleanup),
    provider: typeof opts.llm === "string" ? ProviderNameSchema.parse(opts.llm) : undefined,
    agent:
      opts.agent === true
        ? ("auto" as const)
        : typeof opts.agent === "string"
          ? AgentCliNameSchema.parse(opts.agent)
          : undefined,
    llmEffort: opts.llmEffort ? LlmEffortSchema.parse(opts.llmEffort) : undefined,
    forceComponent: opts.forceComponent
      ? SceneComponentIdSchema.parse(opts.forceComponent)
      : undefined,
    sourceFit: z.enum(["cover", "contain"]).parse(opts.sourceFit),
    sort: z.enum(["name", "mtime"]).parse(opts.sort),
  };
}

function resolveOptionalPath(value: unknown): string | undefined {
  return typeof value === "string" ? resolve(expandHome(value)) : undefined;
}

export function parseProduceCommandOpts(
  opts: Record<string, any>,
  command: Command,
): {
  produceOpts: ProduceOptions;
  render: boolean;
  openEditor: boolean | undefined;
  aspect: "16:9" | "original" | "9:16";
} {
  const enums = parseValidatedProduceEnums(opts);
  const { whisperLanguage, whisperBackend, groq } = parseWhisperFlags(opts);
  const sortExplicit = command.getOptionValueSource("sort") === "cli";
  const jumpCuts = jumpCutsFlag(
    opts.addJumpCuts,
    command.getOptionValueSource("jumpCuts") === "cli",
  );
  const renderRequested = opts.planOnly === true ? false : opts.render;
  const { render, openEditor } = reviewFlag(opts.review === true, renderRequested, opts.openEditor);
  const aspect = resolveAspectFlag(opts.aspect);

  const produceOpts: ProduceOptions = {
    out: opts.out,
    cleanup: enums.cleanup,
    transcript: opts.transcript,
    render,
    review: opts.review === true,
    mezzanine: opts.mezzanine === true,
    workdir: opts.workdir,
    sort: enums.sort,
    sortExplicit,
    aspect,
    noiseDb: opts.noiseDb,
    produce: opts.produce,
    intent: opts.intent,
    sfx: sfxFlag(opts.sfx, opts.sfxLevel),
    sfxLevel: opts.sfxLevel,
    libraryDir: opts.libraryDir !== undefined ? resolve(expandHome(opts.libraryDir)) : undefined,
    audioEnhance: opts.audioEnhance,
    provider: enums.provider,
    agent: enums.agent,
    agentPromptOnly: opts.agentPromptOnly === true ? true : undefined,
    llmModel: opts.llmModel,
    llmFastModel: opts.llmFastModel,
    llmEffort: enums.llmEffort,
    speaker: opts.speaker,
    scenes: opts.scenes,
    repair: opts.repair,
    noLlm: opts.llm === false ? true : undefined,
    screenPlan: resolveOptionalPath(opts.screenPlan),
    chapters: resolveOptionalPath(opts.chapters),
    cuts: resolveOptionalPath(opts.cuts),
    captionChoreography: resolveOptionalPath(opts.captionChoreography),
    sfxPlan: resolveOptionalPath(opts.sfxPlan),
    whisperModel: opts.whisperModel,
    whisperLanguage,
    whisperTranslate: opts.whisperTranslate === true,
    whisperBackend,
    groq,
    dictionary: dictionaryFlag(opts.dictionary),
    forceComponent: enums.forceComponent,
    sourceIsEdited: opts.sourceIsEdited === true,
    blooperMarker: opts.blooperMarker,
    collapseRetakes: opts.collapseRetakes,
    sourceFit: enums.sourceFit,
    zoom: opts.zoom,
    watermark: opts.watermark,
    captionRetime: opts.captionRetime,
    coverInVideo: opts.coverInVideo,
    colorGrade: opts.colorGrade,
    youtube: opts.youtube,
    portrait: opts.portrait,
    audience: opts.audience,
    thumbnailBrief: opts.thumbnailBrief,
    captions: opts.captions,
    captionTheme: opts.captionTheme,
    accent: opts.accent,
    accent2: opts.accent2,
    choreographCaptions: opts.choreographCaptions,
    jumpCuts,
    subjectTracking: opts.subjectTracking === true,
    cover: opts.cover !== false,
    coverPath: typeof opts.cover === "string" ? opts.cover : undefined,
    coverStyle: opts.coverStyle,
    coverTextReset: opts.coverTextReset === true,
    clip: opts.clip,
    clipWindow: opts.clipWindow,
    concurrency: opts.concurrency,
    resolution: opts.resolution,
    preset: opts.preset,
    crf: opts.crf,
    redact: opts.redact ?? (opts.redactPii === true ? true : undefined),
    redactPii: opts.redactPii === true ? true : undefined,
    screenTaste: opts.screenTaste === true ? true : undefined,
    instructions: resolveOptionalPath(opts.instructions),
    redactStyle: opts.redactStyle,
    redactText: opts.redactText,
    redactPattern: opts.redactPattern,
  };
  return { produceOpts, render, openEditor, aspect };
}
