import { basename, dirname, extname, resolve } from "node:path";
import { existsSync, readdirSync, statSync } from "node:fs";
import { loadConfig, saveConfigPatch } from "@ossclip/core";
import { hasAudioStream } from "../media";
import { defaultOutPath } from "../produce";
import { expandHome } from "../paths";
import { askInput } from "./ask-input";
import { audioWorkflowLiveDeps, runAudioWorkflow } from "./audio-workflow";
import { pickSavePath } from "./pick-save-path";
import { produceArgv, type ProduceAnswers, type ProduceExtras } from "./produce-argv";
import { assertInteractive, confirm, intro, multiselect, select, text, unwrap } from "./prompts";
import {
  CUSTOM_MODEL,
  extrasFor,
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
    unwrap(
      await text({
        message: "How many seconds?",
        placeholder: "60",
        validate: (v) => {
          const n = Number.parseFloat(v ?? "");
          return Number.isFinite(n) && n > 0 ? undefined : "a positive number of seconds";
        },
      }),
    ) as string,
  );
}

async function promptTrimmedOptional(message: string, placeholder: string): Promise<string | undefined> {
  const answer = (
    unwrap(await text({ message, placeholder, defaultValue: "" })) as string
  ).trim();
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
  const remember = unwrap(
    await confirm({
      message: "Remember these for future runs? (saves to ~/.ossclip/config.json)",
      initialValue: true,
    }),
  ) as boolean;
  if (remember) {
    const path = saveConfigPatch(patch);
    console.log(`▸ saved ${Object.keys(patch).join(", ")} to ${path}`);
  }
}

async function promptWhisperExtras(cfg: ProduceWizardConfig, extras: ProduceExtras): Promise<void> {
  const modelFiles =
    cfg.modelDir !== undefined && existsSync(cfg.modelDir) ? readdirSync(cfg.modelDir) : [];
  let model = unwrap(
    await select({
      message: "Transcription model",
      initialValue: "small.en",
      options: whisperModelChoices(modelFiles),
    }),
  ) as string;
  if (model === CUSTOM_MODEL) {
    model = (
      unwrap(
        await text({
          message: "Model name or absolute path to a ggml .bin",
          placeholder: "medium-urdu",
          validate: (v) => (v?.trim() ? undefined : "a model name or path is required"),
        }),
      ) as string
    ).trim();
  }
  extras.whisperModel = model;
  const lang = (
    unwrap(
      await text({
        message: "Transcription language code (empty = default en)",
        placeholder: "ur",
        initialValue: whisperLanguagePrefill(model),
        defaultValue: "",
      }),
    ) as string
  ).trim();
  if (lang) extras.whisperLanguage = lang;
}

const TOGGLE_EXTRA_SETTERS: ReadonlyArray<[string, (extras: ProduceExtras) => void]> = [
  ["sourceFit", (e) => { e.sourceFit = "contain"; }],
  ["sourceIsEdited", (e) => { e.sourceIsEdited = true; }],
  ["captionsOff", (e) => { e.captions = false; }],
  ["choreographCaptions", (e) => { e.choreographCaptions = true; }],
  ["jumpCutsOff", (e) => { e.jumpCuts = false; }],
  ["subjectTracking", (e) => { e.subjectTracking = true; }],
  ["redact", (e) => { e.redact = true; }],
  ["watermark", (e) => { e.watermark = true; }],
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
        { value: "default", label: "default", hint: "classic OSSClip captions" },
        { value: "founder", label: "founder", hint: "clean SaaS founder / Ali Abdaal aesthetic" },
        { value: "punch", label: "punch", hint: "high-contrast Hormozi / Submagic pill highlight" },
        { value: "boxed", label: "boxed", hint: "semi-opaque backdrop card behind the phrase" },
        { value: "minimal", label: "minimal", hint: "editorial sentence case with subtle highlight" },
      ],
    }),
  ) as ProduceExtras["captionTheme"];
}

async function promptSfxAndLlmExtras(chosen: Set<string>, extras: ProduceExtras): Promise<void> {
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
  if (chosen.has("llm")) {
    extras.llm = unwrap(
      await select({
        message: "LLM provider",
        options: [
          { value: "antigravity", label: "antigravity", hint: "your logged-in Google Antigravity (agy), no API charges" },
          { value: "claude-cli", label: "claude-cli", hint: "your logged-in Claude Code, no API charges" },
          { value: "claude", label: "claude", hint: "needs ANTHROPIC_API_KEY" },
          { value: "gemini", label: "gemini", hint: "needs GEMINI_API_KEY" },
          { value: "mock", label: "mock", hint: "no LLM at all" },
        ],
      }),
    ) as ProduceExtras["llm"];
  }
}

