import { spawn } from "node:child_process";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
import { createInterface, type Interface } from "node:readline/promises";
import { CONFIG_DIR, loadConfig, saveConfigPatch, type ClipykConfig } from "@clipyk/core";
import {
  MODELS,
  WHISPER_BUILD_HINT,
  modelUrl,
  validModelSources,
  whisperModelPath,
  type BinaryAsset,
} from "./manifest";
import {
  formatPlan,
  managedBinDir,
  planSetup,
  type SetupProbes,
  type SetupStep,
  type StepKind,
} from "./plan";
import { probeBin } from "./probes";
import { PinnedAssetGoneError, download, progressLine } from "./download";
import { extractArchive, findFile, markExecutable } from "./extract";
import { promptForProvider } from "./provider";

/**
 * `clipyk setup` — the whole install, one command (§90: the install cliff
 * is the adoption ceiling; this is the ramp). Downloads pinned static
 * ffmpeg and prebuilt whisper.cpp where upstream publishes them, brews on
 * macOS, fetches the transcription model with resume + checksum, offers to
 * save an LLM key, and records absolute paths in ~/.clipyk/config.json so
 * nothing touches PATH — that last part is the entire Windows story.
 *
 * Setup fills gaps and never takes over a working install: whatever
 * already runs is left exactly where it is. It ends by running the real
 * doctor, because setup's definition of done is doctor's definition of
 * healthy.
 */

export interface SetupCliOptions {
  model?: string;
  skipLlm: boolean;
  force: boolean;
  yes: boolean;
}

/**
 * The hand-install to fall back to when setup's own pinned download is gone
 * (§145). Pure, and exported so the platform matrix is assertable — the whole
 * point is that a Windows or Linux user is never the one who finds out the
 * command was wrong (§136).
 */
const FFMPEG_MANUAL_BY_PLATFORM: Partial<Record<NodeJS.Platform, string>> = {
  darwin: "brew install ffmpeg",
  linux: "sudo apt install ffmpeg",
  win32:
    "winget install ffmpeg — then point CLIPYK_FFMPEG/CLIPYK_FFPROBE (or config.json) at the binaries",
};

function manualInstall(kind: StepKind, platform: NodeJS.Platform): string {
  if (kind === "model") return "download it by hand — `clipyk doctor` prints the exact curl";
  if (kind === "provider") return "set an API key, or install the agy or claude CLI";
  if (kind === "ffmpeg") {
    return (
      FFMPEG_MANUAL_BY_PLATFORM[platform] ??
      "install ffmpeg from https://ffmpeg.org and set CLIPYK_FFMPEG"
    );
  }
  return platform === "darwin" ? "brew install whisper-cpp" : WHISPER_BUILD_HINT;
}

interface StepContext {
  cfg: ClipykConfig;
  opts: SetupCliOptions;
  model: string;
  patch: Partial<ClipykConfig>;
  rl: Interface | null;
}

async function runFfmpegStep(step: SetupStep, patch: Partial<ClipykConfig>): Promise<void> {
  if (step.status === "download" && step.asset) {
    const [ffmpegBin, ffprobeBin] = step.asset.bins;
    if (!ffmpegBin || !ffprobeBin) throw new Error("manifest bug: ffmpeg asset needs two bins");
    const dir = await provision("ffmpeg", step.asset);
    patch.ffmpegPath = mustFind(dir, ffmpegBin);
    patch.ffprobePath = mustFind(dir, ffprobeBin);
    await verifyRuns(patch.ffmpegPath, "-version", "ffmpeg");
    await verifyRuns(patch.ffprobePath, "-version", "ffprobe");
    console.log(`▸ ffmpeg ready: ${patch.ffmpegPath}`);
    return;
  }
  if (step.status === "brew") {
    await brewInstall(step.hint ?? "ffmpeg");
    await verifyRuns("ffmpeg", "-version", "ffmpeg");
    return;
  }
  if (step.status === "manual") {
    console.log(`✗ ffmpeg needs a manual step: ${step.hint}`);
  }
}

