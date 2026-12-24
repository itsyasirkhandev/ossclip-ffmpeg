import { basename, dirname, extname, resolve } from "node:path";
import { existsSync, readdirSync, statSync } from "node:fs";
import {
  CLI_DEFAULT_MODEL,
  ResolutionChoiceSchema,
  discoverProviderModels,
  loadConfig,
  loadLutLibrary,
  saveConfigPatch,
  type AgentCliName,
  type LlmEffort,
  type ProviderName,
  type ResolutionChoice,
} from "@clipyk/core";
import { agentCliCatalog, detectInstalledAgentClis } from "../agent-runner";
import { hasAudioStream, probeVideoDimensions } from "../media";
import { artifactPath } from "../paths";
import { defaultOutPath } from "../produce";
import { runProduceWizardInk } from "../ui/ink/ProduceWizardApp";
import { askInput } from "./ask-input";
import { audioWorkflowLiveDeps, runAudioWorkflow } from "./audio-workflow";
import { loadCachedIntent, saveCachedIntent } from "./intent-cache";
import { pickSavePath } from "./pick-save-path";
import { produceArgv, type ProduceExtras } from "./produce-argv";
import { assertInteractive, confirm, exitOnCancel, select, text, unwrap } from "./prompts";
import {
  CUSTOM_MODEL,
  colorGradeChoices,
  rememberPatch,
  whisperLanguagePrefill,
  whisperModelChoices,
  youtubeFollowups,
} from "./produce-wizard-options";

export interface ProduceWizardConfig {
  speaker?: string;
  modelDir?: string;
  input?: string;
  watermark?: boolean;
  audience?: string;
  portrait?: string;
  thumbnailBrief?: string;
  resolution?: string;
}

async function promptClipSeconds(): Promise<number> {
  return Number.parseFloat(
    unwrap<string>(
      await text({
        message: "How many seconds?",
        placeholder: "60",
        validate: (v) => {
          const n = Number.parseFloat(v ?? "");
          return Number.isFinite(n) && n > 0 ? undefined : "a positive number of seconds";
        },
      }),
    ),
  );
}

async function promptTrimmedOptional(
  message: string,
  placeholder: string,
): Promise<string | undefined> {
  const answer = unwrap<string>(await text({ message, placeholder, defaultValue: "" })).trim();
  return answer || undefined;
}

async function promptYoutubeExtras(cfg: ProduceWizardConfig, extras: ProduceExtras): Promise<void> {
  extras.youtube = true;
  const followups = youtubeFollowups(cfg);
  if (followups.includes("audience")) {
    extras.audience = await promptTrimmedOptional(
      "Who is this channel for?",
      "junior web devs learning AI tooling",
    );
  }
  if (followups.includes("portrait")) {
    extras.portrait = await promptTrimmedOptional(
      "Portrait photo for the AI thumbnail (empty = use the frame-grab cover)",
      "~/Pictures/me.jpg",
    );
  }
  if (followups.includes("brief")) {
    extras.thumbnailBrief = await promptTrimmedOptional(
      "Anything the thumbnail must get right? (optional)",
      "always show the terminal, never stock imagery",
    );
  }
  const patch = rememberPatch(
    {
      audience: extras.audience,
      portrait: extras.portrait,
      thumbnailBrief: extras.thumbnailBrief,
    },
    cfg,
  );
  if (patch === null) return;
  const remember = unwrap<boolean>(
    await confirm({
      message: "Remember these for future runs? (saves to ~/.clipyk/config.json)",
      initialValue: true,
    }),
  );
  if (remember) {
    const path = saveConfigPatch(patch);
    console.log(`▸ saved ${Object.keys(patch).join(", ")} to ${path}`);
  }
}