async function promptExtras(chosenList: string[], cfg: ProduceWizardConfig): Promise<ProduceExtras> {
  const chosen = new Set(chosenList);
  const extras: ProduceExtras = {};
  applyToggleExtras(chosen, extras);
  if (chosen.has("graphicsClip")) extras.clip = await promptClipSeconds();
  if (chosen.has("youtube")) await promptYoutubeExtras(cfg, extras);
  if (chosen.has("speaker")) {
    extras.speaker = unwrap(
      await text({
        message: "Who is on camera?",
        placeholder: "Ahsan, host of Code with Ahsan",
        initialValue: cfg.speaker ?? "",
      }),
    ) as string;
  }
  if (chosen.has("whisperModel")) await promptWhisperExtras(cfg, extras);
  if (chosen.has("blooperMarker")) {
    extras.blooperMarker = unwrap(
      await text({ message: "Which word marks a flubbed take?", placeholder: "blooper" }),
    ) as string;
  }
  if (chosen.has("captionTheme")) extras.captionTheme = await promptCaptionTheme();
  await promptSfxAndLlmExtras(chosen, extras);
  return extras;
}

async function promptCoreSettings(cfg: ProduceWizardConfig) {
  const aspect = unwrap(
    await select({
      message: "Shape",
      initialValue: "9:16",
      options: [
        { value: "9:16", label: "Vertical 9:16", hint: "shorts, reels" },
        { value: "16:9", label: "Landscape 16:9", hint: "1920x1080" },
        { value: "original", label: "Original", hint: "keep source aspect ratio" },
      ],
    }),
  ) as ProduceAnswers["aspect"];
  const resolution = unwrap(
    await select({
      message: "Resolution",
      initialValue: cfg.resolution === "720" ? "720" : "1080",
      options: [
        { value: "1080", label: "1080p", hint: "Full HD (recommended)" },
        { value: "720", label: "720p", hint: "HD (faster render)" },
      ],
    }),
  ) as ProduceAnswers["resolution"];
  const cleanup = unwrap(
    await select({
      message: "How hard should it cut?",
      initialValue: "standard",
      options: [
        { value: "exact", label: "exact", hint: "no cuts at all" },
        { value: "light", label: "light" },
        { value: "standard", label: "standard", hint: "recommended" },
        { value: "aggressive", label: "aggressive" },
        { value: "tight", label: "tight", hint: "for reels: closes short hesitations too" },
      ],
    }),
  ) as ProduceAnswers["cleanup"];
  const graphics = unwrap(
    await confirm({ message: "Plan title cards and graphics with an LLM?", initialValue: false }),
  ) as boolean;
  const intent = graphics
    ? (unwrap(
        await text({
          message: "What is the video about?",
          placeholder: "educational video about agents",
        }),
      ) as string)
    : undefined;
  return { aspect, resolution, cleanup, graphics, intent };
}

export async function produceWizard(cfg: ProduceWizardConfig = {}): Promise<string[]> {
  assertInteractive("produce wizard");
  intro("ossclip produce");

  const input = await maybeAudioWorkflow(cfg.input ?? (await askInput()));
  const { aspect, resolution, cleanup, graphics, intent } = await promptCoreSettings(cfg);

  const resolvedInput = resolve(input);
  const out = await pickSavePath({
    startDir: dirname(resolvedInput),
    defaultName: basename(defaultOutPath(resolvedInput)),
  });

  const chosen = unwrap(
    await multiselect({
      message: "Anything else? (space to toggle, enter to accept)",
      options: extrasFor(graphics, { watermarkFromConfig: cfg.watermark === true }),
      required: false,
    }),
  ) as string[];
  const extras = await promptExtras(chosen, cfg);

  const review =
    unwrap(
      await select({
        message: "Render now, or review the cut first?",
        initialValue: "review",
        options: [
          { value: "review", label: "Review the cut first", hint: "opens the editor; render from its button" },
          { value: "render", label: "Render now", hint: "straight to a finished file" },
        ],
      }),
    ) === "review";

  return produceArgv({ input, aspect, resolution, cleanup, graphics, intent, out, review, extras });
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

  const choice = unwrap(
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
      ],
    }),
  ) as "asis" | "extract" | "already";

  if (choice === "asis") return input;

  const deps = audioWorkflowLiveDeps(cfg.ffmpegPath || "ffmpeg");
  return runAudioWorkflow({
    videoPath: resolved,
    mode: choice,
    deps,
  });
}
