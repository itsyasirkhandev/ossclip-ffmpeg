import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  hasZoom,
  resolveCustomGraphics,
  resolveRedactions,
  resolveScreenFocus,
  run,
  TimeMap,
  type CleanupLevel,
  type OverrideDoc,
  type ResolvedRedaction,
  type ResolvedScreenFocus,
  type ScreenFocusCue,
  type Segment,
} from "@ossclip/core";
import {
  appendRedactionFilters,
  appendScreenFocusFilters,
  buildFfmpegFilterGraph,
  buildOverlayInputArgs,
  rasterizeSvgOverlays,
} from "@ossclip/renderer";
import {
  getAgentMediaTools,
  readOverrideDocIfExists,
  resolveAgentTarget,
  resolveGraphicFilePath,
  type AgentAspect,
  type AgentTargetContext,
} from "./agent-session";
import { ensureParentDir, expandHome } from "./paths";
import { produce } from "./produce";
import { defaultOutPath } from "./produce/fs-helpers";

export interface AgentFrameItem {
  tSec: number;
  path: string;
}

export interface AgentFramesResult {
  workdir: string;
  videoPath: string;
  width: number;
  height: number;
  durationSec: number;
  grid: boolean;
  frames: AgentFrameItem[];
}

function buildCoordinateGridFilter(): string {
  const filters: string[] = [];
  for (let i = 1; i <= 9; i++) {
    const frac = (i / 10).toFixed(1);
    const color = i === 5 ? "0x22D3EE@0.65" : "0xFFFFFF@0.35";
    const thickness = i === 5 ? 2 : 1;
    filters.push(`drawbox=x='round(iw*${frac})':y=0:w=${thickness}:h=ih:color=${color}:t=fill`);
    filters.push(`drawbox=x=0:y='round(ih*${frac})':w=iw:h=${thickness}:color=${color}:t=fill`);
  }
  return filters.join(",");
}

function clampAndSortTimestamps(values: readonly number[], maxT: number): number[] {
  return [...new Set(values.map((t) => Number(Math.max(0, Math.min(maxT, t)).toFixed(3))))].sort(
    (a, b) => a - b,
  );
}

function intervalTimestamps(maxT: number, intervalSec: number): number[] {
  const out: number[] = [];
  for (let t = 0; t <= maxT + 1e-6 && out.length < 60; t += intervalSec) {
    out.push(Number(Math.min(maxT, t).toFixed(3)));
  }
  return out;
}

function evenTimestamps(maxT: number, rawCount: number): number[] {
  const count = Math.max(1, Math.min(40, rawCount));
  if (count === 1 || maxT <= 0) return [Number((maxT / 2).toFixed(3))];
  const step = maxT / (count - 1);
  return Array.from({ length: count }, (_, i) => Number(Math.min(maxT, i * step).toFixed(3)));
}

function resolveFrameTimestamps(
  durationSec: number,
  opts: { at?: number[]; intervalSec?: number; count?: number },
): number[] {
  const maxT = Math.max(0, durationSec - 0.05);
  if (opts.at?.length) return clampAndSortTimestamps(opts.at, maxT);
  if (opts.intervalSec && opts.intervalSec > 0) return intervalTimestamps(maxT, opts.intervalSec);
  return evenTimestamps(maxT, opts.count ?? 8);
}

