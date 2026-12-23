import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { z } from "zod/v4";
import {
  COVER_PROVENANCE_BASENAME,
  ThemeSchema,
  createFaceDetector,
  defaultTheme,
  loadConfig,
  measureCoverFrame,
  pickCoverFrame,
  probe,
  readCoverProvenance,
  run,
  writeCoverProvenance,
  type CoverFace,
  type CoverProvenance,
  type CoverStyleId,
  type Theme,
} from "@clipyk/core";
import type { CoverCompProps } from "@clipyk/renderer";
import { ensureParentDir } from "./paths";
import {
  COVER_FRAME_BASENAME,
  CoverAtSecondsSchema,
  CoverFromSchema,
  RecordedCommandSchema,
  buildCoverRender,
  coverBannerText,
  coverDestination,
  coverExportNote,
  coverFrameSource,
  coverTextHold,
  parseCoverFlags,
  provenanceVideoPath,
  readRecordedCommand,
  recordedArtifactPath,
  recordedOutPath,
  resolveCoverText,
  type CoverFrameSource,
  type CoverFrom,
  type RecordedCommand,
} from "./cover-plan";

export {
  COVER_FRAME_BASENAME,
  CoverAtSecondsSchema,
  CoverFromSchema,
  RecordedCommandSchema,
  buildCoverRender,
  coverBannerText,
  coverTextHold,
  parseCoverFlags,
  provenanceVideoPath,
  readRecordedCommand,
  recordedArtifactPath,
  recordedOutPath,
  type CoverFrom,
  type RecordedCommand,
};

/** Shared pico-face adapter returning cover-geometry fractions (used by cover & produce). */
export async function createCoverFaceDetector(): Promise<
  (
    pixels: Uint8Array,
    w: number,
    h: number,
  ) => { centerXFrac: number; centerYFrac: number; sizeFrac: number } | null
> {
  const detector = await createFaceDetector();
  return (pixels, w, h) => {
    const d = detector(pixels, w, h);
    return d ? { centerXFrac: d[1] / w, centerYFrac: d[0] / h, sizeFrac: d[2] / h } : null;
  };
}

const CoverRenderPropsSchema = z.object({
  theme: ThemeSchema.optional(),
  settings: z.object({ width: z.number(), height: z.number() }).optional(),
  /** The take's whole-frame subject, for a re-pick's scoring — "screen"
   * zeroes the face weight (scoreCandidate's 2026-08-16 incident). */
  // `.nullable()`, not just `.optional()` (§154): produce writes `face: null`
  // when the detector found nobody, and null is a MEASUREMENT — core's own
  // schema says so ("null = no face found"). `.optional()` accepts a missing
  // key and rejects an explicit null, so every screen recording and
  // slides-with-voiceover project could not regenerate its cover at all.
  // Downstream reads `renderProps.face?.subject`, which is already null-safe.
  face: z
    .object({ subject: z.enum(["face", "screen"]).optional() })
    .nullable()
    .optional(),
});

export interface CoverRegenerateOptions {
  /** An explicit headline. `coverHeadline` still applies. */
  text?: string;
  /** Extract a fresh still at this timestamp instead of reusing the current
   * one. Omitted is the cheap path: no ffmpeg runs at all. */
  atSec?: number;
  /** Which video `atSec` reads. Default "final" — what a scrubber over the
   * finished video gives you, burned-in captions and all. */
  from?: CoverFrom;
  /** A ONE-OFF destination as the USER typed it — `coverDestination` applies
   * the tilde expansion and the cwd anchor, and deliberately does not let it
   * change where this project's cover lives. */
  outPath?: string;
  style?: CoverStyleId;
}

/** What a measured still came back with — the grabber's half of a pick. */
export interface CoverFrameMeasurement {
  sharpness: number;
  hasFace: boolean;
  face?: CoverFace;
}

/**
 * The I/O seams. `renderCover` is required by the editor's test suite (it
 * must never boot Remotion), and the frame seams are what let the fast path
 * PROVE it shells out to nothing — the `generateThumbnail` seam's pattern.
 */
export interface CoverSeams {
  renderCover?: (
    props: CoverCompProps,
    opts: { publicDir: string; outPath: string; browserExecutable?: string },
  ) => Promise<void>;
  /** Extract the still at `timeSec` into `framePath` and measure its face in
   * the COVER's own geometry. */
  grabFrame?: (req: {
    videoPath: string;
    timeSec: number;
    cropVf?: string;
    framePath: string;
    frame: { width: number; height: number };
  }) => Promise<CoverFrameMeasurement>;
  /** Choose a timestamp when there is no provenance to reuse and no `--at`. */
  pickFrame?: (req: {
    videoPath: string;
    cropVf?: string;
    subject?: "face" | "screen";
    /** Where the sampler's scratch frames go — the WORKDIR, never the
     * video's own folder: `--from final` reads the user's output directory,
     * and littering it with `cover-frame-*.gray` is not this command's right. */
    cacheDir: string;
  }) => Promise<{ timeSec: number } | null>;
  ffmpegPath?: string;
  ffprobePath?: string;
  browserExecutable?: string;
  log?: (line: string) => void;
}

