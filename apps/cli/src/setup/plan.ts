import { isAbsolute, join } from "node:path";
import type { ClipykConfig } from "@clipyk/core";
import {
  type BinaryAsset,
  MODELS,
  ffmpegAsset,
  modelUrl,
  validModelSources,
  whisperAsset,
  whisperModelPath,
} from "./manifest";
import { detectLlmProvider } from "./probes";
import { resolveWhisperBackend } from "../whisper-backend";

/**
 * The planning half of `clipyk setup` — pure over injected probes, like
 * doctor (R18 §90a), so every branch is unit-testable without a network or
 * a second OS. The IO half (download/extract/brew/prompt) lives in setup.ts.
 *
 * Ground rules:
 *  - Anything that already works is `satisfied` and never touched. A user's
 *    own ffmpeg on PATH, a hand-set CLIPYK_WHISPER, a model already on
 *    disk — setup's job is to fill gaps, not to take over working installs.
 *  - `--force` re-provisions only what setup itself manages (paths under
 *    `<configDir>/bin`, or bare names that were never resolved) — it must
 *    never clobber a path the user pointed elsewhere on purpose.
 *  - No platform gets silence: where no strategy applies, the step is
 *    `manual` with the exact commands to run.
 */

export type StepKind = "ffmpeg" | "whisper" | "model" | "provider";
export type StepStatus = "satisfied" | "download" | "brew" | "manual" | "prompt";

export interface SetupStep {
  kind: StepKind;
  status: StepStatus;
  /** What was found, or what will happen — one line for the plan table. */
  detail: string;
  /** Set when status === "download". */
  asset?: BinaryAsset;
  /** Download size when known (binary asset or known model). */
  sizeMB?: number;
  /** brew formula when status === "brew"; the manual fix when "manual". */
  hint?: string;
}

export interface SetupProbes {
  binRuns(bin: string, arg: string): Promise<boolean>;
  exists(path: string): boolean;
  platform: NodeJS.Platform;
  arch: string;
  env: NodeJS.ProcessEnv;
}

export interface SetupOptions {
  /** Resolved `~/.clipyk` (injected so tests don't touch the real home). */
  configDir: string;
  model: string;
  force: boolean;
  skipLlm: boolean;
}

export const managedBinDir = (configDir: string): string => join(configDir, "bin");

/** A path setup owns and may re-provision under --force. */
const isManaged = (path: string, configDir: string): boolean =>
  !isAbsolute(path) || path.startsWith(managedBinDir(configDir));

async function planFfmpegStep(
  cfg: ClipykConfig,
  p: SetupProbes,
  opts: SetupOptions,
  brewAvailable: boolean,
): Promise<SetupStep> {
  const ffmpegOk =
    (await p.binRuns(cfg.ffmpegPath, "-version")) && (await p.binRuns(cfg.ffprobePath, "-version"));
  if (ffmpegOk && !(opts.force && isManaged(cfg.ffmpegPath, opts.configDir))) {
    return { kind: "ffmpeg", status: "satisfied", detail: cfg.ffmpegPath };
  }
  const asset = ffmpegAsset(p.platform, p.arch);
  if (asset) {
    return {
      kind: "ffmpeg",
      status: "download",
      detail: `static ffmpeg + ffprobe ${asset.version} (${asset.license} build)`,
      asset,
      sizeMB: asset.sizeMB,
    };
  }
  if (brewAvailable) {
    return {
      kind: "ffmpeg",
      status: "brew",
      detail: "ffmpeg + ffprobe via Homebrew",
      hint: "ffmpeg",
    };
  }
  return {
    kind: "ffmpeg",
    status: "manual",
    detail: "no automated path for this platform",
    hint:
      p.platform === "darwin"
        ? "install Homebrew (https://brew.sh) then `brew install ffmpeg`, or set CLIPYK_FFMPEG"
        : "install ffmpeg from https://ffmpeg.org and set CLIPYK_FFMPEG",
  };
}

