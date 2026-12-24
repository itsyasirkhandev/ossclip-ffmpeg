import { resolve } from "node:path";
import { expandHome } from "../paths";
import type { ClipykConfig, GradePresetId, LutLibraryItem } from "@clipyk/core";
import { MODELS, bareWhisperModelName, modelImpliedLanguage } from "../setup/manifest";

export type ExtraCategory =
  | "Captions & Language"
  | "Look & Framing"
  | "Audio & SFX"
  | "Privacy & Screen"
  | "Cover, Clip & YouTube"
  | "Engine";

const EXTRAS = [
  // Captions & Language
  {
    value: "captionTheme",
    category: "Captions & Language",
    label: "Pick a caption theme (founder, punch, boxed, minimal, creator)",
    hint: "--caption-theme",
  },
  {
    value: "choreographCaptions",
    category: "Captions & Language",
    label: "Choreograph captions into semantic phrases with AI",
    hint: "--choreograph-captions",
  },
  {
    value: "captionsOff",
    category: "Captions & Language",
    label: "Turn the burned-in captions off",
    hint: "--no-captions",
  },
  {
    value: "groq",
    category: "Captions & Language",
    label: "Use Groq cloud Whisper for fast transcription",
    hint: "--groq",
  },
  {
    value: "whisperModel",
    category: "Captions & Language",
    label: "Pick a local transcription model & language",
    hint: "--whisper-model",
  },
  {
    value: "whisperTranslate",
    category: "Captions & Language",
    label: "Translate speech into English captions",
    hint: "--whisper-translate",
  },
  {
    value: "speaker",
    category: "Captions & Language",
    label: "Say who is on camera",
    hint: "--speaker",
  },
  {
    value: "dictionary",
    category: "Captions & Language",
    label: "Add custom terms/brand names for accurate spelling",
    hint: "--dictionary",
  },
  // Retake collapse is deliberately NOT an entry (2026-08-16): it runs
  // automatically with --blooper-marker and never otherwise
  // (inferredRetakesEnabled, produce.ts), and the user asked for it not to
  // be exposed as its own knob — the marker entry below IS the switch.
  {
    value: "blooperMarker",
    category: "Captions & Language",
    label: "Cut flubbed takes on a spoken word",
    hint: "--blooper-marker",
  },

  // Look & Framing
  {
    value: "sourceFit",
    category: "Look & Framing",
    label: "Show the whole frame instead of cropping",
    hint: "--source-fit contain",
  },
  {
    value: "colorGrade",
    category: "Look & Framing",
    label: "Apply a color grade preset or .cube LUT",
    hint: "--color-grade",
  },
  {
    value: "jumpCutsOff",
    category: "Look & Framing",
    label: "No punch-in zooms at cuts",
    hint: "--no-jump-cuts",
  },
  {
    value: "zoomOff",
    category: "Look & Framing",
    label: "Static camera (disable all auto zoom & idle push)",
    hint: "--no-zoom",
  },
  {
    value: "subjectTracking",
    category: "Look & Framing",
    label: "Track subject per span (face vs screen)",
    hint: "--subject-tracking",
  },
  {
    value: "sourceIsEdited",
    category: "Look & Framing",
    label: "Source already has burned-in text",
    hint: "--source-is-edited",
  },

  // Audio & SFX
  {
    value: "audioEnhance",
    category: "Audio & SFX",
    label: "Enhance speech audio (clean / studio)",
    hint: "--audio-enhance",
  },
  // Watermark/youtube polarity: OFF is the default and the entry only ever
  // turns it ON — `--no-sfx` does not exist (program.ts declares `--sfx`
  // alone so the config's `sfx` key can still supply it), so there is no OFF
  // spelling to mirror in a second entry.
  {
    value: "sfx",
    category: "Audio & SFX",
    label: "Add sound effects (whoosh, ding…)",
    hint: "--sfx",
  },

  // Privacy & Screen
  {
    value: "screenTaste",
    category: "Privacy & Screen",
    label: "AI screen director: zoom, spotlight highlights & contextual PII blur",
    hint: "--screen-taste",
  },
  {
    value: "redact",
    category: "Privacy & Screen",
    label: "Blur exposed API keys & tokens (OCR scan)",
    hint: "--redact",
  },
  {
    value: "redactPii",
    category: "Privacy & Screen",
    label: "Blur personal identifiable data (emails, phones, IPs, cards, usernames)",
    hint: "--redact-pii",
  },

  // Cover, Clip & YouTube
  {
    value: "graphicsClip",
    category: "Cover, Clip & YouTube",
    label: "Only the strongest N seconds of a long take",
    hint: "--clip",
  },
  {
    value: "cover",
    category: "Cover, Clip & YouTube",
    label: "Generate a cover image file (banner / pill)",
    hint: "--cover",
  },
  {
    value: "coverInVideo",
    category: "Cover, Clip & YouTube",
    label: "Overlay cover image on opening frames",
    hint: "--cover-in-video",
  },
  // The hint says the approval part out loud (thumbnail UX, 2026-08-16):
  // ticking this adds an interactive stop before the render, and a surprise
  // prompt mid-run reads as a hang to someone who didn't expect it.
  {
    value: "youtube",
    category: "Cover, Clip & YouTube",
    label: "YouTube pack: SEO metadata + AI thumbnail",
    hint: "--youtube · you approve the thumbnail concept before render",
  },
  {
    value: "watermark",
    category: "Cover, Clip & YouTube",
    label: 'Credit the tool with a small "made with clipyk"',
    hint: "--watermark",
  },

  // Engine
  {
    value: "agent",
    category: "Engine",
    label: "Run full workflow in your coding CLI (Antigravity, Claude Code, Codex, Gemini CLI)",
    hint: "--agent · uses your subscription's latest model + custom AI graphics",
  },
  {
    value: "llm",
    category: "Engine",
    label: "Choose the LLM provider & model",
    hint: "--llm",
  },
] as const;

