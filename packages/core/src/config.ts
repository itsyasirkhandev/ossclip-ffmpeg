import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import type { ModelPrice } from "./producer/usage";
import type { Theme } from "./scene-schema";
import type { AudioEnhancePreset } from "./schema";

/** Whether a finished `produce` offers to open the editor. */
export type OpenEditorPref = "ask" | "always" | "never";

export interface ClipykConfig {
  ffmpegPath: string;
  ffprobePath: string;
  whisperPath: string;
  modelDir: string;
  model: string;
  /** Optional portable studio directory (e.g. a Google Drive synced `clipyk-studio/` folder). */
  studioDir?: string;
  /**
   * Model for mechanical LLM calls (repair, scene props) — the editorial beat
   * sheet always uses the main model. "same" disables tiering (FINDINGS §37).
   */
  fastModel?: string;
  /**
   * Reasoning effort for the antigravity provider — low | medium | high,
   * agy's own `--effort` vocabulary. Consumed ONLY by antigravity today
   * (§143: exposed after the hang incident — the knob existed and we passed
   * nothing); every other provider ignores it. `--llm-effort` wins over this
   * per run. File-only like `dictionary`; validated at the consumer
   * (`resolveLlmEffort` in produce.ts), so a hand-edited `"max"` is one
   * warning and an ignored key, never a coerced effort level.
   */
  llmEffort?: string;
  /**
   * Download URLs for models the ggerganov mirror doesn't host, keyed by the
   * bare model name — a user's own fine-tune needs one line:
   * `"modelSources": {"my-model": "https://…/ggml-my-model.bin"}`. Wins over
   * the curated table and the default mirror (`modelUrl` in the CLI's setup
   * manifest). File-only like `dictionary`; validated at the consumer
   * (`validModelSources`), so a hand-edited non-record is one warning and an
   * ignored key, never a crash or a coerced URL.
   */
  modelSources?: Record<string, string>;
  /**
   * Default whisper language code ("ur", "auto", …) — the durable spelling
   * of `--whisper-language` for someone whose recordings are always in one
   * language. The flag beats this per run, and this beats the model table's
   * implied language. File-only like `audience`; validated at the consumer
   * (`resolveWhisperLanguage` in produce.ts), never coerced.
   */
  language?: string;
  /**
   * Who is in the video — "Ahsan, host of the Code with Ahsan channel".
   * Lets the repair pass recognise a mangled proper noun instead of inventing
   * a plausible one, and stops grounding flagging the speaker's own name.
   */
  speaker?: string;
  /**
   * What a finished produce run does about the editor: ask (default), always
   * open, or never mention it. Written by the post-produce prompt when the
   * user picks one of its "stop asking" answers.
   */
  openEditorAfterProduce?: OpenEditorPref;
  /**
   * Opt-in "made with clipyk" wordmark on every produce run, so voluntary
   * attribution is a one-time config write instead of a flag remembered per
   * run. DEFAULT OFF for everyone — a forced watermark on an open-source
   * tool reads as a free-tier limitation, and this is a credit, not one.
   * `--watermark` / `--no-watermark` win over this per run.
   */
  watermark?: boolean;
  /**
   * Overlay the cover image on the opening frames of every produce run, for
   * the platforms that ignore an uploaded cover and use frame 1. DEFAULT OFF:
   * the overlay costs the first fraction of the hook, so it is a choice about
   * where you publish, not a default anyone should inherit.
   * `--cover-in-video` / `--no-cover-in-video` win over this per run
   * (`resolveCoverInVideo`), the `watermark` contract exactly.
   */
  coverInVideo?: boolean;
  /**
   * Place sound effects on every produce run (`--sfx`), so a creator who
   * always wants sound design writes it once instead of typing the flag.
   * DEFAULT OFF: effects are an editorial choice, and inheriting them
   * silently would change how every existing project sounds. `--sfx` wins
   * per run (`resolveSfx`, the `watermark` contract).
   */
  sfx?: boolean;
  /**
   * How much sound design `--sfx` places: "subtle" | "normal" (the default) |
   * "meme". File-only, the `resolution` posture: validated where it is USED
   * (`resolveSfxLevel` in produce.ts), so a hand-edited "loud" earns one
   * warning and `normal` rather than a coerced level — and never `meme`,
   * which is the one that unlocks the meme-tagged sounds.
   */
  sfxLevel?: string;
  /**
   * Default audio enhancement preset for mastering: "off" (default, loudness mastering only) |
   * "clean" (denoise + highpass) | "studio" (denoise + de-ess + presence boost).
   * `--audio-enhance <preset>` wins over this per run.
   */
  audioEnhance?: AudioEnhancePreset;
  /**
   * Whether the bundled starter pack feeds the sound-effect menu. DEFAULT ON —
   * it is the whole library for anyone who never wrote a pack. Set `false` and
   * only `~/.clipyk/sfx` is loaded, which is the ask of someone whose own pack
   * overrides a few stock ids and who wants the REST of them (pop, click,
   * riser-short…) out of the model's menu entirely — overriding ids one at a
   * time cannot do that.
   *
   * Config-level on purpose, with no CLI flag: which packs you own is a
   * property of the machine, not of a run. File-only, the `sfxLevel` posture:
   * validated where it is USED (`resolveSfxBundledPack`, next to the loader in
   * sfx-pack.ts, because the edit server needs the same answer), so a
   * hand-edited `"no"` earns one warning and the bundled pack, never a coerced
   * exclusion.
   */
  sfxBundledPack?: boolean;
  /**
   * Terms of art the speaker uses — "JSON", "clipyk", "Genkit" — biasing
   * transcription (whisper `--prompt`), vouching repair corrections, and
   * canonicalizing caption casing on every run (F4, 2026-08-16: "Jason" for
   * JSON). `--dictionary` on a run wholesale replaces this, never merges.
   * File-only like `watermark`; validated at the consumer
   * (`validDictionary` in produce.ts), so a hand-edited non-array is one
   * warning and an ignored key, never a crash or a coerced term.
   */
  dictionary?: string[];
  /**
   * Global base-theme overrides — caption/graphic colors and fonts applied to
   * every run (F6, 2026-08-16). Partial on purpose: set `accent` alone and
   * every other token keeps its default. Precedence per run:
   * overrides.json (the editor's per-project doc) > this > defaultTheme.
   * File-only; validated at the consumer (`configuredBaseTheme` in
   * produce.ts) all-or-nothing, so one malformed key voids the whole theme
   * with a warning instead of silently half-applying.
   */
  theme?: Partial<Theme>;
  /**
   * Color grade applied to every produce run — the `ColorGradeSchema` shape
   * (`{"preset": "talking-head"}` or `{"lut": "kodak.cube"}`, plus optional
   * intensity/exposure/temperature/saturation/contrast tweaks), for a channel
   * whose look is a standing decision rather than a per-run flag.
   * `--color-grade` / `--no-color-grade` win over this per run, and an
   * overrides.json `colorGrade` beats both (`resolveProductionColorGrade` in
   * produce.ts). File-only, the `theme` posture: a structured value from
   * hand-edited JSON, validated where it is USED (via core's
   * `resolveColorGrade`), so a malformed grade or unknown preset earns one
   * warning naming the source and an ungraded run, never a coerced look.
   * Typed `unknown` deliberately — the type promising `ColorGrade` here would
   * imply a parse `loadConfig` never performs.
   */
  colorGrade?: unknown;
  /**
   * Run the `--youtube` pack (SEO metadata + AI thumbnail) on every produce,
   * so the preference is a one-time config write like `watermark`.
   * `--youtube` / `--no-youtube` win over this per run (`resolveYoutube`).
   */
  youtube?: boolean;
  /**
   * Path to the creator's portrait photo, fed to the AI thumbnail as the
   * likeness reference — a path in the config like `browserExecutable`, set
   * once rather than typed per run. `--portrait` wins over this. Existence
   * is checked where the thumbnail is generated, not at load: an absent file
   * there means a loud skip and the frame-grab cover stands.
   */
  portrait?: string;
  /**
   * Who watches the channel — "junior web devs learning AI tooling". Feeds
   * BOTH the `--youtube` pack prompt (titles/tags for the right viewer) and
   * the AI thumbnail's concept call, so it is set once here rather than
   * retyped per run. `--audience` wins over this per run. File-only like
   * `portrait`; validated at the consumer (`typeof === "string"` at use),
   * never coerced.
   */
  audience?: string;
  /**
   * The durable thumbnail steer — "always show the terminal, never stock
   * imagery". Fed to the AI thumbnail's concept call as a must-honor creator
   * brief on every run. `--thumbnail-brief` wins over this per run.
   * File-only like `audience`, validated the same way at use.
   */
  thumbnailBrief?: string;
  /**
   * Image model for the AI thumbnail (Y3). Overrides the built-in default
   * slug; the GEMINI_API_KEY itself stays in the environment — secrets never
   * live in config.json (env.ts's documented rule).
   */
  thumbnailModel?: string;
  browserExecutable?: string;
  /**
   * Browser tabs the render runs in parallel (2026-08-17 render-speed pass).
   * Unset means cpus-2 with a floor of 2 — the render is decode-bound, and
   * two cores stay free for OffthreadVideo's ffmpeg extract workers. File-only
   * like `dictionary`; validated at the consumer (`resolveRenderConcurrency`
   * in produce.ts) as a positive integer, so a hand-edited `"4"` or `-1` is
   * one warning and the default, never a coerced tab count.
   */
  renderConcurrency?: number;
  /**
   * Base URL of the user's own self-hosted Postiz instance
   * (https://postiz.com), the backend `clipyk publish` posts through —
   * "https://postiz.example.com" or "http://localhost:5000". Non-secret, so
   * it may live here; the API key is `CLIPYK_POSTIZ_API_KEY` in the
   * ENVIRONMENT only (env.ts's documented rule — secrets never live in
   * config.json). File-only like `audience`; validated at the consumer
   * (`publishConfigured` in the CLI), never coerced.
   */
  postizUrl?: string;
  /**
   * Base URL of an OpenAI-compatible transcription server, ending in `/v1`
   * (Groq: "https://api.groq.com/openai/v1"; a self-hosted speaches:
   * "http://localhost:8000/v1"). Set, transcription runs REMOTELY instead of
   * on this machine's CPU — the 2026-09-01 field report from an i3 2nd gen,
   * where whisper is the dominant cost of a run. Unset, local whisper-cli
   * stays the default, and `--whisper-backend local` overrides per run.
   *
   * Non-secret, the `postizUrl` posture, so it may live here; the API key is
   * `CLIPYK_WHISPER_API_KEY` in the ENVIRONMENT only (env.ts's documented
   * rule) — and OPTIONAL, because self-hosted servers run keyless. Validated
   * at the consumer (`resolveWhisperBackend` in the CLI), never coerced.
   */
  whisperUrl?: string;
  /**
   * Model name sent to that server ("whisper-large-v3-turbo" on Groq,
   * "Systran/faster-whisper-large-v3" on a speaches box). Deliberately NOT
   * `model`, which names the local ggml file — a remote run must not be able
   * to send "small.en" to a server that has never heard of it. The default
   * lives at the consumer (`resolveWhisperBackend`), not in DEFAULTS: an
   * unset key here must stay unset so nothing writes a remote model name into
   * a local-only config.
   */
  whisperRemoteModel?: string;
  /**
   * `--resolution`'s default for this machine: "auto" (keep what the source
   * has, capped at 2160), "1080" (the built-in default), "1440" or "2160".
   * File-only, the `watermark` posture: validated where it is USED
   * (`resolveResolution` in produce.ts), so a hand-edited "4k" earns one
   * warning and the 1080 default rather than a coerced render size.
   */
  resolution?: string;
  /**
   * Default caption theme preset (`default`, `founder`, `punch`, `boxed`,
   * `minimal`). Validated at the consumer (`resolveProductionCaptionTheme` in
   * produce.ts), never coerced.
   */
  captionTheme?: string;
  /** Default cover layout style (`banner` default | `pill`). */
  coverStyle?: string;
  /**
   * Run AI caption choreography (`--choreograph-captions`) on every produce
   * run when true. `--choreograph-captions` / `--no-choreograph-captions` win
   * over this per run (`resolveChoreographCaptions` in produce.ts).
   */
  choreographCaptions?: boolean;
  /**
   * x264 video encoding preset: ultrafast | veryfast | fast | medium (default) | slow | etc.
   */
  ffmpegPreset?: string;
  /**
   * Constant Rate Factor (CRF) for video encoding quality (0-51). Lower means higher quality.
   * Default: 18 (visually near-lossless).
   */
  crf?: number;
  /**
   * USD per million tokens, keyed by model id or family substring — overrides
   * the built-in assumptions in `producer/usage.ts` so a run's cost line
   * reflects the account's actual rates instead of ours.
   */
  pricing?: Record<string, ModelPrice>;
}