export async function runAgentFrames(
  target: string,
  opts: {
    workdir?: string;
    aspect?: AgentAspect;
    at?: number[];
    intervalSec?: number;
    count?: number;
    grid?: boolean;
    maxWidth?: number;
  } = {},
): Promise<AgentFramesResult> {
  const ctx = await resolveAgentTarget(target, opts);
  const tools = getAgentMediaTools();
  const outDir = join(ctx.workdir, "agent-frames");
  await mkdir(outDir, { recursive: true });

  const timestamps = resolveFrameTimestamps(ctx.probe.duration, opts);
  const grid = opts.grid === true;
  const maxWidth = opts.maxWidth ?? 1280;
  const vfParts: string[] = [];
  if (ctx.probe.width > maxWidth) vfParts.push(`scale=${Math.round(maxWidth / 2) * 2}:-2`);
  if (grid) vfParts.push(buildCoordinateGridFilter());

  const frames = await Promise.all(
    timestamps.map(async (tSec): Promise<AgentFrameItem> => {
      const tag = tSec.toFixed(2).replace(".", "_");
      const outPath = join(outDir, `frame-${tag}s${grid ? "-grid" : ""}.jpg`);
      await run(tools.ffmpegPath, [
        "-y",
        "-ss",
        tSec.toFixed(3),
        "-i",
        ctx.videoPath,
        "-frames:v",
        "1",
        ...(vfParts.length > 0 ? ["-vf", vfParts.join(",")] : []),
        "-q:v",
        "3",
        outPath,
      ]);
      return { tSec, path: outPath };
    }),
  );

  return {
    workdir: ctx.workdir,
    videoPath: ctx.videoPath,
    width: ctx.probe.width,
    height: ctx.probe.height,
    durationSec: ctx.probe.duration,
    grid,
    frames,
  };
}

function effectiveZoomScaleAt(cue: ScreenFocusCue, tSec: number): number {
  if (!hasZoom(cue.kind) || cue.zoomScale <= 1.001) return 1;
  const ease = Math.min(cue.easeSec, (cue.srcEnd - cue.srcStart) * 0.45);
  if (ease <= 0.01) return cue.zoomScale;
  const ramp = Math.max(0, Math.min(1, Math.min((tSec - cue.srcStart) / ease, (cue.srcEnd - tSec) / ease)));
  return 1 + (cue.zoomScale - 1) * ramp;
}

export interface AgentPreviewItem {
  tSec: number;
  path: string;
  activeFocusIds: string[];
  activeRedactionIds: string[];
  activeGraphicIds: string[];
}

export interface AgentPreviewResult {
  workdir: string;
  videoPath: string;
  previews: AgentPreviewItem[];
}

function defaultPreviewTimestamps(overrides: OverrideDoc, durationSec: number): number[] {
  const pts = [
    ...(overrides.screenFocus ?? []).map((c) => (c.srcStart + c.srcEnd) / 2),
    ...overrides.redactions.map((r) => (r.srcStart + r.srcEnd) / 2),
    ...(overrides.customGraphics ?? []).map((g) => (g.srcStart + g.srcEnd) / 2),
  ];
  const maxT = Math.max(0, durationSec - 0.05);
  if (pts.length === 0) return [Number((maxT / 2).toFixed(3))];
  const sorted = pts.map((t) => Number(Math.max(0, Math.min(maxT, t)).toFixed(2))).sort((a, b) => a - b);
  return sorted
    .filter((t, i) => i === 0 || t - sorted[i - 1]! >= 0.25)
    .slice(0, 24);
}

function appendPreviewGraphics(
  filterParts: string[],
  startLabel: string,
  graphics: Awaited<ReturnType<typeof rasterizeSvgOverlays>>,
): { label: string; extraInputArgs: string[] } {
  let label = startLabel;
  const extraInputArgs: string[] = [];
  for (let i = 0; i < graphics.length; i++) {
    const g = graphics[i]!;
    extraInputArgs.push("-i", g.filePath);
    if (g.look === "card") {
      const cardLabel = `[pcard${i}]`;
      filterParts.push(`${label}drawbox=x=0:y=0:w=iw:h=ih:color=black@0.92:t=fill${cardLabel}`);
      label = cardLabel;
    }
    const scaledLabel = `[pgfx${i}]`;
    filterParts.push(
      `[${i + 1}:v]scale=${g.w}:${g.h}:force_original_aspect_ratio=decrease:flags=lanczos,format=rgba${scaledLabel}`,
    );
    const ox = `${g.x}+(${g.w}-w)/2`;
    const oy = g.align === "bottom" ? `${g.y}+${g.h}-h` : `${g.y}+(${g.h}-h)/2`;
    const nextLabel = `[pgov${i}]`;
    filterParts.push(`${label}${scaledLabel}overlay=x='${ox}':y='${oy}'${nextLabel}`);
    label = nextLabel;
  }
  return { label, extraInputArgs };
}