export interface ExtraOption {
  value: (typeof EXTRAS)[number]["value"];
  category: ExtraCategory;
  label: string;
  hint: string;
}

/**
 * `produce.ts`'s own §93b guard throws "--clip needs the producer's
 * editorial judgement: add --produce" whenever `--clip` shows up without
 * `--produce`. Offering "Only the strongest N seconds" to someone who just
 * answered "no" to graphics is offering a menu item that is a guaranteed
 * error nine prompts later — so the clip extra is only ever listed once
 * graphics is already on. Exported and kept pure so this can be asserted
 * without a TTY.
 *
 * The sfx entry is gated on the same precedent (2026-08-29). Sound effects
 * are placed against the producer's beat sheet, so a `--sfx` run without
 * `--produce` reaches produce.ts's own "sound effects are placed against the
 * producer's beat sheet — add --produce" warning and renders silent (a
 * previous run's plan in the workdir is the only thing that saves it, which
 * is not something a menu can promise). A guaranteed-inert menu item is the
 * same broken offer as the clip one, softer only in that it warns instead of
 * throwing — so it is only ever listed once graphics is already on.
 *
 * `watermarkFromConfig` (review, minor a): on a config-on machine the
 * watermark entry sits UNCHECKED while the credit will render anyway —
 * unchecked is "don't emit the flag", not "off", and the multiselect has no
 * way to say the second thing. The honest cheap fix is to say so in the
 * entry's own hint rather than pre-checking it (a pre-check would emit a
 * redundant --watermark and teach a command line longer than the run needs,
 * against produceArgv's default-elision rule).
 */
export function extrasFor(
  graphics: boolean,
  opts: { watermarkFromConfig?: boolean } = {},
): ExtraOption[] {
  const list = graphics
    ? [...EXTRAS]
    : EXTRAS.filter(
        (e) => e.value !== "graphicsClip" && e.value !== "sfx" && e.value !== "screenTaste",
      );
  if (opts.watermarkFromConfig !== true) return [...list];
  return list.map((e) =>
    e.value === "watermark"
      ? {
          ...e,
          hint: "already on via your config — unticking does not disable it; --no-watermark does",
        }
      : e,
  );
}

