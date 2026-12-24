import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  AudioEnhancePresetSchema,
  OverrideDocSchema,
  loadConfig,
  loudnorm,
  type AudioEnhancePreset,
  type OverrideDoc,
} from "@clipyk/core";
import { recordedOutPath, type RecordedCommand } from "./cover";
import { resolveFastExportOutPath, type ChunkRenderWorker } from "./edit-chunk-worker";
import { resolveAudioEnhance } from "./produce/flag-resolvers";
import { pinReviewedScenes, renderReplayArgs } from "./render-replay-args";

const CUTS_SYNC_BASENAME = ".fast-export-cuts-hash";

interface CutsSyncRecord {
  cutsHash: string;
  propsHash: string;
}

function sha256Text(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

async function hashFileText(filePath: string): Promise<string> {
  if (!existsSync(filePath)) return "missing";
  try {
    return sha256Text(await readFile(filePath, "utf8"));
  } catch {
    return "unreadable";
  }
}

function hashCutsAndCleanup(doc: OverrideDoc): string {
  return sha256Text(JSON.stringify({ cuts: doc.cuts, cleanup: doc.cleanup }));
}

function hasCutsOrCleanupOverrides(doc: OverrideDoc): boolean {
  if (doc.cuts.length > 0) return true;
  if (doc.cleanup.kept.length > 0 || doc.cleanup.dismissed.length > 0) return true;
  return Object.values(doc.cleanup.reasons).includes(false);
}

export function extractAudioEnhanceFlag(args: readonly string[]): AudioEnhancePreset | undefined {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    let raw: string | undefined;
    if (arg === "--audio-enhance") {
      raw = args[i + 1];
    } else if (arg.startsWith("--audio-enhance=")) {
      raw = arg.slice("--audio-enhance=".length);
    }
    if (raw !== undefined) {
      const parsed = AudioEnhancePresetSchema.safeParse(raw);
      if (parsed.success) return parsed.data;
    }
  }
  return undefined;
}

