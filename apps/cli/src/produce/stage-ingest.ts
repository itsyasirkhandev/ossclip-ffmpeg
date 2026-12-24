import { createHash } from "node:crypto";
import { existsSync, readdirSync, statSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import {
  CLIP_SNAP_TOLERANCE,
  RedactionStyleSchema,
  concatFolder,
  cropFilter,
  detectContentRect,
  extractAudio,
  folderManifestKey,
  listFolderVideos,
  loadConfig,
  originalFrame,
  outInsideInputFolderMessage,
  outPathInsideInput,
  probe,
  resolveOutputFrame,
  smallestSource,
  type RedactionStyle,
} from "@clipyk/core";
import { ensureParentDir, expandHome } from "../paths";
import { PhaseTimer } from "../phase-timing";
import {
  strandedOverrideSiblings,
  strandedPointerLine,
  workdirBaseName,
} from "../stranded-overrides";
import { isInteractive } from "../interactive/tty";
import { StageAnimator } from "../ui/animation";
import { configuredBaseTheme, resolveLlmEffort, validDictionary } from "./editorial-resolvers";
import { compileRedactPattern, resolveResolution } from "./flag-resolvers";
import {
  defaultOutPath,
  deriveWorkdir,
  preflight,
  replayWorkdirWarning,
  sha1File,
} from "./fs-helpers";
import type { MediaTools, ProduceOptions } from "./types";

type FolderListing = Awaited<ReturnType<typeof listFolderVideos>>;

function validateUnpinnedClipFlags(opts: ProduceOptions): void {
  if (opts.scenes) {
    throw new Error(
      "--clip cannot be combined with hand-authored --scenes — the window is the producer's call.",
    );
  }
  if (!opts.produce) {
    throw new Error(
      "--clip needs the producer's editorial judgement: add --produce. " +
        "There is no heuristic fallback for picking the window.",
    );
  }
}

function validateClipFlags(opts: ProduceOptions): void {
  if (opts.clip !== undefined && opts.clipWindow === undefined) {
    validateUnpinnedClipFlags(opts);
  }
  if (opts.clipWindow === undefined) return;
  if (opts.noLlm === true) return;
  if (opts.clip === undefined) {
    throw new Error("--clip-window is recorded by --clip runs for replay — pass --clip too.");
  }
  if (!opts.produce && !opts.scenes) {
    throw new Error("--clip-window replays a --clip run's plan — pass --produce or --scenes too.");
  }
}

function isDirectoryPath(p: string): boolean {
  if (/[/\\]$/.test(p) || /^[a-zA-Z]:$/.test(p)) return true;
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function resolveValidatedOutPath(
  opts: ProduceOptions,
  originalInput: string,
  isFolder: boolean,
  baseCwd: string,
): string {
  const outArg = opts.out !== undefined ? expandHome(opts.out) : undefined;
  let outPath = outArg
    ? isAbsolute(outArg)
      ? outArg
      : resolve(baseCwd, outArg)
    : resolve(defaultOutPath(originalInput));
  if (isDirectoryPath(outPath)) {
    outPath = join(outPath, basename(defaultOutPath(originalInput)));
  }
  if (isFolder && outPathInsideInput(outPath, originalInput)) {
    throw new Error(outInsideInputFolderMessage(originalInput));
  }
  ensureParentDir(outPath);
  return outPath;
}

async function probeFolderDimensions(
  tools: MediaTools,
  input: string,
  entries: FolderListing["entries"],
): Promise<{ width: number; height: number } | null> {
  const settled = await Promise.allSettled(
    entries.map((entry) => probe(tools, join(input, entry.name))),
  );
  const sizes: Array<{ width: number; height: number }> = [];
  for (const result of settled) {
    if (result.status === "fulfilled") {
      sizes.push({ width: result.value.width, height: result.value.height });
    }
  }
  return smallestSource(sizes);
}

async function probeSourceDimensions(
  tools: MediaTools,
  input: string,
  isFolder: boolean,
  folderListing: FolderListing | undefined,
): Promise<{
  dim: { width: number; height: number } | null;
  folderListing: FolderListing | undefined;
}> {
  try {
    if (isFolder) {
      const listing = folderListing ?? (await listFolderVideos(input));
      return {
        dim: await probeFolderDimensions(tools, input, listing.entries),
        folderListing: listing,
      };
    }
    const p = await probe(tools, input);
    return { dim: { width: p.width, height: p.height }, folderListing };
  } catch {
    return { dim: null, folderListing };
  }
}

async function resolveFrameAndOutput(
  opts: ProduceOptions,
  cfg: ReturnType<typeof loadConfig>,
  tools: MediaTools,
  input: string,
  isFolder: boolean,
) {
  let folderListing: FolderListing | undefined;
  let originalSourceDim: { width: number; height: number } | null = null;
  let frame: { width: number; height: number };

  if (opts.aspect === "16:9") {
    frame = { width: 1920, height: 1080 };
  } else if (opts.aspect === "original") {
    const probed = await probeSourceDimensions(tools, input, isFolder, folderListing);
    folderListing = probed.folderListing;
    originalSourceDim = probed.dim;
    frame = originalFrame(originalSourceDim ?? { width: 0, height: 0 });
  } else {
    frame = { width: 1080, height: 1920 };
  }

  const resolution = resolveResolution(opts.resolution, cfg.resolution);
  let sourceDim = originalSourceDim;
  if (!sourceDim && resolution === "auto") {
    const probed = await probeSourceDimensions(tools, input, isFolder, folderListing);
    folderListing = probed.folderListing;
    sourceDim = probed.dim;
  }
  const output = resolveOutputFrame({
    frame,
    source: sourceDim ?? { width: 0, height: 0 },
    resolution,
  });
  if (output.scale !== 1) {
    console.log(`▸ resolution: ${output.width}x${output.height} (${resolution})`);
  }
  return { frame, landscape: frame.width > frame.height, resolution, output, folderListing };
}

function logStrandedFolderOverrides(work: string, input: string, hash: string): void {
  if (existsSync(join(work, "overrides.json"))) return;
  try {
    const workRoot = dirname(work);
    const entries = readdirSync(workRoot, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => {
        const overrides = join(workRoot, d.name, "overrides.json");
        const st = existsSync(overrides) ? statSync(overrides) : null;
        return { name: d.name, hasOverrides: st !== null, mtimeMs: st?.mtimeMs ?? 0 };
      });
    const stranded = strandedOverrideSiblings({
      base: workdirBaseName(input),
      currentHash: hash,
      entries,
    });
    for (const name of stranded) console.log(strandedPointerLine(join(workRoot, name)));
  } catch {
    // Courtesy pointer only.
  }
}

async function maybeConcatFolderInput(args: {
  tools: MediaTools;
  input: string;
  folderListing: FolderListing;
  work: string;
  sort: "name" | "mtime";
  output: { width: number; height: number };
  phases: PhaseTimer;
}): Promise<{ path: string; clipDurations: number[] }> {
  const result = await args.phases.time("ffmpeg", () =>
    concatFolder(args.tools, args.input, args.folderListing, args.work, args.sort, {
      w: args.output.width,
      h: args.output.height,
    }),
  );
  console.log(
    `▸ folder: ${result.clips.length} clip(s), sorted by ${args.sort}, ` +
      `concat ${result.durationSec.toFixed(1)}s${result.cached ? " (cached)" : ""}`,
  );
  if (result.nonVideoCount > 0) {
    console.log(
      `  ${result.nonVideoCount} non-video file${result.nonVideoCount === 1 ? "" : "s"} ignored`,
    );
  }
  if (result.clipykOutputCount > 0) {
    console.log(
      `▸ folder: skipped ${result.clipykOutputCount} clipyk output ` +
        `file${result.clipykOutputCount === 1 ? "" : "s"}`,
    );
  }
  result.clips.forEach((c, i) => {
    console.log(`  ${i + 1}. ${c.name} (${c.durationSec.toFixed(2)}s)`);
  });
  return { path: result.path, clipDurations: result.clips.map((c) => c.durationSec) };
}

async function extractAudioIfMissing(
  tools: MediaTools,
  input: string,
  work: string,
): Promise<string> {
  const audioPath = join(work, "audio.wav");
  if (existsSync(audioPath)) return audioPath;
  const anim = isInteractive()
    ? new StageAnimator(
        "AUDIO STREAM",
        "Extracting 16kHz uncompressed audio stream from source...",
        "audio",
      ).start()
    : null;
  if (!anim) console.log("▸ extracting audio…");
  await extractAudio(tools, input, audioPath);
  anim?.stop();
  return audioPath;
}

async function extractAndDetectMedia(
  tools: MediaTools,
  input: string,
  work: string,
  sourceProbe: Awaited<ReturnType<typeof probe>>,
) {
  const audioPath = await extractAudioIfMissing(tools, input, work);
  const letterboxAnim = isInteractive()
    ? new StageAnimator(
        "LETTERBOX SCANNER",
        "Scanning video for letterbox black bars & content boundaries...",
        "render",
      ).start()
    : null;
  const detection = await detectContentRect(tools, input, sourceProbe, { cacheDir: work });
  letterboxAnim?.stop();
  const cropVf = cropFilter(detection.uniform);
  if (detection.uniform && !detection.uniform.full) {
    console.log(
      `▸ source is letterboxed: content ${detection.uniform.w}×${detection.uniform.h} at ` +
        `x ${detection.uniform.x}, y ${detection.uniform.y} (bars trimmed everywhere downstream)`,
    );
  }
  return { audioPath, detection, contentTimeline: detection.timeline, cropVf };
}

function resolveDictionaryOption(
  opts: ProduceOptions,
  cfg: ReturnType<typeof loadConfig>,
): string[] {
  const configDictionary = validDictionary(cfg.dictionary);
  if (
    opts.dictionary === undefined &&
    cfg.dictionary !== undefined &&
    configDictionary === undefined
  ) {
    console.log("⚠ config dictionary ignored — expected an array of non-empty strings");
  }
  const dictionary = opts.dictionary ?? configDictionary ?? [];
  if (dictionary.length > 0) console.log(`▸ dictionary: ${dictionary.join(", ")}`);
  return dictionary;
}

function resolveRunConfig(opts: ProduceOptions, cfg: ReturnType<typeof loadConfig>) {
  const dictionary = resolveDictionaryOption(opts, cfg);
  const { effort: llmEffort, warning: llmEffortWarning } = resolveLlmEffort(
    opts.llmEffort,
    cfg.llmEffort,
  );
  if (llmEffortWarning) console.log(llmEffortWarning);
  const { theme: configBaseTheme, warning: themeWarning } = configuredBaseTheme(cfg.theme);
  if (themeWarning) console.log(themeWarning);
  const effectiveBaseTheme =
    opts.accent || opts.accent2
      ? {
          ...configBaseTheme,
          ...(opts.accent ? { accent: opts.accent } : {}),
          ...(opts.accent2 ? { accent2: opts.accent2 } : {}),
        }
      : configBaseTheme;
  return { dictionary, llmEffort, configBaseTheme: effectiveBaseTheme };
}

async function computeInputHash(
  input: string,
  folderListing: FolderListing | undefined,
  sort: "name" | "mtime",
): Promise<string> {
  if (!folderListing) return (await sha1File(input)).slice(0, 8);
  return createHash("sha1")
    .update(folderManifestKey(folderListing.entries, sort))
    .digest("hex")
    .slice(0, 8);
}

async function prepareFolderListing(
  input: string,
  isFolder: boolean,
  initialListing: FolderListing | undefined,
  sortExplicit: boolean | undefined,
): Promise<FolderListing | undefined> {
  if (isFolder) return initialListing ?? (await listFolderVideos(input));
  if (sortExplicit) console.log("▸ --sort is ignored — <input> is a file, not a folder of clips");
  return undefined;
}

async function prepareWorkdirAndSource(args: {
  opts: ProduceOptions;
  tools: MediaTools;
  input: string;
  isFolder: boolean;
  initialListing: FolderListing | undefined;
  landscape: boolean;
  output: { width: number; height: number };
  phases: PhaseTimer;
}) {
  const { opts, tools, isFolder, initialListing, landscape, output, phases } = args;
  let { input } = args;
  const sort = opts.sort ?? "name";
  const folderListing = await prepareFolderListing(
    input,
    isFolder,
    initialListing,
    opts.sortExplicit,
  );
  const hash = await computeInputHash(input, folderListing, sort);
  const explicitWork = opts.workdir !== undefined ? expandHome(opts.workdir) : undefined;
  const work = deriveWorkdir(input, hash, explicitWork, landscape, opts.aspect);
  await mkdir(work, { recursive: true });
  console.log(`▸ workdir ${work}`);
  const replayWarning = replayWorkdirWarning(process.env.CLIPYK_REPLAY_WORKDIR, work);
  if (replayWarning !== null) console.log(replayWarning);
  let folderClipDurations: number[] | null = null;
  if (folderListing) {
    logStrandedFolderOverrides(work, input, hash);
    const concat = await maybeConcatFolderInput({
      tools,
      input,
      folderListing,
      work,
      sort,
      output,
      phases,
    });
    input = concat.path;
    folderClipDurations = concat.clipDurations;
  }
  return { input, hash, work, folderClipDurations };
}

function resolveEffectiveClipTarget(
  clip: number | undefined,
  duration: number,
): number | undefined {
  if (clip === undefined || duration > clip * (1 + CLIP_SNAP_TOLERANCE)) return clip;
  console.log(
    `▸ source is ${duration.toFixed(1)}s — already within the ` +
      `${clip}s clip target (+${(CLIP_SNAP_TOLERANCE * 100).toFixed(0)}% tolerance); producing the whole take`,
  );
  return undefined;
}

export async function runIngestStage(inputArg: string, opts: ProduceOptions) {
  const phases = new PhaseTimer();
  const cfg = loadConfig();
  const baseCwd = process.env.INIT_CWD ?? process.cwd();
  const originalInput = isAbsolute(inputArg) ? inputArg : resolve(baseCwd, expandHome(inputArg));
  if (!existsSync(originalInput)) throw new Error(`input not found: ${originalInput}`);
  const isFolder = statSync(originalInput).isDirectory();

  validateClipFlags(opts);
  const redactEnabled = opts.redact === true;
  const redactStyle: RedactionStyle =
    opts.redactStyle !== undefined ? RedactionStyleSchema.parse(opts.redactStyle) : "blur";
  const compiledRedactPatterns = (opts.redactPattern ?? []).map((pt) => compileRedactPattern(pt));
  const outPath = resolveValidatedOutPath(opts, originalInput, isFolder, baseCwd);

  await preflight(
    cfg.ffmpegPath,
    "Run `clipyk setup`, install ffmpeg yourself (brew/apt/winget), or set CLIPYK_FFMPEG.",
  );
  await preflight(
    cfg.ffprobePath,
    "Run `clipyk setup`, install ffmpeg (provides ffprobe), or set CLIPYK_FFPROBE.",
  );
  const tools: MediaTools = { ffmpegPath: cfg.ffmpegPath, ffprobePath: cfg.ffprobePath };

  const {
    frame,
    landscape,
    resolution,
    output,
    folderListing: initialListing,
  } = await resolveFrameAndOutput(opts, cfg, tools, originalInput, isFolder);
  const { dictionary, llmEffort, configBaseTheme } = resolveRunConfig(opts, cfg);
  const { input, hash, work, folderClipDurations } = await prepareWorkdirAndSource({
    opts,
    tools,
    input: originalInput,
    isFolder,
    initialListing,
    landscape,
    output,
    phases,
  });

  const sourceProbe = await probe(tools, input);
  console.log(
    `▸ source ${sourceProbe.width}x${sourceProbe.height} @ ${sourceProbe.fps.toFixed(2)}fps · ${sourceProbe.duration.toFixed(2)}s`,
  );
  if (!sourceProbe.hasAudio) throw new Error("source has no audio stream — nothing to cut by");

  const clipTargetSec = resolveEffectiveClipTarget(opts.clip, sourceProbe.duration);
  const media = await extractAndDetectMedia(tools, input, work, sourceProbe);
  return {
    phases,
    cfg,
    originalInput,
    input,
    isFolder,
    redactEnabled,
    redactStyle,
    compiledRedactPatterns,
    outPath,
    tools,
    frame,
    landscape,
    resolution,
    output,
    dictionary,
    llmEffort,
    configBaseTheme,
    hash,
    work,
    folderClipDurations,
    sourceProbe,
    clipTargetSec,
    ...media,
  };
}
