import { readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { buildScaledGrayVf, extractGrayFrame } from "./gray-frame";

/**
 * Burned-in text detection (FINDINGS §26, rebuilt for §32).
 *
 * clipyk assumes raw footage. Fed a finished reel it has no idea anything is
 * already on screen, so it crops through the source's own title and then says
 * much the same thing in different words directly beneath — two competing
 * titles, one of them clipped.
 *
 * The product rule is asymmetric, and deliberately so:
 *   - CAPTIONS ALWAYS GO IN. They are the accessibility layer, so they move
 *     rather than disappear.
 *   - clipyk's own graphics must not overlap existing elements at all. If no
 *     free region can hold a scene, that scene is skipped.
 *
 * The first version reported zero regions on the exact footage it was built
 * for. Measuring a reproduction of that clip showed why, and neither cause was
 * the discriminator everyone suspected:
 *
 *   1. A burned-in title is TRANSIENT — it ran 6s of a 12s clip. The detector
 *      demanded a band be busy in half of ALL sampled frames, so a title that
 *      occupies a third of the runtime was voted out by the frames it was
 *      never in. Regions are now time-scoped, which is both the fix and the
 *      more honest model: a title only conflicts with scenes that share its
 *      window.
 *   2. The edge threshold sat INSIDE the background noise. Measured on the
 *      reproduction: the title band scores 0.345 while every other band scores
 *      0.021-0.069. The old 0.055 cut through that noise band, which is what
 *      made the golden fixture false-positive — and then the bimodality gate
 *      added to suppress it was blamed for suppressing real text too.
 *
 * Three signals now have to agree, each rejecting a different impostor:
 * density (is anything drawn), bimodality (glyphs sit at the luminance
 * extremes; scenery spreads across the midtones), and stroke structure (text
 * is many SHORT runs per row; colour bars are a handful of very wide ones).
 * Per-band scores are written to the cache so thresholds stay settable from
 * measurements rather than guesses.
 */

/** Occupancy rect in frame fractions, scoped to when it is on screen. */
export interface TextRegion {
  x: number;
  y: number;
  w: number;
  h: number;
  /** SOURCE time this region is visible. */
  startSec: number;
  endSec: number;
  /** Share of the samples inside its own window that saw it. */
  confidence: number;
}

export interface BandScore {
  edge: number;
  bimodal: number;
  stroke: number;
}

export interface SourceTextScan {
  regions: TextRegion[];
  framesSampled: number;
  /** True when the user asserted the source is edited, skipping detection. */
  assumed: boolean;
  /** Per-sample, per-band measurements — kept so thresholds stay evidence-based. */
  debug?: Array<{ timeSec: number; bands: BandScore[] }>;
}

/**
 * Analysis width. The HEIGHT is whatever the source's aspect gives, rather
 * than a fixed 9:16 — all three signals below are geometric, and squeezing a
 * 16:9 frame into a portrait box turns every glyph stroke into a sliver and
 * every horizontal run into a short one. That is the shape of text, so a
 * stretched landscape source would score as text everywhere.
 */
const DET_W = 240;
/** Rows of the analysis grid — bands are the unit, since text runs across. */
export const BANDS = 24;
/** Luminance step that counts as a glyph edge. */
const EDGE_THRESHOLD = 42;

/**
 * Thresholds, set from measurements on a reproduction of the §32 clip
 * (white-on-black title over a colour-bar background):
 *
 *   band            edge    bimodal  stroke
 *   title           0.345   0.76     high
 *   colour bars     0.042   0.33     low   (few, very wide runs)
 *   checkerboard    0.069   0.30     high  (dense, but low contrast)
 *
 * Each threshold sits in the gap, not at the edge of the noise.
 */
const BAND_EDGE_RATIO = 0.12;
const BAND_BIMODALITY = 0.5;
const BAND_STROKE = 0.25;

/** A row needs at least this many transitions to look like a line of glyphs. */
const MIN_ROW_TRANSITIONS = 6;
/** …and its runs must be short relative to the frame: glyphs, not bars. */
const MAX_STROKE_FRACTION = 1 / 12;

/**
 * Three scores per band.
 *
 * - `edge`: share of pixels sitting on a horizontal luminance step.
 * - `bimodal`: share of pixels at the luminance extremes.
 * - `stroke`: share of ROWS whose transitions are many and closely spaced.
 *
 * The third is what separates text from a colour-bar test pattern, which is
 * every bit as bimodal as white-on-black type but is a handful of enormous
 * runs rather than dozens of narrow ones.
 */
function scanRow(pixels: Uint8Array, w: number, y: number, maxRun: number) {
  let edges = 0;
  let extreme = 0;
  let transitions = 0;
  let lastTransition = 0;
  let shortRuns = 0;
  for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    const v = pixels[i]!;
    if (v <= 48 || v >= 207) extreme++;
    if (Math.abs(pixels[i + 1]! - pixels[i - 1]!) < EDGE_THRESHOLD) continue;
    edges++;
    if (x - lastTransition <= 1) continue;
    transitions++;
    if (x - lastTransition <= maxRun) shortRuns++;
    lastTransition = x;
  }
  const isStrokeRow = transitions >= MIN_ROW_TRANSITIONS && shortRuns >= transitions * 0.6;
  return { edges, extreme, count: Math.max(0, w - 2), isStrokeRow };
}