const BUILTIN_COLOR_GRADES: ReadonlyArray<{ value: GradePresetId; label: string; hint: string }> = [
  { value: "talking-head", label: "talking-head", hint: "warm skin tones & gentle contrast" },
  { value: "teal-orange", label: "teal-orange", hint: "cinematic cool shadows, warm highlights" },
  { value: "filmic-fade", label: "filmic-fade", hint: "lifted blacks & soft filmic roll-off" },
  { value: "cwa", label: "cwa", hint: "crisp Code with Ahsan studio look" },
  { value: "punchy", label: "punchy", hint: "vivid contrast & saturation" },
  { value: "mono", label: "mono", hint: "high-contrast black & white" },
];

/** Built-in color grade presets plus any valid `.cube` LUTs from `~/.clipyk/luts`. */
export function colorGradeChoices(
  userLuts: readonly LutLibraryItem[] = [],
): { value: string; label: string; hint: string }[] {
  return [
    ...BUILTIN_COLOR_GRADES.map((g) => ({ ...g })),
    ...userLuts.map((lut) => ({
      value: `${lut.id}.cube`,
      label: lut.title,
      hint: `custom LUT (${lut.id}.cube)`,
    })),
  ];
}

/**
 * Which follow-up prompts the youtube extra asks, given what the config
 * already supplies — `watermarkFromConfig`'s gating idea applied to the
 * follow-up tier: a question whose answer is already in
 * ~/.clipyk/config.json is noise, not a prompt (the flag still overrides
 * the config for a one-off; that is a typed-flags surface, not a wizard
 * one). `typeof`+trim, not truthiness: config.json is hand-edited and
 * unparsed, and a `"audience": true` typo must mean "still ask", never a
 * skipped question over a bogus value. Pure so the gating matrix is
 * testable without a TTY.
 */
export function youtubeFollowups(cfg: {
  audience?: string;
  portrait?: string;
  thumbnailBrief?: string;
}): Array<"audience" | "portrait" | "brief"> {
  const asks: Array<"audience" | "portrait" | "brief"> = [];
  if (typeof cfg.audience !== "string" || cfg.audience.trim() === "") asks.push("audience");
  if (typeof cfg.portrait !== "string" || cfg.portrait.trim() === "") asks.push("portrait");
  if (typeof cfg.thumbnailBrief !== "string" || cfg.thumbnailBrief.trim() === "") {
    asks.push("brief");
  }
  return asks;
}

/**
 * The config patch a yes to "remember these for future runs?" writes, or
 * null when nothing was freshly typed — null means the offer never appears.
 * Only answers TYPED into this run's follow-ups qualify: a key the config
 * already supplies was never asked (youtubeFollowups gates the prompts on
 * exactly that), and the same gate here keeps a future re-ask from letting a
 * wizard answer silently clobber a hand-edited config.json. Portrait is
 * stored as the expandHome-expanded absolute path — a `~` string in
 * config.json would work today (produce.ts expands the config value too, see
 * its own comment at the thumbnail step), but an absolute path in a
 * hand-edited file is self-documenting about which home it meant. Pure, with
 * `home` injectable like expandHome's own, so the matrix is testable without
 * a TTY or the real homedir.
 *
 * Wizard-only by placement: flag-driven runs never reach this — power users
 * have config, and an interactive prompt at the end of a scripted run would
 * break the script.
 */
export function rememberPatch(
  typed: { audience?: string; portrait?: string; thumbnailBrief?: string },
  cfg: { audience?: string; portrait?: string; thumbnailBrief?: string },
  home?: string,
): Partial<ClipykConfig> | null {
  const asked = new Set(youtubeFollowups(cfg));
  // Same typeof+trim rule as youtubeFollowups: a whitespace answer was
  // already dropped by the prompts, but a durable config write deserves the
  // same parse-don't-coerce guard as the read side.
  const fresh = (v: string | undefined): v is string => typeof v === "string" && v.trim() !== "";
  const patch: Partial<ClipykConfig> = {};
  if (asked.has("audience") && fresh(typed.audience)) patch.audience = typed.audience;
  if (asked.has("portrait") && fresh(typed.portrait)) {
    patch.portrait = resolve(expandHome(typed.portrait, home));
  }
  if (asked.has("brief") && fresh(typed.thumbnailBrief)) {
    patch.thumbnailBrief = typed.thumbnailBrief;
  }
  return Object.keys(patch).length === 0 ? null : patch;
}