async function readProductionAudioEnhance(
  workdir: string,
): Promise<AudioEnhancePreset | undefined> {
  const prodPath = join(workdir, "production.json");
  if (!existsSync(prodPath)) return undefined;
  try {
    const prod = JSON.parse(await readFile(prodPath, "utf8")) as { audioEnhance?: unknown };
    const parsed = AudioEnhancePresetSchema.safeParse(prod.audioEnhance);
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

export async function resolveFastExportAudioEnhance(
  workdir: string,
  cmd: Pick<RecordedCommand, "args"> | null,
  configAudioEnhance?: unknown,
): Promise<AudioEnhancePreset> {
  const flagPreset = cmd !== null ? extractAudioEnhanceFlag(cmd.args) : undefined;
  if (flagPreset !== undefined) return flagPreset;
  const prodPreset = await readProductionAudioEnhance(workdir);
  if (prodPreset !== undefined) return prodPreset;
  const cfgValue =
    configAudioEnhance !== undefined ? configAudioEnhance : loadConfig().audioEnhance;
  return resolveAudioEnhance(undefined, cfgValue).enhance;
}

async function readCutsSyncRecord(workdir: string): Promise<CutsSyncRecord | null> {
  const syncPath = join(workdir, CUTS_SYNC_BASENAME);
  if (!existsSync(syncPath)) return null;
  try {
    const parsed = JSON.parse(await readFile(syncPath, "utf8")) as Partial<CutsSyncRecord>;
    if (typeof parsed.cutsHash === "string" && typeof parsed.propsHash === "string") {
      return { cutsHash: parsed.cutsHash, propsHash: parsed.propsHash };
    }
  } catch {
    // treat corrupt sync marker as missing
  }
  return null;
}

async function writeCutsSyncRecord(workdir: string, record: CutsSyncRecord): Promise<void> {
  await writeFile(join(workdir, CUTS_SYNC_BASENAME), `${JSON.stringify(record)}\n`, "utf8");
}

function propsNewerThanOverrides(propsPath: string, overridesPath: string): boolean {
  try {
    return statSync(propsPath).mtimeMs >= statSync(overridesPath).mtimeMs;
  } catch {
    return false;
  }
}

export async function needsCutsReplan(
  workdir: string,
): Promise<{ needed: boolean; cutsHash: string; propsHash: string }> {
  const overridesPath = join(workdir, "overrides.json");
  const propsPath = join(workdir, "render-props.json");
  if (!existsSync(overridesPath) || !existsSync(propsPath)) {
    return { needed: false, cutsHash: "", propsHash: "" };
  }
  let overrideDoc: OverrideDoc;
  try {
    const parsed = OverrideDocSchema.safeParse(JSON.parse(await readFile(overridesPath, "utf8")));
    if (!parsed.success) return { needed: false, cutsHash: "", propsHash: "" };
    overrideDoc = parsed.data;
  } catch {
    return { needed: false, cutsHash: "", propsHash: "" };
  }

  const cutsHash = hashCutsAndCleanup(overrideDoc);
  const [propsHash, recorded] = await Promise.all([
    hashFileText(propsPath),
    readCutsSyncRecord(workdir),
  ]);

  if (recorded !== null) {
    const inSync = recorded.cutsHash === cutsHash && recorded.propsHash === propsHash;
    return { needed: !inSync && recorded.cutsHash !== cutsHash, cutsHash, propsHash };
  }

  if (
    !hasCutsOrCleanupOverrides(overrideDoc) ||
    propsNewerThanOverrides(propsPath, overridesPath)
  ) {
    await writeCutsSyncRecord(workdir, { cutsHash, propsHash }).catch(() => undefined);
    return { needed: false, cutsHash, propsHash };
  }

  return { needed: true, cutsHash, propsHash };
}

async function runProduceNoRender(workdir: string, cmd: RecordedCommand): Promise<void> {
  const scenesPath = await pinReviewedScenes(workdir, false);
  const baseArgs = cmd.args[0] === "produce" ? [...cmd.args] : ["produce", ...cmd.args];
  const replayArgs = [...renderReplayArgs(baseArgs, { scenesPath, replan: false }), "--no-render"];

  await new Promise<void>((resolvePromise, rejectPromise) => {
    const child = spawn(cmd.execPath, [...cmd.execArgv, cmd.script, ...replayArgs], {
      cwd: cmd.cwd,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, INIT_CWD: cmd.cwd, CLIPYK_REPLAY_WORKDIR: workdir },
    });
    let stderrTail = "";
    child.stderr?.on("data", (chunk: Buffer) => {
      stderrTail = `${stderrTail}${chunk.toString()}`.slice(-2000);
    });
    child.on("error", (err) => rejectPromise(err));
    child.on("exit", (code) => {
      if (code === 0) resolvePromise();
      else
        rejectPromise(
          new Error(`produce --no-render exited with code ${code ?? 1}: ${stderrTail.trim()}`),
        );
    });
  });
}

export async function syncCutsAndCleanupIfNeeded(
  workdir: string,
  cmd: RecordedCommand | null,
  spawnNoRender: (workdir: string, cmd: RecordedCommand) => Promise<void> = runProduceNoRender,
): Promise<boolean> {
  const check = await needsCutsReplan(workdir);
  if (!check.needed || cmd === null) return false;
  await spawnNoRender(workdir, cmd);
  const nextPropsHash = await hashFileText(join(workdir, "render-props.json"));
  await writeCutsSyncRecord(workdir, { cutsHash: check.cutsHash, propsHash: nextPropsHash });
  return true;
}

async function readOutputDurationSec(workdir: string): Promise<number | null> {
  const propsPath = join(workdir, "render-props.json");
  if (!existsSync(propsPath)) return null;
  try {
    const parsed = JSON.parse(await readFile(propsPath, "utf8")) as { outputDurationSec?: unknown };
    return typeof parsed.outputDurationSec === "number" && parsed.outputDurationSec > 0
      ? parsed.outputDurationSec
      : null;
  } catch {
    return null;
  }
}

export async function runFastExport(opts: {
  workdir: string;
  worker: ChunkRenderWorker;
  cmd: RecordedCommand | null;
  lastRenderOut: string | null;
  spawnNoRender?: (workdir: string, cmd: RecordedCommand) => Promise<void>;
  runLoudnorm?: typeof loudnorm;
  configAudioEnhance?: unknown;
}): Promise<string> {
  await syncCutsAndCleanupIfNeeded(opts.workdir, opts.cmd, opts.spawnNoRender);
  const nextDurationSec = await readOutputDurationSec(opts.workdir);
  if (nextDurationSec !== null) {
    opts.worker.updateDuration(nextDurationSec);
  }
  await opts.worker.ensureAllReady();

  const targetOutPath = resolveFastExportOutPath({
    workdir: opts.workdir,
    lastRenderOut: opts.lastRenderOut,
    cmd: opts.cmd,
    recordedOut: opts.cmd === null ? null : recordedOutPath(opts.cmd),
  });
  const rawStitchedPath = join(opts.workdir, "stitched.raw.mp4");
  const audioEnhance = await resolveFastExportAudioEnhance(
    opts.workdir,
    opts.cmd,
    opts.configAudioEnhance,
  );
  const ffmpegPath = opts.worker.getFfmpegPath();

  try {
    await opts.worker.stitchAll(rawStitchedPath);
    await mkdir(dirname(targetOutPath), { recursive: true });
    await (opts.runLoudnorm ?? loudnorm)(
      { ffmpegPath, ffprobePath: ffmpegPath },
      rawStitchedPath,
      targetOutPath,
      { enhance: audioEnhance },
    );
    opts.worker.setStitchedOutPath(targetOutPath);
    return targetOutPath;
  } finally {
    await rm(rawStitchedPath, { force: true }).catch(() => undefined);
  }
}