function scoreSingleBand(
  pixels: Uint8Array,
  w: number,
  y0: number,
  y1: number,
  maxRun: number,
): BandScore {
  let edges = 0;
  let extreme = 0;
  let count = 0;
  let strokeRows = 0;
  const rows = Math.max(0, y1 - y0);
  for (let y = y0; y < y1; y++) {
    const r = scanRow(pixels, w, y, maxRun);
    edges += r.edges;
    extreme += r.extreme;
    count += r.count;
    if (r.isStrokeRow) strokeRows++;
  }
  return {
    edge: count > 0 ? edges / count : 0,
    bimodal: count > 0 ? extreme / count : 0,
    stroke: rows > 0 ? strokeRows / rows : 0,
  };
}

export function bandScores(pixels: Uint8Array, w: number, h: number): BandScore[] {
  const bandHeight = Math.max(1, Math.floor(h / BANDS));
  const maxRun = w * MAX_STROKE_FRACTION;
  const out: BandScore[] = [];
  for (let b = 0; b < BANDS; b++) {
    const y0 = b * bandHeight;
    out.push(scoreSingleBand(pixels, w, y0, Math.min(h, y0 + bandHeight), maxRun));
  }
  return out;
}

/** Does this band look like burned-in text? All three signals must agree. */
export function bandIsText(s: BandScore): boolean {
  return s.edge >= BAND_EDGE_RATIO && s.bimodal >= BAND_BIMODALITY && s.stroke >= BAND_STROKE;
}

/**
 * Turn per-sample band occupancy into time-scoped regions.
 *
 * Consecutive busy samples in a band become one region spanning their window;
 * vertically adjacent bands sharing a window merge into a block. No global
 * persistence vote — a title that runs a third of the clip is still a title,
 * it just conflicts with a third of the scenes.
 */
function collectBandRuns(
  samples: Array<{ timeSec: number; busy: boolean[] }>,
  band: number,
  halfStepSec: number,
): TextRegion[] {
  const runs: TextRegion[] = [];
  let runStart: number | null = null;
  let seen = 0;
  const flush = (endIdx: number) => {
    if (runStart === null) return;
    runs.push({
      x: 0,
      y: band / BANDS,
      w: 1,
      h: 1 / BANDS,
      startSec: Math.max(0, samples[runStart]!.timeSec - halfStepSec),
      endSec: samples[endIdx]!.timeSec + halfStepSec,
      confidence: seen / (endIdx - runStart + 1),
    });
    runStart = null;
    seen = 0;
  };
  for (let i = 0; i < samples.length; i++) {
    if (samples[i]!.busy[band]) {
      if (runStart === null) runStart = i;
      seen++;
    } else {
      flush(i - 1);
    }
  }
  flush(samples.length - 1);
  return runs;
}

function canMergeRegions(prev: TextRegion | undefined, next: TextRegion): prev is TextRegion {
  if (!prev) return false;
  const adjacent = Math.abs(prev.y + prev.h - next.y) < 1e-9;
  const overlaps = next.startSec < prev.endSec && prev.startSec < next.endSec;
  return adjacent && overlaps;
}

export function regionsFromSamples(
  samples: Array<{ timeSec: number; busy: boolean[] }>,
  halfStepSec: number,
): TextRegion[] {
  const perBand: TextRegion[] = [];
  for (let b = 0; b < BANDS; b++) perBand.push(...collectBandRuns(samples, b, halfStepSec));

  perBand.sort((a, b) => a.y - b.y || a.startSec - b.startSec);
  const merged: TextRegion[] = [];
  for (const r of perBand) {
    const prev = merged[merged.length - 1];
    if (canMergeRegions(prev, r)) {
      prev.h += r.h;
      prev.startSec = Math.min(prev.startSec, r.startSec);
      prev.endSec = Math.max(prev.endSec, r.endSec);
      prev.confidence = Math.min(prev.confidence, r.confidence);
    } else {
      merged.push({ ...r });
    }
  }

  const pad = 1 / BANDS;
  for (const r of merged) {
    const top = Math.max(0, r.y - pad);
    r.h = Math.min(1, r.y + r.h + pad) - top;
    r.y = top;
  }
  return merged;
}