const DEFAULTS: ClipykConfig = {
  ffmpegPath: "ffmpeg",
  ffprobePath: "ffprobe",
  whisperPath: "whisper-cli",
  modelDir: join(homedir(), ".clipyk", "models"),
  // small.en over base.en: a large accuracy step for accented English at
  // modest cost — base.en turned "code churn" into a company name that then
  // reached the captions and a hook label (FINDINGS §14b).
  model: "small.en",
};

/** Everything clipyk owns on disk lives under here: config.json, models/, bin/, .env. */
export const CONFIG_DIR = join(homedir(), ".clipyk");

export function configFilePath(baseDir: string = CONFIG_DIR): string {
  return join(baseDir, "config.json");
}

/**
 * Merge a patch into `~/.clipyk/config.json`, creating it if needed.
 *
 * Read-merge-write over the RAW file, not a loaded ClipykConfig: users
 * hand-edit this file, and keys the patch doesn't touch (`pricing`,
 * `speaker`, comments-by-convention like `_note`) must survive a
 * `clipyk setup` run untouched.
 */
export function saveConfigPatch(
  patch: Partial<ClipykConfig>,
  baseDir: string = CONFIG_DIR,
): string {
  const path = configFilePath(baseDir);
  let existing: Record<string, unknown> = {};
  try {
    existing = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
  } catch {
    // absent or unparseable — a fresh object; setup never destroys a broken
    // file silently, so keep a .bak when the file existed but didn't parse
    try {
      const raw = readFileSync(path, "utf8");
      writeFileSync(`${path}.bak`, raw);
    } catch {
      // truly absent — nothing to back up
    }
  }
  mkdirSync(baseDir, { recursive: true });
  const merged = { ...existing, ...patch };
  writeFileSync(path, `${JSON.stringify(merged, null, 2)}\n`);
  return path;
}