async function promptWhisperExtras(cfg: ProduceWizardConfig, extras: ProduceExtras): Promise<void> {
  const modelFiles =
    cfg.modelDir !== undefined && existsSync(cfg.modelDir) ? readdirSync(cfg.modelDir) : [];
  let model = unwrap<string>(
    await select({
      message: "Transcription model",
      initialValue: "small.en",
      options: whisperModelChoices(modelFiles),
    }),
  );
  if (model === CUSTOM_MODEL) {
    model = unwrap<string>(
      await text({
        message: "Model name or absolute path to a ggml .bin",
        placeholder: "medium-urdu",
        validate: (v) => (v?.trim() ? undefined : "a model name or path is required"),
      }),
    ).trim();
  }
  extras.whisperModel = model;
  const lang = unwrap<string>(
    await text({
      message: "Transcription language code (empty = default en)",
      placeholder: "ur",
      initialValue: whisperLanguagePrefill(model),
      defaultValue: "",
    }),
  ).trim();
  if (lang) extras.whisperLanguage = lang;
}

const TOGGLE_EXTRA_SETTERS: ReadonlyArray<[string, (extras: ProduceExtras) => void]> = [
  [
    "sourceFit",
    (e) => {
      e.sourceFit = "contain";
    },
  ],
  [
    "sourceIsEdited",
    (e) => {
      e.sourceIsEdited = true;
    },
  ],
  [
    "groq",
    (e) => {
      e.groq = true;
    },
  ],
  [
    "whisperTranslate",
    (e) => {
      e.whisperTranslate = true;
    },
  ],
  [
    "captionsOff",
    (e) => {
      e.captions = false;
    },
  ],
  [
    "choreographCaptions",
    (e) => {
      e.choreographCaptions = true;
    },
  ],
  [
    "jumpCutsOff",
    (e) => {
      e.jumpCuts = false;
    },
  ],
  [
    "zoomOff",
    (e) => {
      e.zoom = false;
    },
  ],
  [
    "subjectTracking",
    (e) => {
      e.subjectTracking = true;
    },
  ],
  [
    "redact",
    (e) => {
      e.redact = true;
    },
  ],
  [
    "redactPii",
    (e) => {
      e.redactPii = true;
    },
  ],
  [
    "screenTaste",
    (e) => {
      e.screenTaste = true;
    },
  ],
  [
    "coverInVideo",
    (e) => {
      e.coverInVideo = true;
    },
  ],
  [
    "watermark",
    (e) => {
      e.watermark = true;
    },
  ],
];

function applyToggleExtras(chosen: Set<string>, extras: ProduceExtras): void {
  for (const [key, apply] of TOGGLE_EXTRA_SETTERS) {
    if (chosen.has(key)) apply(extras);
  }
}

async function promptCaptionTheme(): Promise<ProduceExtras["captionTheme"]> {
  return unwrap(
    await select({
      message: "Caption theme",
      initialValue: "founder",
      options: [
        { value: "default", label: "default", hint: "classic clipyk captions" },
        { value: "founder", label: "founder", hint: "clean SaaS founder / Ali Abdaal aesthetic" },
        { value: "punch", label: "punch", hint: "high-contrast Hormozi / Submagic pill highlight" },
        { value: "boxed", label: "boxed", hint: "semi-opaque backdrop card behind the phrase" },
        {
          value: "minimal",
          label: "minimal",
          hint: "editorial sentence case with subtle highlight",
        },
        {
          value: "creator",
          label: "creator",
          hint: "clean word-by-word fade-in with glowing emphasis",
        },
      ],
    }),
  ) as ProduceExtras["captionTheme"];
}

async function promptColorGrade(): Promise<string> {
  const luts = loadLutLibrary().items;
  return unwrap<string>(
    await select({
      message: "Color grade look",
      initialValue: "talking-head",
      options: colorGradeChoices(luts),
    }),
  );
}

async function promptAudioEnhance(): Promise<ProduceExtras["audioEnhance"]> {
  return unwrap(
    await select({
      message: "Speech audio enhancement",
      initialValue: "clean",
      options: [
        { value: "off", label: "off", hint: "leave speech audio untouched" },
        { value: "clean", label: "clean", hint: "remove background hiss & mic rumble" },
        { value: "studio", label: "studio", hint: "denoise + de-ess + presence boost" },
      ],
    }),
  ) as ProduceExtras["audioEnhance"];
}