/** Select value that routes to the free-text model prompt instead of a name. */
export const CUSTOM_MODEL = "__custom__";

// Moved to the setup manifest (its language/URL tables need the same
// stripping); re-exported so this module's callers and tests keep one home.

/** The three names `clipyk setup` knows how to download, with their hints. */
const CANONICAL_MODELS = [
  { value: "base.en", hint: "fastest, least accurate" },
  { value: "small.en", hint: "default" },
  { value: "medium.en", hint: "slowest, most accurate" },
] as const;

/**
 * modelDir listing → select choices. Pure so the enumeration rules —
 * `ggml-*.bin` stripped to bare names, everything else ignored — are testable
 * without a TTY or a real ~/.clipyk. Exists because the fixed .en-only list
 * made a downloaded fine-tune unpickable from the wizard (Urdu field test
 * 2026-08-05: ggml-medium-urdu.bin was installed and working via
 * `--whisper-model medium-urdu`, and the wizard could not name it).
 */
export function whisperModelChoices(
  modelDirFiles: string[],
): { value: string; label: string; hint: string }[] {
  const installed = new Set<string>();
  for (const f of modelDirFiles) {
    // Bare name is what --whisper-model takes: produce.ts joins it back into
    // `ggml-<name>.bin`, so the round trip is exact by construction.
    const m = /^ggml-(.+)\.bin$/.exec(f);
    if (m?.[1] !== undefined) installed.add(m[1]);
  }
  // Canonicals stay listed whether or not downloaded: produce.ts already
  // errors helpfully (naming the setup/curl fix) on a missing model, so the
  // pick works — but the download should not be a surprise, hence the marker.
  const choices: { value: string; label: string; hint: string }[] = CANONICAL_MODELS.map((c) => ({
    value: c.value,
    label: c.value,
    hint: installed.has(c.value) ? c.hint : `${c.hint} · will need download`,
  }));
  // Curated fine-tunes (a manifest `url` marks one): listed like the
  // canonicals whether or not downloaded — setup can fetch them now, so the
  // wizard must be able to name them (the one-command experience the curated
  // table exists for), with the provenance note as the hint.
  const curated = Object.entries(MODELS).filter(
    ([name, info]) => info.url !== undefined && !CANONICAL_MODELS.some((c) => c.value === name),
  );
  for (const [name, info] of curated) {
    choices.push({
      value: name,
      label: name,
      hint:
        (info.note ?? "curated fine-tune") + (installed.has(name) ? "" : " · will need download"),
    });
  }
  const listed = new Set(choices.map((c) => c.value));
  for (const name of [...installed].filter((n) => !listed.has(n)).toSorted()) {
    choices.push({ value: name, label: name, hint: "installed" });
  }
  choices.push({
    value: CUSTOM_MODEL,
    label: "type a name or absolute path",
    hint: "anything whisper.cpp can load",
  });
  return choices;
}

/**
 * The language follow-up's prefill for a picked model. The curated table's
 * own language wins — `medium-urdu` prefills `ur`, so plain Enter runs the
 * fine-tune with the code it was trained for instead of the `auto` detect
 * gamble. Otherwise the standing heuristic: a non-.en pick is multilingual
 * by construction, so `auto` lets whisper detect; `.en` keeps whisper's en
 * default (empty = no flag, produceArgv's default-elision rule).
 */
export function whisperLanguagePrefill(model: string): string {
  return modelImpliedLanguage(model) ?? (bareWhisperModelName(model).endsWith(".en") ? "" : "auto");
}
