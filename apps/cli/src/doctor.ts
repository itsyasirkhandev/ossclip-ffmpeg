import { existsSync } from "node:fs";
import type { ClipykConfig } from "@clipyk/core";
import { modelUrl, validModelSources, whisperModelPath } from "./setup/manifest";
import { detectLlmProvider, probeBin } from "./setup/probes";
import { WHISPER_API_KEY_ENV, resolveWhisperBackend } from "./whisper-backend";

/**
 * `clipyk doctor` (R18 §90a): check every prerequisite and print the exact
 * fix — because the install cliff is the adoption ceiling. Seven
 * preconditions stand between a first-time user and their first frame, and
 * every one that fails silently becomes a GitHub issue instead of a
 * one-line fix the tool could have printed itself.
 *
 * Since `clipyk setup` exists, doctor and setup are two halves of one
 * contract: setup is the fix doctor prints first, and doctor is the
 * verification setup ends with. The manual command stays on every fix line
 * for people who'd rather own their toolchain.
 *
 * Checks are pure over injected probes so the table is unit-testable; the
 * CLI wires the real spawn/existsSync in. The provider check MUST run after
 * `loadEnvFiles` (R16 §77) or a key living in `.env` reports a false
 * negative — `program.ts` loads env at module top, before any command runs.
 */

export interface DoctorCheck {
  name: string;
  ok: boolean;
  /** What was found (the path/provider that satisfied the check). */
  detail: string;
  /** The exact fix, present only when !ok. */
  fix?: string;
}

export interface DoctorProbes {
  /** Does spawning this binary work at all (any exit code counts)? */
  binRuns(bin: string, arg: string): Promise<boolean>;
  exists(path: string): boolean;
  env: NodeJS.ProcessEnv;
  platform: NodeJS.Platform;
  nodeMajor: number;
  /** Resolved editor page dir, or null if no candidate exists. */
  editorPageDir: string | null;
}

/** brew on mac, apt on linux, winget/prebuilt on windows — generic covers the rest. */
const installHint = (
  platform: NodeJS.Platform,
  brew: string,
  apt: string,
  win: string,
  generic: string,
): string =>
  platform === "darwin" ? brew : platform === "linux" ? apt : platform === "win32" ? win : generic;

/** Every installable prerequisite leads with the one-command ramp. */
const viaSetup = (manual: string): string => "run `clipyk setup` — or manually: " + manual;

const notNeeded = (found: string): string =>
  `${found} not found — not needed: remote transcription configured`;

function checkNode(p: DoctorProbes): DoctorCheck {
  const ok = p.nodeMajor >= 22;
  return {
    name: "node",
    ok,
    detail: `v${p.nodeMajor}`,
    ...(ok
      ? {}
      : {
          fix: "clipyk needs Node ≥ 22 — install from https://nodejs.org or via your version manager",
        }),
  };
}

async function checkFfmpeg(cfg: ClipykConfig, p: DoctorProbes): Promise<DoctorCheck> {
  const ok = await p.binRuns(cfg.ffmpegPath, "-version");
  const fix = viaSetup(
    installHint(
      p.platform,
      "brew install ffmpeg",
      "sudo apt install ffmpeg",
      "winget install ffmpeg",
      "install ffmpeg from https://ffmpeg.org",
    ) + " — or point CLIPYK_FFMPEG (or config.json ffmpegPath) at the binary",
  );
  return { name: "ffmpeg", ok, detail: cfg.ffmpegPath, ...(ok ? {} : { fix }) };
}

async function checkFfprobe(cfg: ClipykConfig, p: DoctorProbes): Promise<DoctorCheck> {
  const ok = await p.binRuns(cfg.ffprobePath, "-version");
  const fix = viaSetup(
    installHint(
      p.platform,
      "brew install ffmpeg (provides ffprobe)",
      "sudo apt install ffmpeg (provides ffprobe)",
      "winget install ffmpeg (provides ffprobe)",
      "ffprobe ships with ffmpeg — https://ffmpeg.org",
    ) + " — or set CLIPYK_FFPROBE",
  );
  return { name: "ffprobe", ok, detail: cfg.ffprobePath, ...(ok ? {} : { fix }) };
}

async function checkWhisperCli(
  cfg: ClipykConfig,
  p: DoctorProbes,
  hasRemote: boolean,
): Promise<DoctorCheck> {
  const whisperOk = await p.binRuns(cfg.whisperPath, "--help");
  const ok = whisperOk || hasRemote;
  const detail = whisperOk
    ? cfg.whisperPath
    : hasRemote
      ? notNeeded(cfg.whisperPath)
      : cfg.whisperPath;
  const fix = viaSetup(
    installHint(
      p.platform,
      "brew install whisper-cpp",
      "download a prebuilt from https://github.com/ggml-org/whisper.cpp/releases",
      "download whisper-blas-bin-x64.zip from https://github.com/ggml-org/whisper.cpp/releases",
      "build whisper.cpp from source: https://github.com/ggml-org/whisper.cpp",
    ) + " — or point CLIPYK_WHISPER at your whisper-cli",
  );
  return { name: "whisper-cli", ok, detail, ...(ok ? {} : { fix }) };
}

