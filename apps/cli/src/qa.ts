import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { renderBeforeAfterComparisonPng } from "./qa-compare";
import { applyQaAutoPatches } from "./qa-patch";
import {
  buildAnnotatedContactSheet,
  writeQaDashboardHtml,
  type AnnotatedTileStamp,
} from "./qa-visualize";
import { auditElementWcagContrast } from "./qa-wcag";
import { loadAuditCues, runScreenAuditCommand } from "./screen-audit";

export type QaSeverity = "info" | "warning" | "error";

export interface QaFinding {
  pillar:
    | "luminance"
    | "borders"
    | "temporal"
    | "audio"
    | "captions"
    | "screen"
    | "scenes"
    | "contrast";
  severity: QaSeverity;
  code: string;
  message: string;
  atSec?: number;
}

export interface FrameStats {
  meanLuma: number;
  blackCrushPct: number;
  highlightClipPct: number;
  isBlank: boolean;
  leftEdgeDarkFlat: boolean;
  rightEdgeDarkFlat: boolean;
}

export interface AudioAuditResult {
  integratedLufs: number | null;
  truePeakDbtp: number | null;
  hasAudio: boolean;
}

export interface QaReport {
  videoPath: string;
  durationSec: number;
  score: number;
  grade: "A" | "B" | "C" | "D" | "F";
  findings: QaFinding[];
  audio: AudioAuditResult;
  sceneCount: number;
  screenCueCount: number;
  lumaWaveform: number[];
  contactSheetPath?: string;
  dashboardPath?: string;
  comparePath?: string;
}

export interface CaptionWordLike {
  text?: string;
  start?: number;
  emphasisScale?: number;
}

export interface CaptionLineLike {
  start?: number;
  words?: CaptionWordLike[];
}

export interface RenderPropsLike {
  outputDurationSec?: number;
  sourceFit?: "cover" | "contain";
  sourceSize?: { width?: number; height?: number } | null;
  width?: number;
  height?: number;
  captionLines?: CaptionLineLike[];
  sceneCues?: Array<{ id?: string; layout?: string; startSec?: number; endSec?: number }>;
  screenFocus?: unknown[];
}

const SAMPLE_W = 96;
const SAMPLE_H = 160;
const EDGE_COLS = 4;

function pixelLuma(r: number, g: number, b: number): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function isEdgeDarkFlat(rgb: Uint8Array, width: number, height: number, xStart: number): boolean {
  let sum = 0;
  let sumSq = 0;
  let count = 0;
  for (let y = 0; y < height; y++) {
    for (let dx = 0; dx < EDGE_COLS; dx++) {
      const idx = (y * width + (xStart + dx)) * 3;
      const yVal = pixelLuma(rgb[idx] ?? 0, rgb[idx + 1] ?? 0, rgb[idx + 2] ?? 0);
      sum += yVal;
      sumSq += yVal * yVal;
      count++;
    }
  }
  if (count === 0) return false;
  const mean = sum / count;
  const variance = Math.max(0, sumSq / count - mean * mean);
  return mean <= 20 && Math.sqrt(variance) <= 3.5;
}

export function analyzeRgbFrameStats(rgb: Uint8Array, width: number, height: number): FrameStats {
  const pixels = width * height;
  if (pixels <= 0 || rgb.length < pixels * 3) {
    return {
      meanLuma: 0,
      blackCrushPct: 100,
      highlightClipPct: 0,
      isBlank: true,
      leftEdgeDarkFlat: false,
      rightEdgeDarkFlat: false,
    };
  }
  let sum = 0;
  let black = 0;
  let bright = 0;
  for (let i = 0; i < pixels; i++) {
    const idx = i * 3;
    const l = pixelLuma(rgb[idx]!, rgb[idx + 1]!, rgb[idx + 2]!);
    sum += l;
    if (l <= 8) black++;
    if (l >= 248) bright++;
  }
  const meanLuma = sum / pixels;
  const rightStart = Math.max(0, width - EDGE_COLS);
  return {
    meanLuma: Number(meanLuma.toFixed(2)),
    blackCrushPct: Number(((black / pixels) * 100).toFixed(2)),
    highlightClipPct: Number(((bright / pixels) * 100).toFixed(2)),
    isBlank: meanLuma < 4,
    leftEdgeDarkFlat: isEdgeDarkFlat(rgb, width, height, 0),
    rightEdgeDarkFlat: isEdgeDarkFlat(rgb, width, height, rightStart),
  };
}