async function renderSinglePreviewFrame(
  ctx: AgentTargetContext,
  overrides: OverrideDoc,
  outDir: string,
  tSec: number,
  ffmpegPath: string,
): Promise<AgentPreviewItem> {
  const activeRedactions: ResolvedRedaction[] = overrides.redactions
    .filter((r) => tSec >= r.srcStart && tSec <= r.srcEnd)
    .map((r) => ({ id: r.id, outStart: 0, outEnd: 1, rect: r.rect, style: r.style }));

  const activeFocus: ResolvedScreenFocus[] = (overrides.screenFocus ?? [])
    .filter((c) => tSec >= c.srcStart && tSec <= c.srcEnd)
    .map((c) => ({
      id: c.id,
      outStart: 0,
      outEnd: 1,
      rect: c.rect,
      kind: c.kind,
      zoomScale: effectiveZoomScaleAt(c, tSec),
      highlightStyle: c.highlightStyle,
      color: c.color,
      easeSec: 0,
      ...(c.reason ? { reason: c.reason } : {}),
    }));

  const activeGraphicsRaw = (overrides.customGraphics ?? [])
    .filter((g) => tSec >= g.srcStart && tSec <= g.srcEnd)
    .map((g) => ({
      id: g.id,
      filePath: resolveGraphicFilePath(g.filePath, ctx.workdir),
      atSec: 0,
      endSec: 1,
      look: g.look,
      align: g.align,
      x: Math.round(g.rect.x * ctx.probe.width),
      y: Math.round(g.rect.y * ctx.probe.height),
      w: Math.max(2, Math.round(g.rect.w * ctx.probe.width)),
      h: Math.max(2, Math.round(g.rect.h * ctx.probe.height)),
    }))
    .filter((g) => existsSync(g.filePath));

  const rasterized = activeGraphicsRaw.length > 0 ? await rasterizeSvgOverlays(activeGraphicsRaw, ctx.workdir) : [];

  const filterParts: string[] = [];
  let label = appendRedactionFilters(filterParts, "[0:v]", activeRedactions);
  label = appendScreenFocusFilters(filterParts, label, activeFocus, {
    width: ctx.probe.width,
    height: ctx.probe.height,
  });
  const gfx = appendPreviewGraphics(filterParts, label, rasterized);
  label = gfx.label;

  const outPath = join(outDir, `preview-${tSec.toFixed(2).replace(".", "_")}s.png`);
  await run(ffmpegPath, [
    "-y",
    "-ss",
    tSec.toFixed(3),
    "-i",
    ctx.videoPath,
    ...gfx.extraInputArgs,
    "-frames:v",
    "1",
    ...(filterParts.length > 0 ? ["-filter_complex", filterParts.join(";"), "-map", label] : []),
    outPath,
  ]);

  return {
    tSec,
    path: outPath,
    activeFocusIds: activeFocus.map((f) => f.id),
    activeRedactionIds: activeRedactions.map((r) => r.id),
    activeGraphicIds: activeGraphicsRaw.map((g) => g.id),
  };
}

export async function runAgentPreview(
  target: string,
  opts: { workdir?: string; aspect?: AgentAspect; at?: number[] } = {},
): Promise<AgentPreviewResult> {
  const ctx = await resolveAgentTarget(target, opts);
  const overrides = await readOverrideDocIfExists(ctx.workdir);
  const tools = getAgentMediaTools();
  const outDir = join(ctx.workdir, "agent-previews");
  await mkdir(outDir, { recursive: true });

  const maxT = Math.max(0, ctx.probe.duration - 0.05);
  const timestamps =
    opts.at && opts.at.length > 0
      ? clampAndSortTimestamps(opts.at, maxT)
      : defaultPreviewTimestamps(overrides, ctx.probe.duration);

  const previews = await Promise.all(
    timestamps.map((tSec) => renderSinglePreviewFrame(ctx, overrides, outDir, tSec, tools.ffmpegPath)),
  );
  return { workdir: ctx.workdir, videoPath: ctx.videoPath, previews };
}