/**
 * Regenerate a workdir's cover: seconds, and no video re-encode.
 *
 * THE call site for both `clipyk cover` and the editor's regenerate
 * endpoint. A second spelling of this would drift — a cover rebuilt with a
 * different frame, a dropped face or the wrong theme is not the same image,
 * and nothing on disk would say so.
 *
 * Returns the provenance it wrote, so the caller can report exactly what
 * shipped rather than re-reading the file it just wrote.
 */
async function loadCoverContext(work: string) {
  const propsRaw: unknown = JSON.parse(await readFile(join(work, "render-props.json"), "utf8"));
  const parsedProps = CoverRenderPropsSchema.safeParse(propsRaw);
  if (!parsedProps.success) {
    throw new Error(`render-props.json in ${work} is not valid: ${parsedProps.error.message}`);
  }
  const [provenance, cmd] = await Promise.all([
    readCoverProvenance(work),
    readRecordedCommand(work),
  ]);
  const recordedOut = cmd === null ? null : recordedOutPath(cmd);
  return { renderProps: parsedProps.data, provenance, recordedOut };
}

function reuseExistingCoverFrame(
  work: string,
  provenance: CoverProvenance,
  log: (line: string) => void,
): CoverProvenance["frame"] {
  const still = join(work, provenance.frame.fileName);
  if (!existsSync(still)) {
    throw new Error(
      `${provenance.frame.fileName} is gone from ${work}, so there is no still to re-use.\n` +
        `  Pass --at <seconds> to extract a fresh frame.`,
    );
  }
  log(
    `▸ reusing ${provenance.frame.fileName} from ${provenance.frame.timeSec.toFixed(1)}s ` +
      `(${provenance.frame.source}) — no frame extraction`,
  );
  return provenance.frame;
}

async function resolveCoverTimeSec(args: {
  work: string;
  atSec: number | undefined;
  source: CoverFrameSource;
  subject: "face" | "screen" | undefined;
  seams: CoverSeams;
  cfg: () => ReturnType<typeof loadConfig>;
  log: (line: string) => void;
}): Promise<number> {
  if (args.atSec !== undefined) return args.atSec;
  args.log(
    `▸ no ${COVER_PROVENANCE_BASENAME} in ${args.work} — re-picking a frame from ` +
      `${basename(args.source.path)} (it may not be the one the current cover uses)`,
  );
  const picked = await (args.seams.pickFrame ?? livePickFrame(args.seams, args.cfg))({
    videoPath: args.source.path,
    cropVf: args.source.cropVf,
    subject: args.subject,
    cacheDir: args.work,
  });
  if (picked === null) throw new Error(`no usable cover frame found in ${args.source.path}`);
  return picked.timeSec;
}

async function extractFreshCoverFrame(args: {
  work: string;
  from: CoverFrom;
  atSec: number | undefined;
  recordedOut: string | null;
  provenance: CoverProvenance | null;
  subject: "face" | "screen" | undefined;
  frame: { width: number; height: number };
  seams: CoverSeams;
  cfg: () => ReturnType<typeof loadConfig>;
  log: (line: string) => void;
}): Promise<CoverProvenance["frame"]> {
  const source = coverFrameSource({
    from: args.from,
    workdir: args.work,
    recordedOut: args.recordedOut,
    provenance: args.provenance,
    exists: existsSync,
  });
  const timeSec = await resolveCoverTimeSec({
    work: args.work,
    atSec: args.atSec,
    source,
    subject: args.subject,
    seams: args.seams,
    cfg: args.cfg,
    log: args.log,
  });
  const measured = await (args.seams.grabFrame ?? liveGrabFrame(args.seams, args.cfg))({
    videoPath: source.path,
    timeSec,
    cropVf: source.cropVf,
    framePath: join(args.work, COVER_FRAME_BASENAME),
    frame: args.frame,
  });
  args.log(
    `▸ cover frame from ${timeSec.toFixed(1)}s of the ${args.from} video ` +
      `(${measured.hasFace ? "face" : "no face"}, sharpness ${measured.sharpness.toFixed(0)})`,
  );
  return {
    source: args.from,
    timeSec,
    face: measured.face ?? null,
    hasFace: measured.hasFace,
    sharpness: measured.sharpness,
    fileName: COVER_FRAME_BASENAME,
    sourceVideo: args.provenance?.frame.sourceVideo ?? null,
    cropVf: args.provenance?.frame.cropVf ?? null,
  };
}

function resolveCoverBrowser(
  seams: CoverSeams,
  cfg: () => ReturnType<typeof loadConfig>,
): string | undefined {
  if (seams.browserExecutable !== undefined) return seams.browserExecutable;
  return seams.renderCover === undefined ? cfg().browserExecutable : undefined;
}

function resolveCoverRenderer(seams: CoverSeams): NonNullable<CoverSeams["renderCover"]> {
  if (seams.renderCover) return seams.renderCover;
  return async (props, o) => {
    const { renderCover } = await import("@clipyk/renderer");
    await renderCover(props, o);
  };
}