async function planWhisperStep(
  cfg: ClipykConfig,
  p: SetupProbes,
  opts: SetupOptions,
  brewAvailable: boolean,
  remoteDetail: string | null,
): Promise<SetupStep> {
  const whisperOk = await p.binRuns(cfg.whisperPath, "--help");
  if (whisperOk && !(opts.force && isManaged(cfg.whisperPath, opts.configDir))) {
    return { kind: "whisper", status: "satisfied", detail: cfg.whisperPath };
  }
  if (remoteDetail !== null) {
    return { kind: "whisper", status: "satisfied", detail: remoteDetail };
  }
  const asset = whisperAsset(p.platform, p.arch);
  if (asset) {
    return {
      kind: "whisper",
      status: "download",
      detail: `prebuilt whisper.cpp ${asset.version} (whisper-cli)`,
      asset,
      sizeMB: asset.sizeMB,
    };
  }
  if (brewAvailable) {
    return {
      kind: "whisper",
      status: "brew",
      detail: "whisper.cpp via Homebrew",
      hint: "whisper-cpp",
    };
  }
  return {
    kind: "whisper",
    status: "manual",
    detail: "no automated path for this platform",
    hint:
      p.platform === "darwin"
        ? "install Homebrew (https://brew.sh) then `brew install whisper-cpp`, or set CLIPYK_WHISPER"
        : "see https://github.com/ggml-org/whisper.cpp — build from source, then set CLIPYK_WHISPER",
  };
}

function planModelStep(
  cfg: ClipykConfig,
  p: SetupProbes,
  opts: SetupOptions,
  remoteDetail: string | null,
): SetupStep {
  const model = opts.model;
  const modelPath = whisperModelPath(model, cfg.modelDir);
  if (p.exists(modelPath)) return { kind: "model", status: "satisfied", detail: modelPath };
  if (remoteDetail !== null) return { kind: "model", status: "satisfied", detail: remoteDetail };
  if (isAbsolute(model)) {
    return {
      kind: "model",
      status: "manual",
      detail: `configured model is an absolute path that doesn't exist: ${model}`,
      hint: "put the file there, or set model to a name like small.en for setup to download",
    };
  }
  return {
    kind: "model",
    status: "download",
    detail: `${modelUrl(model, validModelSources(cfg.modelSources))} → ${modelPath}`,
    sizeMB: MODELS[model]?.sizeMB,
  };
}

async function planProviderStep(p: SetupProbes, opts: SetupOptions): Promise<SetupStep> {
  const provider = await detectLlmProvider((bin, args) => p.binRuns(bin, args), p.env);
  if (opts.skipLlm) {
    return {
      kind: "provider",
      status: "satisfied",
      detail: provider ?? "skipped (--skip-llm) — needed for --produce only",
    };
  }
  if (provider) return { kind: "provider", status: "satisfied", detail: provider };
  return {
    kind: "provider",
    status: "prompt",
    detail: "no LLM provider found — setup will ask (Enter skips; only --produce needs one)",
  };
}

export async function planSetup(
  cfg: ClipykConfig,
  p: SetupProbes,
  opts: SetupOptions,
): Promise<SetupStep[]> {
  const brewAvailable = p.platform === "darwin" ? await p.binRuns("brew", "--version") : false;
  const remote = resolveWhisperBackend(undefined, cfg, p.env);
  const remoteDetail =
    remote.ok && remote.backend.kind === "remote"
      ? `remote transcription configured (${remote.backend.baseUrl}) — local whisper not needed`
      : null;

  return [
    await planFfmpegStep(cfg, p, opts, brewAvailable),
    await planWhisperStep(cfg, p, opts, brewAvailable, remoteDetail),
    planModelStep(cfg, p, opts, remoteDetail),
    await planProviderStep(p, opts),
  ];
}

export function formatPlan(steps: SetupStep[]): string {
  const lines = steps.map((s) => {
    const mark = s.status === "satisfied" ? "✓" : "▸";
    const size = s.sizeMB ? ` (~${s.sizeMB} MB)` : "";
    const action =
      s.status === "satisfied"
        ? s.detail
        : s.status === "download"
          ? `download${size}: ${s.detail}`
          : s.status === "brew"
            ? `brew install ${s.hint}`
            : s.status === "prompt"
              ? s.detail
              : `manual: ${s.hint}`;
    return `${mark} ${s.kind.padEnd(10)} ${action}`;
  });
  const totalMB = steps.reduce((n, s) => n + (s.status === "download" ? (s.sizeMB ?? 0) : 0), 0);
  if (totalMB > 0)
    lines.push(`\n  total download ~${totalMB} MB → everything lands under ~/.clipyk`);
  return lines.join("\n");
}