function buildCutlistFromOverrides(durationSec: number, cuts: OverrideDoc["cuts"]): Segment[] {
  const ranges = cuts
    .map((c) => ({
      start: Math.max(0, Math.min(durationSec, c.src?.startSec ?? c.startSec)),
      end: Math.max(0, Math.min(durationSec, c.src?.endSec ?? c.endSec)),
    }))
    .filter((r) => r.end - r.start > 0.02)
    .sort((a, b) => a.start - b.start || a.end - b.end);

  const merged: Array<{ start: number; end: number }> = [];
  for (const r of ranges) {
    const prev = merged[merged.length - 1];
    if (prev && r.start <= prev.end + 0.01) prev.end = Math.max(prev.end, r.end);
    else merged.push({ ...r });
  }

  const segs: Segment[] = [];
  let cursor = 0;
  for (const cut of merged) {
    if (cut.start - cursor > 0.02) segs.push({ kind: "keep", srcIn: cursor, srcOut: cut.start });
    segs.push({ kind: "remove", srcIn: cut.start, srcOut: cut.end, reason: "user" });
    cursor = cut.end;
  }
  if (durationSec - cursor > 0.02) segs.push({ kind: "keep", srcIn: cursor, srcOut: durationSec });
  return segs.length > 0 ? segs : [{ kind: "keep", srcIn: 0, srcOut: durationSec }];
}

function resolveDirectOutputSize(aspect: AgentAspect, src: { width: number; height: number }) {
  if (aspect === "16:9") return { width: 1920, height: 1080 };
  if (aspect === "9:16") return { width: 1080, height: 1920 };
  return {
    width: Math.max(2, Math.round(src.width / 2) * 2),
    height: Math.max(2, Math.round(src.height / 2) * 2),
  };
}

export interface AgentRenderResult {
  workdir: string;
  videoPath: string;
  outputPath: string;
  rendered: boolean;
  mode: "direct-ffmpeg" | "produce";
  sourceDurationSec: number;
  outputDurationSec: number;
  focusCueCount: number;
  redactionCount: number;
  sceneCount: number;
  graphicCount: number;
  cutCount: number;
}

async function prepareDirectOverlays(
  customGraphics: OverrideDoc["customGraphics"],
  map: TimeMap,
  workdir: string,
  outSize: { width: number; height: number },
) {
  const raw = resolveCustomGraphics(customGraphics ?? [], map)
    .map((g) => ({
      filePath: resolveGraphicFilePath(g.filePath, workdir),
      atSec: g.outStart,
      endSec: g.outEnd,
      look: g.look,
      align: g.align,
      x: Math.round(g.rect.x * outSize.width),
      y: Math.round(g.rect.y * outSize.height),
      w: Math.max(2, Math.round(g.rect.w * outSize.width)),
      h: Math.max(2, Math.round(g.rect.h * outSize.height)),
    }))
    .filter((o) => existsSync(o.filePath));
  return raw.length > 0 ? rasterizeSvgOverlays(raw, workdir) : [];
}

async function renderDirectFfmpeg(
  ctx: AgentTargetContext,
  overrides: OverrideDoc,
  outPath: string,
): Promise<AgentRenderResult> {
  const tools = getAgentMediaTools();
  const map = new TimeMap(buildCutlistFromOverrides(ctx.probe.duration, overrides.cuts));
  const resolvedRedactions = resolveRedactions(overrides.redactions, map);
  const resolvedScreenFocus = resolveScreenFocus(overrides.screenFocus ?? [], map);
  const outSize = resolveDirectOutputSize(ctx.aspect, ctx.probe);
  const fps = Math.round(ctx.probe.fps) || 30;

  const overlays = await prepareDirectOverlays(overrides.customGraphics, map, ctx.workdir, outSize);

  ensureParentDir(outPath);
  const graph = buildFfmpegFilterGraph({
    width: outSize.width,
    height: outSize.height,
    fps,
    sourceSize: { width: ctx.probe.width, height: ctx.probe.height },
    spans: overrides.cuts.length > 0 && map.spans.length > 0 ? map.spans : undefined,
    redactions: resolvedRedactions,
    screenFocus: resolvedScreenFocus,
    overlays,
  });

  const filterPath = join(ctx.workdir, "agent-render-filter.txt");
  await writeFile(filterPath, graph.filterComplex, "utf8");

  const audioMapArgs = ctx.probe.hasAudio
    ? ["-map", graph.audioOutLabel === "[0:a]" ? "0:a" : graph.audioOutLabel, "-c:a", "aac", "-b:a", "192k"]
    : ["-an"];

  await run(tools.ffmpegPath, [
    "-v",
    "error",
    "-y",
    "-i",
    ctx.videoPath,
    ...buildOverlayInputArgs(graph.overlayInputs, String(fps)),
    "-filter_complex_script",
    filterPath,
    "-map",
    graph.videoOutLabel,
    ...audioMapArgs,
    "-c:v",
    "libx264",
    "-preset",
    process.env.OSSCLIP_FFMPEG_PRESET ?? "veryfast",
    "-crf",
    process.env.OSSCLIP_FFMPEG_CRF ?? "20",
    "-pix_fmt",
    "yuv420p",
    outPath,
  ]);

  return {
    workdir: ctx.workdir,
    videoPath: ctx.videoPath,
    outputPath: outPath,
    rendered: true,
    mode: "direct-ffmpeg",
    sourceDurationSec: ctx.probe.duration,
    outputDurationSec: map.outputDuration,
    focusCueCount: resolvedScreenFocus.length,
    redactionCount: resolvedRedactions.length,
    sceneCount: 0,
    graphicCount: overlays.length,
    cutCount: overrides.cuts.length,
  };
}