function resolveCoverStyleChoice(
  requested: CoverStyleId | undefined,
  persisted: CoverStyleId | undefined,
): CoverStyleId {
  return requested ?? persisted ?? "banner";
}

export async function regenerateCover(
  workdir: string,
  opts: CoverRegenerateOptions = {},
  seams: CoverSeams = {},
): Promise<CoverProvenance> {
  const work = resolve(workdir);
  const log = seams.log ?? ((line: string) => console.log(line));
  let cachedCfg: ReturnType<typeof loadConfig> | null = null;
  const cfg = (): ReturnType<typeof loadConfig> => (cachedCfg ??= loadConfig());

  const { renderProps, provenance, recordedOut } = await loadCoverContext(work);
  const chosenText = resolveCoverText({ typed: opts.text, persisted: provenance });
  for (const note of chosenText.notes) log(note);

  const theme: Theme = renderProps.theme ?? defaultTheme;
  const frame = renderProps.settings ?? provenance?.size ?? { width: 1080, height: 1920 };
  const style = resolveCoverStyleChoice(opts.style, provenance?.style);
  const from = opts.from ?? "final";
  const dest = coverDestination({
    flag: opts.outPath,
    provenanceOut: provenance?.out,
    recordedOut,
  });
  ensureParentDir(dest.render);

  const frameRecord =
    opts.atSec === undefined && provenance !== null
      ? reuseExistingCoverFrame(work, provenance, log)
      : await extractFreshCoverFrame({
          work,
          from,
          atSec: opts.atSec,
          recordedOut,
          provenance,
          subject: renderProps.face?.subject,
          frame,
          seams,
          cfg,
          log,
        });

  const plan = buildCoverRender({
    frameFileName: frameRecord.fileName,
    text: chosenText.text,
    theme,
    face: frameRecord.face ?? undefined,
    frame,
    publicDir: work,
    outPath: dest.render,
    browserExecutable: resolveCoverBrowser(seams, cfg),
    style,
  });
  await resolveCoverRenderer(seams)(plan.props, plan.opts);

  const written: CoverProvenance = {
    version: 1,
    text: chosenText.text,
    textSource: chosenText.textSource,
    frame: frameRecord,
    size: frame,
    style,
    out: dest.canonical,
  };
  await writeCoverProvenance(work, written);
  log(`✓ cover → ${dest.render}`);
  const exportNote = coverExportNote(dest);
  if (exportNote !== null) log(exportNote);
  return written;
}

async function extractCoverStill(
  ffmpegPath: string,
  req: Parameters<NonNullable<CoverSeams["grabFrame"]>>[0],
): Promise<void> {
  const scale =
    `scale=${req.frame.width}:${req.frame.height}:force_original_aspect_ratio=increase,` +
    `crop=${req.frame.width}:${req.frame.height}`;
  await run(ffmpegPath, [
    "-v",
    "error",
    "-ss",
    req.timeSec.toFixed(3),
    "-i",
    req.videoPath,
    "-frames:v",
    "1",
    "-vf",
    `${req.cropVf ? `${req.cropVf},` : ""}${scale}`,
    "-y",
    req.framePath,
  ]);
  if (!existsSync(req.framePath)) {
    throw new Error(
      `no frame at ${req.timeSec.toFixed(1)}s of ${req.videoPath} — is the timestamp past the end?`,
    );
  }
}

function liveGrabFrame(
  seams: CoverSeams,
  cfg: () => ReturnType<typeof loadConfig>,
): NonNullable<CoverSeams["grabFrame"]> {
  return async (req) => {
    const ffmpegPath = seams.ffmpegPath ?? cfg().ffmpegPath;
    await extractCoverStill(ffmpegPath, req);
    const detectFace = await createCoverFaceDetector();
    const measured = await measureCoverFrame({ ffmpegPath }, req.videoPath, req.timeSec, {
      cacheDir: dirname(req.framePath),
      cropVf: req.cropVf,
      frameName: "cover-frame-at.gray",
      detectFace,
    });
    return {
      sharpness: measured?.sharpness ?? 0,
      hasFace: measured?.hasFace ?? false,
      face: measured?.face,
    };
  };
}

function livePickFrame(
  seams: CoverSeams,
  cfg: () => ReturnType<typeof loadConfig>,
): NonNullable<CoverSeams["pickFrame"]> {
  return async (req) => {
    const tools = {
      ffmpegPath: seams.ffmpegPath ?? cfg().ffmpegPath,
      ffprobePath: seams.ffprobePath ?? cfg().ffprobePath,
    };
    const [{ duration }, detectFace] = await Promise.all([
      probe(tools, req.videoPath),
      createCoverFaceDetector(),
    ]);
    const picked = await pickCoverFrame(tools, req.videoPath, duration, {
      cacheDir: req.cacheDir,
      cropVf: req.cropVf,
      subject: req.subject,
      detectFace,
    });
    return picked === null ? null : { timeSec: picked.timeSec };
  };
}