async function promptRedactionFollowups(extras: ProduceExtras): Promise<void> {
  extras.redactStyle = unwrap(
    await select({
      message: "Redaction style",
      initialValue: "blur",
      options: [
        { value: "blur", label: "blur", hint: "smooth Gaussian blur (default)" },
        { value: "pixelate", label: "pixelate", hint: "mosaic blocks" },
        { value: "solid", label: "solid", hint: "opaque black bar" },
      ],
    }),
  ) as ProduceExtras["redactStyle"];
  const customTerms = await promptTrimmedOptional(
    "Extra literal text to redact (comma-separated, optional)",
    "acme-internal.dev, sk-live-",
  );
  if (customTerms) {
    extras.redactText = customTerms
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  }
}

async function promptAgentExtra(): Promise<AgentCliName> {
  const installedIds = new Set(detectInstalledAgentClis().map((c) => c.id));
  const catalog = agentCliCatalog();
  return unwrap<AgentCliName>(
    await select({
      message: "Coding CLI for full workflow",
      initialValue: "auto",
      options: [
        {
          value: "auto" as const,
          label: "auto",
          hint:
            installedIds.size > 0
              ? `detected: ${[...installedIds].join(", ")}`
              : "auto-detect installed coding CLI on PATH",
        },
        ...catalog.map((cli) => ({
          value: cli.id,
          label: cli.label,
          hint: installedIds.has(cli.id)
            ? "installed · uses your active subscription & latest model"
            : `not on PATH (${cli.installHint})`,
        })),
      ],
    }),
  );
}

async function promptEffortLevel(levels: readonly LlmEffort[]): Promise<LlmEffort | undefined> {
  const effortChoice = unwrap<LlmEffort | "default">(
    await select({
      message: "Reasoning effort",
      initialValue: "default",
      options: [
        { value: "default" as const, label: "default", hint: "let the provider decide" },
        ...levels.map((level) => ({ value: level, label: level })),
      ],
    }),
  );
  return effortChoice === "default" ? undefined : effortChoice;
}

async function promptCustomModelSlug(): Promise<string> {
  return unwrap<string>(
    await text({
      message: "Model ID or alias",
      placeholder: "e.g. gemini-4-neon, opus, gpt-6.2-sol",
      validate: (v) => (v?.trim() ? undefined : "a model ID is required"),
    }),
  ).trim();
}

function buildModelSelectOptions(catalog: Awaited<ReturnType<typeof discoverProviderModels>>) {
  const options = catalog.models.map((m) => ({ value: m.id, label: m.label, hint: m.hint }));
  if (catalog.defaultOption.id === CLI_DEFAULT_MODEL) {
    options.unshift({
      value: CLI_DEFAULT_MODEL,
      label: catalog.defaultOption.label,
      hint: catalog.defaultOption.hint,
    });
  }
  options.push({
    value: CUSTOM_MODEL,
    label: "Custom model slug…",
    hint: "type any newer model ID supported by your subscription or API",
  });
  return options;
}

async function promptLlmModelAndEffort(
  provider: ProviderName,
  extras: ProduceExtras,
): Promise<void> {
  if (provider === "mock") return;
  const catalog = await discoverProviderModels(provider);
  const planLabel = catalog.detectedPlan ? ` (${catalog.detectedPlan})` : "";
  const chosen = unwrap<string>(
    await select({
      message: `Model for ${provider}${planLabel}`,
      initialValue: catalog.defaultOption.id,
      options: buildModelSelectOptions(catalog),
    }),
  );
  const selectedModel = chosen === CUSTOM_MODEL ? await promptCustomModelSlug() : chosen;
  if (selectedModel !== CLI_DEFAULT_MODEL) extras.llmModel = selectedModel;
  const matched = [catalog.defaultOption, ...catalog.models].find((m) => m.id === selectedModel);
  if (matched?.effortLevels?.length) {
    extras.llmEffort = await promptEffortLevel(matched.effortLevels);
  }
}