function hasProduceOpts(opts: {
  captions?: boolean;
  cleanup?: CleanupLevel;
  transcript?: string;
  redact?: boolean;
}): boolean {
  return [
    opts.captions === true,
    opts.cleanup !== undefined && opts.cleanup !== "exact",
    opts.transcript !== undefined,
    opts.redact === true,
  ].some(Boolean);
}

function hasProduceOverrides(overrides: OverrideDoc): boolean {
  return [
    (overrides.addedScenes?.length ?? 0) > 0,
    overrides.frameStyle !== undefined,
    Boolean(overrides.colorGrade),
    Object.keys(overrides.captions).length > 0,
    Object.keys(overrides.captionWordsHidden).length > 0,
  ].some(Boolean);
}

function needsFullProducePipeline(
  overrides: OverrideDoc,
  opts: { captions?: boolean; cleanup?: CleanupLevel; transcript?: string; redact?: boolean },
): boolean {
  return hasProduceOpts(opts) || hasProduceOverrides(overrides);
}

export async function runAgentRender(
  target: string,
  opts: {
    workdir?: string;
    aspect?: AgentAspect;
    out?: string;
    cleanup?: CleanupLevel;
    captions?: boolean;
    redact?: boolean;
    transcript?: string;
    quietStdout?: boolean;
  } = {},
): Promise<AgentRenderResult> {
  const ctx = await resolveAgentTarget(target, opts);
  const overrides = await readOverrideDocIfExists(ctx.workdir);
  const outPath = opts.out ? resolve(expandHome(opts.out)) : resolve(defaultOutPath(ctx.videoPath));

  if (!needsFullProducePipeline(overrides, opts)) {
    return renderDirectFfmpeg(ctx, overrides, outPath);
  }

  const origLog = console.log;
  if (opts.quietStdout) console.log = (...args: unknown[]) => console.error(...args);
  try {
    const result = await produce(ctx.videoPath, {
      workdir: ctx.workRoot,
      out: outPath,
      aspect: ctx.aspect,
      produce: false,
      render: true,
      mezzanine: false,
      cleanup: opts.cleanup ?? "exact",
      captions: opts.captions ?? false,
      redact: opts.redact ?? false,
      transcript: opts.transcript,
      zoom: false,
      jumpCuts: false,
    });
    return {
      workdir: result.workdir,
      videoPath: ctx.videoPath,
      outputPath: outPath,
      rendered: result.rendered,
      mode: "produce",
      sourceDurationSec: result.sourceDurationSec,
      outputDurationSec: result.sourceDurationSec,
      focusCueCount: overrides.screenFocus?.length ?? 0,
      redactionCount: overrides.redactions.length,
      sceneCount: overrides.addedScenes?.length ?? 0,
      graphicCount: overrides.customGraphics?.length ?? 0,
      cutCount: overrides.cuts.length,
    };
  } finally {
    if (opts.quietStdout) console.log = origLog;
  }
}