export function parseEbur128Summary(stderr: string): {
  integratedLufs: number | null;
  truePeakDbtp: number | null;
} {
  const lufsMatches = [...stderr.matchAll(/\bI:\s*(-?\d+(?:\.\d+)?)\s*LUFS\b/g)];
  const peakMatches = [...stderr.matchAll(/\bPeak:\s*(-?\d+(?:\.\d+)?)\s*dBFS\b/g)];
  const lastLufs = lufsMatches.at(-1)?.[1];
  const lastPeak = peakMatches.at(-1)?.[1];
  return {
    integratedLufs: lastLufs !== undefined ? Number(lastLufs) : null,
    truePeakDbtp: lastPeak !== undefined ? Number(lastPeak) : null,
  };
}

function normalizeToken(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9\u0600-\u06ff]+/g, "");
}

function isUnsafeMultiWord(scale: number, text: string): boolean {
  return scale > 1.05 && text.includes(" ");
}

function checkCaptionWord(
  w: CaptionWordLike,
  lineStart: number | undefined,
  prev: string,
  findings: QaFinding[],
): string {
  const raw = (w.text ?? "").trim();
  if (!raw) return prev;
  const atSec = w.start ?? lineStart;
  if (isUnsafeMultiWord(w.emphasisScale ?? 1, raw)) {
    findings.push({
      pillar: "captions",
      severity: "warning",
      code: "multi-word-emphasis",
      message: `Multi-word emphasis token "${raw}" may wrap and offset its pill`,
      atSec,
    });
  }
  const norm = normalizeToken(raw);
  if (norm.length >= 2 && norm === prev) {
    findings.push({
      pillar: "captions",
      severity: "info",
      code: "duplicate-word",
      message: `Repeated adjacent word "${raw}" in caption`,
      atSec,
    });
  }
  return norm;
}

function auditCaptionLine(line: CaptionLineLike, findings: QaFinding[]): void {
  let prev = "";
  for (const w of line.words ?? []) {
    prev = checkCaptionWord(w, line.start, prev, findings);
  }
}

function parseAssDefaultMargins(assContent: string): { marginL: number; marginR: number } | null {
  const line = assContent.split(/\r?\n/).find((l) => l.startsWith("Style: Default,"));
  if (!line) return null;
  const fields = line.split(",");
  const marginL = Number(fields[19]);
  const marginR = Number(fields[20]);
  if (!Number.isFinite(marginL) || !Number.isFinite(marginR)) return null;
  return { marginL, marginR };
}

export function auditCaptionsFromProps(
  props: RenderPropsLike,
  assContent: string | null,
): QaFinding[] {
  const findings: QaFinding[] = [];
  for (const line of props.captionLines ?? []) {
    auditCaptionLine(line, findings);
  }
  const src = props.sourceSize;
  const frameW = props.width ?? 1080;
  const frameH = props.height ?? 1920;
  if (
    assContent &&
    props.sourceFit === "contain" &&
    src?.width &&
    src?.height &&
    src.width / src.height < frameW / frameH - 0.01
  ) {
    const margins = parseAssDefaultMargins(assContent);
    const minMargin = Math.round(((1 - src.width / src.height / (frameW / frameH)) / 2) * frameW);
    if (margins && (margins.marginL < minMargin || margins.marginR < minMargin)) {
      findings.push({
        pillar: "captions",
        severity: "warning",
        code: "caption-margin-outside-contain",
        message: `ASS margins (${margins.marginL}/${margins.marginR}px) intrude into contain side bars (need >= ${minMargin}px)`,
      });
    }
  }
  return findings;
}