async function runWhisperStep(step: SetupStep, patch: Partial<ClipykConfig>): Promise<void> {
  if (step.status === "download" && step.asset) {
    const [whisperBin] = step.asset.bins;
    if (!whisperBin) throw new Error("manifest bug: whisper asset needs a bin");
    const dir = await provision("whisper", step.asset);
    const bin = mustFind(dir, whisperBin);
    await verifyRuns(bin, "--help", "whisper-cli", WHISPER_BUILD_HINT);
    patch.whisperPath = bin;
    console.log(`▸ whisper-cli ready: ${bin}`);
    return;
  }
  if (step.status === "brew") {
    await brewInstall(step.hint ?? "whisper-cpp");
    await verifyRuns("whisper-cli", "--help", "whisper-cli", WHISPER_BUILD_HINT);
    return;
  }
  if (step.status === "manual") {
    console.log(`✗ whisper-cli needs a manual step: ${step.hint}`);
  }
}

function logModelNotes(model: string): (typeof MODELS)[string] | undefined {
  const info = MODELS[model];
  if (info?.note) console.log(`▸ ${model}: ${info.note}`);
  if (!info) {
    console.log(`▸ ${model} isn't in the pinned table — downloading without a checksum.`);
  } else if (!info.sha1) {
    console.log(`▸ ${model} has no pinned checksum yet — downloading without one.`);
  }
  return info;
}

function resolveModelSources(cfg: ClipykConfig): Record<string, string> | undefined {
  const sources = validModelSources(cfg.modelSources);
  if (cfg.modelSources !== undefined && sources === undefined) {
    console.log("⚠ config modelSources ignored — expected an object of name → URL strings");
  }
  return sources;
}

async function runModelStep(step: SetupStep, ctx: StepContext): Promise<void> {
  if (step.status === "manual") {
    console.log(`✗ model needs a manual step: ${step.hint}`);
    return;
  }
  if (step.status !== "download") return;

  const modelPath = whisperModelPath(ctx.model, ctx.cfg.modelDir);
  const info = logModelNotes(ctx.model);
  const sizeNote = info?.sizeMB ? ` (~${info.sizeMB} MB)` : "";
  console.log(`▸ downloading ggml-${ctx.model}.bin${sizeNote}…`);
  await download(modelUrl(ctx.model, resolveModelSources(ctx.cfg)), modelPath, {
    sha1: info?.sha1,
    onProgress: progressLine(`ggml-${ctx.model}.bin`),
  });
  console.log(`▸ model ready: ${modelPath}`);
  if (ctx.opts.model && ctx.opts.model !== ctx.cfg.model) ctx.patch.model = ctx.opts.model;
}

async function runProviderStep(step: SetupStep, rl: Interface | null): Promise<void> {
  if (step.status !== "prompt") return;
  if (rl) {
    await promptForProvider({ ask: (q) => rl.question(q), say: (l) => console.log(l) }, CONFIG_DIR);
    return;
  }
  console.log(
    "▸ no LLM provider configured (non-interactive run) — needed for --produce only; " +
      "a logged-in Claude Code or Google Antigravity (agy) CLI is picked up automatically, " +
      "or set ANTHROPIC_API_KEY or GEMINI_API_KEY when you want it.",
  );
}

async function executeStep(step: SetupStep, ctx: StepContext): Promise<void> {
  if (step.kind === "ffmpeg") return runFfmpegStep(step, ctx.patch);
  if (step.kind === "whisper") return runWhisperStep(step, ctx.patch);
  if (step.kind === "model") return runModelStep(step, ctx);
  return runProviderStep(step, ctx.rl);
}

function formatStepFailure(kind: StepKind, err: unknown, platform: NodeJS.Platform): string {
  const msg = err instanceof Error ? err.message : String(err);
  const detour =
    err instanceof PinnedAssetGoneError
      ? `\n  Until it is re-pinned, install it yourself: ${manualInstall(kind, platform)}`
      : "";
  return `${msg}${detour}`;
}

async function shouldProceed(steps: SetupStep[], rl: Interface | null): Promise<boolean> {
  if (!rl || !steps.some((s) => s.status !== "satisfied")) return true;
  const answer = (await rl.question("Proceed? [Y/n] ")).trim().toLowerCase();
  return answer !== "n" && answer !== "no";
}

async function runAllSteps(
  steps: SetupStep[],
  ctx: StepContext,
  platform: NodeJS.Platform,
): Promise<string[]> {
  const failures: string[] = [];
  const runAt = async (index: number): Promise<void> => {
    if (index >= steps.length) return;
    const step = steps[index]!;
    try {
      await executeStep(step, ctx);
    } catch (err) {
      const detail = formatStepFailure(step.kind, err, platform);
      failures.push(`${step.kind}: ${detail}`);
      console.error(`✗ ${step.kind} failed: ${detail}`);
    }
    await runAt(index + 1);
  };
  await runAt(0);
  return failures;
}