/**
 * Bands a conservative run assumes are occupied when detection is skipped
 * (`--source-is-edited`). Burned-in titles sit in the upper third and burned-in
 * captions in the lower-middle — the two places an editor puts them, and the
 * two places clipyk most wants to draw. Assumed regions span the whole clip,
 * because without detection there is no way to know when they are up.
 */
export const ASSUMED_EDITED_REGIONS: TextRegion[] = [
  { x: 0, y: 0.12, w: 1, h: 0.2, startSec: 0, endSec: Number.POSITIVE_INFINITY, confidence: 1 },
  { x: 0, y: 0.66, w: 1, h: 0.12, startSec: 0, endSec: Number.POSITIVE_INFINITY, confidence: 1 },
];

export interface ScanSourceTextOptions {
  samples?: number;
  cacheDir?: string;
  /** Skip detection and assume the conservative regions above. */
  assumeEdited?: boolean;
  /**
   * ffmpeg filter trimming the source to its content rect (PLAN Task 7).
   * Letterbox bars are hard black edges — exactly what the density signal
   * fires on — and regions must be fractions of the frame that RENDERS, which
   * is the cropped one.
   */
  cropVf?: string;
  /** Extra cache key for when the scanned file is the normalized bake. */
  cacheTag?: string;
}

/** Cache format version — bump to invalidate stale scans after a rebuild. */
const SCAN_VERSION = 3;

/**
 * Sample the take and report where — and WHEN — it already has text burned in.
 * Cached in the workdir beside `face.json`: like the face box, this is a
 * property of the source, not of a render.
 */
function sourceTextCacheKey(cropVf?: string, cacheTag?: string): string {
  return `${cropVf ?? ""}\0${cacheTag ?? ""}`;
}

async function readCachedSourceText(
  cachePath: string | null,
  opts: ScanSourceTextOptions,
): Promise<SourceTextScan | null> {
  if (!cachePath || !existsSync(cachePath)) return null;
  const cached = JSON.parse(await readFile(cachePath, "utf8")) as SourceTextScan & {
    version?: number;
    cropVf?: string;
    cacheTag?: string;
  };
  const sameKey =
    sourceTextCacheKey(cached.cropVf, cached.cacheTag) ===
    sourceTextCacheKey(opts.cropVf, opts.cacheTag);
  return cached.version === SCAN_VERSION && sameKey ? cached : null;
}

export async function scanSourceText(
  tools: { ffmpegPath: string },
  videoPath: string,
  durationSec: number,
  opts: ScanSourceTextOptions = {},
): Promise<SourceTextScan> {
  if (opts.assumeEdited) {
    return { regions: ASSUMED_EDITED_REGIONS, framesSampled: 0, assumed: true };
  }
  const cachePath = opts.cacheDir ? join(opts.cacheDir, "source-text.json") : null;
  const cached = await readCachedSourceText(cachePath, opts);
  if (cached) return cached;

  const samples = opts.samples ?? Math.min(40, Math.max(12, Math.round(durationSec / 1.5)));
  const step = durationSec / samples;
  const vf = buildScaledGrayVf(DET_W, opts.cropVf);
  const collected: Array<{ timeSec: number; busy: boolean[] }> = [];
  const debug: NonNullable<SourceTextScan["debug"]> = [];

  for (let i = 0; i < samples; i++) {
    const t = step * (i + 0.5);
    const framePath = join(opts.cacheDir ?? ".", `text-frame-${i}.gray`);
    const pixels = await extractGrayFrame({
      ffmpegPath: tools.ffmpegPath,
      videoPath,
      timeSec: t,
      vf,
      framePath,
    });
    const detH = Math.floor(pixels.length / DET_W);
    if (detH < BANDS) continue;
    const scores = bandScores(pixels, DET_W, detH);
    collected.push({ timeSec: t, busy: scores.map(bandIsText) });
    debug.push({ timeSec: t, bands: scores });
  }

  const scan: SourceTextScan = {
    regions: regionsFromSamples(collected, step / 2),
    framesSampled: collected.length,
    assumed: false,
    debug,
  };
  if (cachePath) {
    await writeFile(
      cachePath,
      JSON.stringify(
        {
          version: SCAN_VERSION,
          cropVf: opts.cropVf ?? "",
          cacheTag: opts.cacheTag ?? "",
          ...scan,
        },
        null,
        2,
      ),
    );
  }
  return scan;
}