export function resolveSceneMidTimestamps(
  sceneCues: RenderPropsLike["sceneCues"],
): Array<{ id: string; sec: number }> {
  return (sceneCues ?? [])
    .filter((c) => c.layout && c.layout !== "plain")
    .map((c) => ({
      id: c.id ?? "scene",
      sec: Number((((c.startSec ?? 0) + (c.endSec ?? 0)) / 2).toFixed(2)),
    }))
    .filter((c) => Number.isFinite(c.sec) && c.sec >= 0);
}

export function computeQaScore(findings: readonly QaFinding[]): {
  score: number;
  grade: QaReport["grade"];
} {
  let score = 100;
  for (const f of findings) {
    if (f.severity === "error") score -= 15;
    else if (f.severity === "warning") score -= 6;
  }
  const clamped = Math.max(0, Math.min(100, score));
  let grade: QaReport["grade"] = "F";
  if (clamped >= 92) grade = "A";
  else if (clamped >= 80) grade = "B";
  else if (clamped >= 68) grade = "C";
  else if (clamped >= 50) grade = "D";
  return { score: clamped, grade };
}

function probeDurationSec(videoPath: string): number {
  const res = spawnSync(
    "ffprobe",
    [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "default=noprint_wrappers=1:nokey=1",
      videoPath,
    ],
    { encoding: "utf8" },
  );
  const val = Number((res.stdout ?? "").trim());
  return Number.isFinite(val) && val > 0 ? val : 0;
}

function sampleRgbFrame(videoPath: string, sec: number): Uint8Array | null {
  const res = spawnSync(
    "ffmpeg",
    [
      "-v",
      "error",
      "-ss",
      sec.toFixed(3),
      "-i",
      videoPath,
      "-frames:v",
      "1",
      "-vf",
      `scale=${SAMPLE_W}:${SAMPLE_H}`,
      "-f",
      "rawvideo",
      "-pix_fmt",
      "rgb24",
      "pipe:1",
    ],
    { maxBuffer: SAMPLE_W * SAMPLE_H * 4 },
  );
  const expected = SAMPLE_W * SAMPLE_H * 3;
  if (res.status !== 0 || !res.stdout || res.stdout.length < expected) return null;
  return new Uint8Array(res.stdout.subarray(0, expected));
}

function checkCaptionZoneContrast(rgb: Uint8Array, sec: number, findings: QaFinding[]): void {
  const results = auditElementWcagContrast(rgb, SAMPLE_W, SAMPLE_H, [
    {
      id: "caption-zone",
      fgRgb: [255, 255, 255],
      box: { x: 0.15, y: 0.65, w: 0.7, h: 0.14 },
      minRatio: 3.0,
    },
  ]);
  for (const r of results) {
    if (!r.passed) {
      findings.push({
        pillar: "contrast",
        severity: "info",
        code: "low-caption-contrast",
        message: `Bright local background behind caption zone (WCAG ${r.contrastRatio}:1 vs ${r.minRatio}:1)`,
        atSec: sec,
      });
    }
  }
}

function inspectSampledFrame(
  rgb: Uint8Array,
  sec: number,
  prevLuma: number | null,
  findings: QaFinding[],
): number {
  const stats = analyzeRgbFrameStats(rgb, SAMPLE_W, SAMPLE_H);
  if (stats.isBlank) {
    findings.push({
      pillar: "luminance",
      severity: "error",
      code: "blank-frame",
      message: `Near-black blank frame detected (mean luma ${stats.meanLuma})`,
      atSec: sec,
    });
  } else if (stats.leftEdgeDarkFlat && stats.rightEdgeDarkFlat) {
    findings.push({
      pillar: "borders",
      severity: "warning",
      code: "dark-pillarbox",
      message: "Solid dark pillarbox bars detected on left and right edges",
      atSec: sec,
    });
  }
  if (prevLuma !== null && Math.abs(stats.meanLuma - prevLuma) > 120) {
    findings.push({
      pillar: "temporal",
      severity: "info",
      code: "luma-jump",
      message: `Large luminance jump (${prevLuma.toFixed(0)} → ${stats.meanLuma.toFixed(0)}) between sampled frames`,
      atSec: sec,
    });
  }
  checkCaptionZoneContrast(rgb, sec, findings);
  return stats.meanLuma;
}