async function promptLlmExtra(extras: ProduceExtras): Promise<void> {
  const provider = unwrap<ProviderName>(
    await select({
      message: "LLM provider",
      options: [
        {
          value: "antigravity" as const,
          label: "antigravity",
          hint: "your logged-in Google Antigravity (agy), no API charges",
        },
        {
          value: "claude-cli" as const,
          label: "claude-cli",
          hint: "your logged-in Claude Code (Pro/Max/Ultra), no API charges",
        },
        {
          value: "codex-cli" as const,
          label: "codex-cli",
          hint: "your logged-in OpenAI Codex CLI (ChatGPT subscription), no API charges",
        },
        { value: "claude" as const, label: "claude", hint: "needs ANTHROPIC_API_KEY" },
        { value: "gemini" as const, label: "gemini", hint: "needs GEMINI_API_KEY" },
        { value: "mock" as const, label: "mock", hint: "no LLM at all" },
      ],
    }),
  );
  extras.llm = provider;
  await promptLlmModelAndEffort(provider, extras);
}

async function promptSfxAndLlmExtras(chosen: Set<string>, extras: ProduceExtras): Promise<void> {
  if (chosen.has("screenTaste")) {
    extras.instructions = await promptTrimmedOptional(
      "Optional Markdown taste guide path (empty = built-in defaults)",
      "./INSTRUCTIONS.md",
    );
  }
  if (chosen.has("sfx")) {
    extras.sfx = unwrap(
      await select({
        message: "How much sound design?",
        initialValue: "normal",
        options: [
          { value: "subtle", label: "subtle", hint: "a couple of accents a minute" },
          { value: "normal", label: "normal", hint: "recommended" },
          { value: "meme", label: "meme", hint: "denser, and meme-tagged sounds become eligible" },
        ],
      }),
    ) as ProduceExtras["sfx"];
  }
  if (chosen.has("agent")) extras.agent = await promptAgentExtra();
  if (chosen.has("llm")) await promptLlmExtra(extras);
}

async function promptCoverExtras(outPath: string, extras: ProduceExtras): Promise<void> {
  const defaultCover = artifactPath(outPath, ".cover.jpg");
  const answer = unwrap<string>(
    await text({
      message: "Cover image output path",
      placeholder: defaultCover,
      initialValue: defaultCover,
    }),
  ).trim();
  extras.cover = answer || defaultCover;
  extras.coverStyle = unwrap(
    await select({
      message: "Cover layout style",
      initialValue: "banner",
      options: [
        { value: "banner", label: "banner", hint: "full-width headline banner (default)" },
        { value: "pill", label: "pill", hint: "compact floating pill headline" },
      ],
    }),
  ) as ProduceExtras["coverStyle"];
}

async function promptTextExtras(
  chosen: Set<string>,
  cfg: ProduceWizardConfig,
  extras: ProduceExtras,
): Promise<void> {
  if (chosen.has("speaker")) {
    extras.speaker = unwrap<string>(
      await text({
        message: "Who is on camera?",
        placeholder: "Ahsan, host of Code with Ahsan",
        initialValue: cfg.speaker ?? "",
      }),
    );
  }
  if (chosen.has("dictionary")) {
    extras.dictionary = await promptTrimmedOptional(
      "Comma-separated terms/names for accurate spelling",
      "clipyk, Genkit, TypeScript",
    );
  }
  if (chosen.has("blooperMarker")) {
    extras.blooperMarker = unwrap<string>(
      await text({ message: "Which word marks a flubbed take?", placeholder: "blooper" }),
    );
  }
}

async function promptVisualExtras(
  chosen: Set<string>,
  outPath: string,
  extras: ProduceExtras,
): Promise<void> {
  if (chosen.has("captionTheme")) extras.captionTheme = await promptCaptionTheme();
  if (chosen.has("colorGrade")) extras.colorGrade = await promptColorGrade();
  if (chosen.has("redact") || chosen.has("redactPii")) {
    await promptRedactionFollowups(extras);
  }
  if (chosen.has("cover")) await promptCoverExtras(outPath, extras);
}