/**
 * Resolution order per key: env (CLIPYK_FFMPEG, CLIPYK_FFPROBE, CLIPYK_WHISPER,
 * CLIPYK_MODEL_DIR, CLIPYK_MODEL, CLIPYK_BROWSER) → ~/.clipyk/config.json → defaults.
 */
export function loadConfig(): ClipykConfig {
  let fileCfg: Partial<ClipykConfig> = {};
  try {
    fileCfg = JSON.parse(readFileSync(join(homedir(), ".clipyk", "config.json"), "utf8"));
  } catch {
    // no config file — fine
  }
  return resolveConfig(fileCfg, process.env);
}

/**
 * The pure half of `loadConfig` — the file-vs-env-vs-default resolution with
 * no homedir read, so the mapping itself is testable (config.test.ts). Split
 * out after the 2026-08-27 publish E2E: `postizUrl` sat on the TYPE and in
 * the docs but this hand-written mapping never copied it, so publish reported
 * "missing postizUrl" against a config.json that plainly had it — a key that
 * exists only in the type is invisible at runtime, and nothing could say so
 * while the mapping lived behind the filesystem.
 */
function pickConfigString(
  envVal: string | undefined,
  fileVal: string | undefined,
  fallback: string,
): string;
function pickConfigString(
  envVal: string | undefined,
  fileVal: string | undefined,
): string | undefined;
function pickConfigString(
  envVal: string | undefined,
  fileVal: string | undefined,
  fallback?: string,
): string | undefined {
  if (envVal !== undefined) return envVal;
  if (fileVal !== undefined) return fileVal;
  return fallback;
}