function auditVisualFrames(
  videoPath: string,
  durationSec: number,
): { findings: QaFinding[]; lumaWaveform: number[] } {
  const findings: QaFinding[] = [];
  const lumaWaveform: number[] = [];
  if (durationSec <= 0) return { findings, lumaWaveform };
  const count = Math.min(12, Math.max(3, Math.floor(durationSec / 15)));
  let prevLuma: number | null = null;
  for (let i = 0; i < count; i++) {
    const sec = Number((((i + 0.5) / count) * durationSec).toFixed(2));
    const rgb = sampleRgbFrame(videoPath, sec);
    if (!rgb) continue;
    prevLuma = inspectSampledFrame(rgb, sec, prevLuma, findings);
    lumaWaveform.push(prevLuma);
  }
  return { findings, lumaWaveform };
}

function auditAudio(videoPath: string): { result: AudioAuditResult; findings: QaFinding[] } {
  const findings: QaFinding[] = [];
  const res = spawnSync(
    "ffmpeg",
    ["-hide_banner", "-nostats", "-i", videoPath, "-af", "ebur128=peak=true", "-f", "null", "-"],
    { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 },
  );
  const stderr = res.stderr ?? "";
  const { integratedLufs, truePeakDbtp } = parseEbur128Summary(stderr);
  const hasAudio = integratedLufs !== null;
  if (!hasAudio) {
    findings.push({
      pillar: "audio",
      severity: "warning",
      code: "missing-audio",
      message: "No measurable audio stream found in rendered video",
    });
    return { result: { integratedLufs, truePeakDbtp, hasAudio }, findings };
  }
  if (truePeakDbtp !== null && truePeakDbtp > -0.3) {
    findings.push({
      pillar: "audio",
      severity: "warning",
      code: "audio-clipping",
      message: `True peak ${truePeakDbtp.toFixed(1)} dBFS is close to or above 0 dBFS clipping`,
    });
  }
  if (integratedLufs < -22 || integratedLufs > -10) {
    findings.push({
      pillar: "audio",
      severity: "info",
      code: "loudness-range",
      message: `Integrated loudness ${integratedLufs.toFixed(1)} LUFS is outside typical creator range (-18 to -11 LUFS)`,
    });
  }
  return { result: { integratedLufs, truePeakDbtp, hasAudio }, findings };
}

function loadWorkdirContext(workdir?: string): {
  renderPropsPath: string | null;
  props: RenderPropsLike;
  assContent: string | null;
} {
  if (!workdir) return { renderPropsPath: null, props: {}, assContent: null };
  const renderPropsPath = join(workdir, "render-props.json");
  if (!existsSync(renderPropsPath)) {
    return { renderPropsPath: null, props: {}, assContent: null };
  }
  const props = JSON.parse(readFileSync(renderPropsPath, "utf8")) as RenderPropsLike;
  const assPath = join(workdir, "subtitles.ass");
  const assContent = existsSync(assPath) ? readFileSync(assPath, "utf8") : null;
  return { renderPropsPath, props, assContent };
}

function collectScreenFindings(
  videoPath: string,
  renderPropsPath: string | null,
): { count: number; findings: QaFinding[] } {
  if (!renderPropsPath) return { count: 0, findings: [] };
  const cues = loadAuditCues({ renderProps: renderPropsPath });
  if (cues.length === 0) return { count: 0, findings: [] };
  const results = runScreenAuditCommand(videoPath, { renderProps: renderPropsPath, json: true });
  const findings: QaFinding[] = results
    .filter((r) => r.status === "drift")
    .map((r) => ({
      pillar: "screen",
      severity: "warning",
      code: "screen-cue-drift",
      message: `${r.id}: ${r.issues.join("; ")}`,
      atSec: r.startSec,
    }));
  return { count: cues.length, findings };
}