export async function setup(
  opts: SetupCliOptions,
): Promise<{ stepsTotal: number; stepsSatisfied: number; stepsFailed: number }> {
  const cfg = loadConfig();
  const model = opts.model ?? cfg.model;
  const probes: SetupProbes = {
    binRuns: probeBin,
    exists: existsSync,
    platform: process.platform,
    arch: process.arch,
    env: process.env,
  };
  const steps = await planSetup(cfg, probes, {
    configDir: CONFIG_DIR,
    model,
    force: opts.force,
    skipLlm: opts.skipLlm,
  });

  console.log("clipyk setup — plan:\n");
  console.log(formatPlan(steps));
  console.log("");

  const interactive = process.stdin.isTTY && !opts.yes;
  const rl = interactive ? createInterface({ input: process.stdin, output: process.stdout }) : null;
  const patch: Partial<ClipykConfig> = {};
  let failures: string[] = [];
  try {
    if (!(await shouldProceed(steps, rl))) {
      console.log("▸ nothing changed.");
      return { stepsTotal: steps.length, stepsSatisfied: 0, stepsFailed: 0 };
    }
    failures = await runAllSteps(steps, { cfg, opts, model, patch, rl }, probes.platform);
    if (Object.keys(patch).length > 0) {
      console.log(`▸ recorded in ${saveConfigPatch(patch)}`);
    }
  } finally {
    rl?.close();
  }

  // Setup's exit criterion is doctor's: all green, or the exact fix per line.
  console.log("");
  const [{ runDoctor, formatDoctor, realProbes }, { resolveEditorPageDir }] = await Promise.all([
    import("../doctor"),
    import("../edit"),
  ]);
  const checks = await runDoctor(loadConfig(), realProbes(resolveEditorPageDir()));
  console.log(formatDoctor(checks));
  if (failures.length > 0) {
    process.exitCode = 1;
  } else {
    console.log(
      "\nTip: run `clipyk skills` to install the creator skills globally for Claude Code, Codex, Gemini CLI, Cursor, Windsurf, or Antigravity.",
    );
  }
  return {
    stepsTotal: steps.length,
    stepsSatisfied: steps.filter((s) => s.status === "satisfied").length,
    stepsFailed: failures.length,
  };
}

/** Download an asset (with resume) and extract it under the managed bin dir. */
async function provision(kind: string, asset: BinaryAsset): Promise<string> {
  const archive = join(CONFIG_DIR, "downloads", basename(new URL(asset.url).pathname));
  const destDir = join(managedBinDir(CONFIG_DIR), `${kind}-${asset.version}`);
  console.log(`▸ downloading ${basename(archive)} (~${asset.sizeMB} MB)…`);
  await download(asset.url, archive, {
    sha256: asset.sha256,
    onProgress: progressLine(basename(archive)),
  });
  rmSync(destDir, { recursive: true, force: true });
  mkdirSync(destDir, { recursive: true });
  await extractArchive(archive, destDir);
  for (const bin of asset.bins) {
    const found = findFile(destDir, bin);
    if (found) markExecutable(found);
  }
  // The archive did its job; ~160 MB of zip has no second life.
  rmSync(archive, { force: true });
  return destDir;
}

function mustFind(dir: string, bin: string): string {
  const found = findFile(dir, bin);
  if (!found) {
    throw new Error(
      `extracted archive doesn't contain ${bin} — upstream layout changed; ` +
        "please open an issue with this output",
    );
  }
  return found;
}

async function verifyRuns(bin: string, arg: string, name: string, hint?: string): Promise<void> {
  if (await probeBin(bin, arg)) return;
  throw new Error(
    `${name} was installed but doesn't run on this machine (${bin}).` +
      (hint ? `\nFallback: ${hint}` : ""),
  );
}

function brewInstall(formula: string): Promise<void> {
  console.log(`▸ brew install ${formula}…`);
  return new Promise((resolve, reject) => {
    const child = spawn("brew", ["install", formula], { stdio: "inherit" });
    child.on("error", (e) => reject(new Error(`brew failed to start: ${e.message}`)));
    child.on("exit", (code) =>
      code === 0 ? resolve() : reject(new Error(`brew install ${formula} exited ${code}`)),
    );
  });
}