async function promptSpeechAndAudioExtras(
  chosen: Set<string>,
  cfg: ProduceWizardConfig,
  extras: ProduceExtras,
): Promise<void> {
  if (chosen.has("graphicsClip")) extras.clip = await promptClipSeconds();
  if (chosen.has("youtube")) await promptYoutubeExtras(cfg, extras);
  if (chosen.has("whisperModel")) await promptWhisperExtras(cfg, extras);
  if (chosen.has("audioEnhance")) extras.audioEnhance = await promptAudioEnhance();
}

async function promptExtras(
  chosenList: string[],
  cfg: ProduceWizardConfig,
  outPath: string,
): Promise<ProduceExtras> {
  const chosen = new Set(chosenList);
  const extras: ProduceExtras = {};
  applyToggleExtras(chosen, extras);
  await promptSpeechAndAudioExtras(chosen, cfg, extras);
  await promptTextExtras(chosen, cfg, extras);
  await promptVisualExtras(chosen, outPath, extras);
  await promptSfxAndLlmExtras(chosen, extras);
  return extras;
}

function resolveInitialResolution(raw: string | undefined): ResolutionChoice {
  const parsed = ResolutionChoiceSchema.safeParse(raw);
  return parsed.success ? parsed.data : "1080";
}

export async function produceWizard(cfg: ProduceWizardConfig = {}): Promise<string[]> {
  assertInteractive("produce wizard");

  const input = await maybeAudioWorkflow(cfg.input ?? (await askInput()));
  const resolvedInput = resolve(input);
  const out = await pickSavePath({
    startDir: dirname(resolvedInput),
    defaultName: basename(defaultOutPath(resolvedInput)),
  });

  const ffprobe = loadConfig().ffprobePath || "ffprobe";
  const dims = await probeVideoDimensions(ffprobe, resolvedInput);
  const cachedIntent = loadCachedIntent(resolvedInput);
  const selection = await runProduceWizardInk({
    inputPath: resolvedInput,
    outPath: out,
    initialResolution: resolveInitialResolution(cfg.resolution),
    initialIntent: cachedIntent,
    sourceIsLandscape: dims?.isLandscape,
    watermarkFromConfig: cfg.watermark === true,
  });
  if (selection === null) return exitOnCancel();
  if (selection.graphics) {
    saveCachedIntent(resolvedInput, selection.intent);
  }

  const extras = await promptExtras(
    selection.chosenExtras,
    cfg,
    out ?? defaultOutPath(resolvedInput),
  );

  return produceArgv({
    input,
    aspect: selection.aspect,
    resolution: selection.resolution,
    cleanup: selection.cleanup,
    graphics: selection.graphics,
    intent: selection.intent,
    out,
    review: selection.review,
    extras,
  });
}

async function maybeAudioWorkflow(input: string): Promise<string> {
  const resolved = resolve(input);
  let isFile = false;
  try {
    isFile = statSync(resolved).isFile();
  } catch {
    return input;
  }
  if (!isFile) return input;

  const ext = extname(resolved);
  const base = basename(resolved, ext);
  if (base.toLowerCase().endsWith("_silent")) return input;

  const cfg = loadConfig();
  const ffprobe = cfg.ffprobePath || "ffprobe";
  if (!(await hasAudioStream(ffprobe, resolved))) return input;

  const choice = unwrap<"asis" | "extract" | "already" | "sync">(
    await select({
      message: "Audio workflow",
      initialValue: "asis",
      options: [
        { value: "asis", label: "Use video as-is", hint: "no separation" },
        {
          value: "extract",
          label: "Separate audio → enhance externally → recombine",
          hint: "recommended",
        },
        { value: "already", label: "I already have the enhanced audio ready" },
        {
          value: "sync",
          label: "Sync external mic audio automatically (GCC-PHAT)",
          hint: "auto-aligns external recording",
        },
      ],
    }),
  );

  if (choice === "asis") return input;

  const deps = audioWorkflowLiveDeps(cfg.ffmpegPath || "ffmpeg");
  return runAudioWorkflow({
    videoPath: resolved,
    mode: choice,
    deps,
  });
}