function printQaReport(report: QaReport, json?: boolean): void {
  if (json) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }
  console.log(
    `clipyk qa · score ${report.score}/100 (grade ${report.grade}) · ${report.durationSec.toFixed(2)}s`,
  );
  for (const f of report.findings) {
    const icon = f.severity === "error" ? "✗" : f.severity === "warning" ? "⚠" : "·";
    const at = f.atSec !== undefined ? ` @${f.atSec.toFixed(2)}s` : "";
    console.log(`  ${icon} [${f.pillar}]${at} ${f.message}`);
  }
  if (report.contactSheetPath) console.log(`  contact sheet → ${report.contactSheetPath}`);
}

function buildTileStamps(
  stamps: ReadonlyArray<{ id: string; sec: number }>,
  findings: readonly QaFinding[],
): AnnotatedTileStamp[] {
  return stamps.map((st) => {
    const near = findings.filter((f) => f.atSec !== undefined && Math.abs(f.atSec - st.sec) <= 3.0);
    const hasErr = near.some((f) => f.severity === "error");
    const hasWarn = near.some((f) => f.severity === "warning");
    return { id: st.id, sec: st.sec, status: hasErr ? "error" : hasWarn ? "warn" : "ok" };
  });
}

function writeQaArtifacts(
  videoPath: string,
  report: QaReport,
  opts: {
    sheet?: string;
    dashboard?: string;
    reportOut?: string;
    compareBefore?: string;
    compareOut?: string;
  },
): void {
  if (opts.dashboard) {
    writeQaDashboardHtml(report, opts.dashboard);
    report.dashboardPath = opts.dashboard;
  }
  if (opts.compareBefore && opts.compareOut) {
    const ok = renderBeforeAfterComparisonPng({
      beforePath: opts.compareBefore,
      afterPath: videoPath,
      outPath: opts.compareOut,
      beforeLabel: "BEFORE",
      afterLabel: `AFTER (${report.score}/100 ${report.grade})`,
    });
    if (ok) report.comparePath = opts.compareOut;
  }
  if (opts.reportOut) {
    mkdirSync(join(opts.reportOut, ".."), { recursive: true });
    writeFileSync(opts.reportOut, JSON.stringify(report, null, 2));
  }
}

export interface QaCommandOptions {
  workdir?: string;
  sheet?: string;
  dashboard?: string;
  reportOut?: string;
  compareBefore?: string;
  compareOut?: string;
  autoPatch?: boolean;
  strict?: boolean;
  json?: boolean;
}

export function runQaCommand(videoPath: string, opts: QaCommandOptions): QaReport {
  const durationSec = probeDurationSec(videoPath);
  const visual = auditVisualFrames(videoPath, durationSec);
  const audioAudit = auditAudio(videoPath);
  const ctx = loadWorkdirContext(opts.workdir);
  const screen = collectScreenFindings(videoPath, ctx.renderPropsPath);
  const findings: QaFinding[] = [
    ...visual.findings,
    ...audioAudit.findings,
    ...(ctx.renderPropsPath ? auditCaptionsFromProps(ctx.props, ctx.assContent) : []),
    ...screen.findings,
  ];
  const sceneStamps = resolveSceneMidTimestamps(ctx.props.sceneCues);
  let contactSheetPath: string | undefined;
  if (opts.sheet && sceneStamps.length > 0) {
    const tiles = buildTileStamps(sceneStamps, findings);
    if (buildAnnotatedContactSheet(videoPath, tiles, opts.sheet)) contactSheetPath = opts.sheet;
  }
  if (opts.autoPatch && opts.workdir && ctx.renderPropsPath) {
    const hints = findings
      .filter((f) => f.severity === "warning" || f.severity === "error")
      .map((f) => `[${f.pillar}] ${f.message}`);
    applyQaAutoPatches(opts.workdir, ctx.props, hints);
  }
  const { score, grade } = computeQaScore(findings);
  const report: QaReport = {
    videoPath,
    durationSec: Number(durationSec.toFixed(2)),
    score,
    grade,
    findings,
    audio: audioAudit.result,
    sceneCount: sceneStamps.length,
    screenCueCount: screen.count,
    lumaWaveform: visual.lumaWaveform,
    contactSheetPath,
  };
  writeQaArtifacts(videoPath, report, opts);
  printQaReport(report, opts.json);
  if (opts.strict && findings.some((f) => f.severity === "error")) process.exitCode = 1;
  return report;
}