export function resolveConfig(
  fileCfg: Partial<ClipykConfig>,
  env: NodeJS.ProcessEnv,
): ClipykConfig {
  return {
    ...fileCfg,
    ffmpegPath: pickConfigString(env.CLIPYK_FFMPEG, fileCfg.ffmpegPath, DEFAULTS.ffmpegPath),
    ffprobePath: pickConfigString(env.CLIPYK_FFPROBE, fileCfg.ffprobePath, DEFAULTS.ffprobePath),
    whisperPath: pickConfigString(env.CLIPYK_WHISPER, fileCfg.whisperPath, DEFAULTS.whisperPath),
    modelDir: pickConfigString(env.CLIPYK_MODEL_DIR, fileCfg.modelDir, DEFAULTS.modelDir),
    model: pickConfigString(env.CLIPYK_MODEL, fileCfg.model, DEFAULTS.model),
    fastModel: pickConfigString(env.CLIPYK_FAST_MODEL, fileCfg.fastModel),
    speaker: pickConfigString(env.CLIPYK_SPEAKER, fileCfg.speaker),
    openEditorAfterProduce: pickConfigString(
      env.CLIPYK_OPEN_EDITOR,
      fileCfg.openEditorAfterProduce,
    ) as OpenEditorPref | undefined,
    browserExecutable: pickConfigString(env.CLIPYK_BROWSER, fileCfg.browserExecutable),
    whisperUrl: pickConfigString(env.CLIPYK_WHISPER_URL, fileCfg.whisperUrl),
    whisperRemoteModel: pickConfigString(
      env.CLIPYK_WHISPER_REMOTE_MODEL,
      fileCfg.whisperRemoteModel,
    ),
    ffmpegPreset: pickConfigString(env.CLIPYK_FFMPEG_PRESET, fileCfg.ffmpegPreset),
    crf: env.CLIPYK_FFMPEG_CRF ? Number(env.CLIPYK_FFMPEG_CRF) : fileCfg.crf,
  };
}