function checkWhisperModel(cfg: ClipykConfig, p: DoctorProbes, hasRemote: boolean): DoctorCheck {
  // Same resolution `produce` uses (whisperModelPath — one rule, three sites).
  const modelPath = whisperModelPath(cfg.model, cfg.modelDir);
  const modelOk = p.exists(modelPath);
  const ok = modelOk || hasRemote;
  const detail = modelOk ? modelPath : hasRemote ? notNeeded(modelPath) : modelPath;
  const fix = viaSetup(
    `mkdir -p ${cfg.modelDir} && curl -L -o ${modelPath} ` +
      modelUrl(cfg.model, validModelSources(cfg.modelSources)),
  );
  return { name: `whisper model (${cfg.model})`, ok, detail, ...(ok ? {} : { fix }) };
}

function checkRemoteBackend(remoteBackend: {
  baseUrl: string;
  model: string;
  apiKey?: string;
}): DoctorCheck {
  const keyStatus =
    remoteBackend.apiKey !== undefined
      ? `${WHISPER_API_KEY_ENV} set`
      : `no API key (fine for self-hosted; Groq needs ${WHISPER_API_KEY_ENV})`;
  return {
    name: "remote transcription",
    ok: true,
    detail: `${remoteBackend.baseUrl} · model ${remoteBackend.model} · ${keyStatus}`,
  };
}

async function checkLlmProvider(p: DoctorProbes): Promise<DoctorCheck> {
  const provider = await detectLlmProvider((bin, args) => p.binRuns(bin, args), p.env);
  if (provider !== null) {
    return { name: "LLM provider", ok: true, detail: provider };
  }
  return {
    name: "LLM provider",
    ok: false,
    detail:
      "no agy or claude CLI on PATH and no key set — needed for --produce; cut+captions works without",
    fix:
      "run `clipyk setup` (it can save a key for you), or " +
      "export ANTHROPIC_API_KEY or GEMINI_API_KEY (a .env file works — see README), " +
      "or install Claude Code (https://claude.com/claude-code) and log in, " +
      "or install Google Antigravity (https://antigravity.google) and log in",
  };
}

function checkEditorPage(p: DoctorProbes): DoctorCheck {
  if (p.editorPageDir !== null) {
    return { name: "editor page", ok: true, detail: p.editorPageDir };
  }
  return {
    name: "editor page",
    ok: false,
    detail: "not built — needed for `clipyk edit` only",
    fix: "run `bun run build` once in the clipyk checkout (npm installs ship it prebuilt)",
  };
}

export async function runDoctor(cfg: ClipykConfig, p: DoctorProbes): Promise<DoctorCheck[]> {
  const remote = resolveWhisperBackend(undefined, cfg, p.env);
  const remoteBackend = remote.ok && remote.backend.kind === "remote" ? remote.backend : null;
  const hasRemote = remoteBackend !== null;

  const checks: DoctorCheck[] = [
    checkNode(p),
    await checkFfmpeg(cfg, p),
    await checkFfprobe(cfg, p),
    await checkWhisperCli(cfg, p, hasRemote),
    checkWhisperModel(cfg, p, hasRemote),
  ];
  if (remoteBackend !== null) checks.push(checkRemoteBackend(remoteBackend));
  checks.push(await checkLlmProvider(p), checkEditorPage(p));
  return checks;
}

export function formatDoctor(checks: DoctorCheck[]): string {
  const lines = checks.map((c) => {
    const head = `${c.ok ? "✓" : "✗"} ${c.name.padEnd(24)} ${c.detail}`;
    return c.fix ? `${head}\n  ↳ ${c.fix}` : head;
  });
  const missing = checks.filter((c) => !c.ok).length;
  lines.push(
    missing === 0
      ? "\nAll checks passed — you're ready to `clipyk produce`."
      : `\n${missing} check${missing === 1 ? "" : "s"} failed — fixes above, then re-run \`clipyk doctor\`.`,
  );
  return lines.join("\n");
}

/** The real probes the CLI wires in. */
export const realProbes = (editorPageDir: string | null): DoctorProbes => ({
  binRuns: probeBin,
  exists: existsSync,
  env: process.env,
  platform: process.platform,
  nodeMajor: Number.parseInt(process.versions.node, 10),
  editorPageDir,
});
