import { existsSync, statSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { z } from "zod/v4";
import {
  applyAgentEditPlan,
  emptyOverrideDoc,
  getAgentCatalog,
  hasZoom,
  loadConfig,
  OverrideDocSchema,
  probe,
  resolveCustomGraphics,
  resolveRedactions,
  resolveScreenFocus,
  run,
  TimeMap,
  type AgentCatalogSection,
  type AgentEditPlanInput,
  type CleanupLevel,
  type OverrideDoc,
  type Probe,
  type ResolvedRedaction,
  type ResolvedScreenFocus,
  type ScreenFocusCue,
  type Segment,
} from "@ossclip/core";
import {
  appendRedactionFilters,
  appendScreenFocusFilters,
  buildFfmpegFilterGraph,
  rasterizeSvgOverlays,
} from "@ossclip/renderer";
import { writeOverrideDoc } from "./overrides-write";
import { ensureParentDir, expandHome } from "./paths";
import { produce } from "./produce";
import { defaultOutPath, deriveWorkdir, sha1File } from "./produce/fs-helpers";

export const AgentAspectSchema = z.enum(["original", "16:9", "9:16"]);
export type AgentAspect = z.infer<typeof AgentAspectSchema>;

const AgentSessionSchema = z.object({
  version: z.literal(1),
  videoPath: z.string().min(1),
  aspect: AgentAspectSchema,
  workdir: z.string().min(1),
  workRoot: z.string().min(1).optional(),
  probe: z.object({
    duration: z.number().finite().nonnegative(),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    fps: z.number().finite().positive(),
    hasAudio: z.boolean(),
  }),
});
type AgentSession = z.infer<typeof AgentSessionSchema>;

const AGENT_SESSION_FILE = "agent-session.json";

export interface AgentTargetContext {
  videoPath: string;
  workdir: string;
  workRoot?: string;
  aspect: AgentAspect;
  probe: Probe;
}

function getMediaTools() {
  const cfg = loadConfig();
  return {
    ffmpegPath: cfg.ffmpegPath || "ffmpeg",
    ffprobePath: cfg.ffprobePath || "ffprobe",
  };
}

function isDir(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

async function readOverrideDocIfExists(workdir: string): Promise<OverrideDoc> {
  const overridesPath = join(workdir, "overrides.json");
  if (!existsSync(overridesPath)) return emptyOverrideDoc();
  const raw: unknown = JSON.parse(await readFile(overridesPath, "utf8"));
  return OverrideDocSchema.parse(raw);
}

async function readSessionIfExists(workdir: string): Promise<AgentSession | null> {
  const sessionPath = join(workdir, AGENT_SESSION_FILE);
  if (!existsSync(sessionPath)) return null;
  try {
    const raw: unknown = JSON.parse(await readFile(sessionPath, "utf8"));
    return AgentSessionSchema.parse(raw);
  } catch {
    return null;
  }
}

async function readProductionSourcePath(workdir: string): Promise<string | null> {
  const prodPath = join(workdir, "production.json");
  if (!existsSync(prodPath)) return null;
  try {
    const raw = JSON.parse(await readFile(prodPath, "utf8")) as { source?: { path?: unknown } };
    return typeof raw.source?.path === "string" ? raw.source.path : null;
  } catch {
    return null;
  }
}

export async function resolveAgentTarget(
  target: string,
  opts: { workdir?: string; aspect?: AgentAspect } = {},
): Promise<AgentTargetContext> {
  const resolvedTarget = resolve(expandHome(target));
  if (!existsSync(resolvedTarget)) {
    throw new Error(`no such file or directory: ${resolvedTarget}`);
  }

  const tools = getMediaTools();

  if (isDir(resolvedTarget)) {
    const session = await readSessionIfExists(resolvedTarget);
    if (session) {
      return {
        videoPath: session.videoPath,
        workdir: resolvedTarget,
        workRoot: session.workRoot,
        aspect: opts.aspect ?? session.aspect,
        probe: session.probe,
      };
    }
    const prodVideo = await readProductionSourcePath(resolvedTarget);
    if (!prodVideo || !existsSync(prodVideo)) {
      throw new Error(
        `directory '${resolvedTarget}' has no ${AGENT_SESSION_FILE} or valid production.json — ` +
          `run 'ossclip agent inspect <video>' first`,
      );
    }
    const probed = await probe(tools, prodVideo);
    const aspect = opts.aspect ?? "original";
    return { videoPath: prodVideo, workdir: resolvedTarget, aspect, probe: probed };
  }

  const aspect: AgentAspect = opts.aspect ?? "original";
  const hash = (await sha1File(resolvedTarget)).slice(0, 8);
  const landscape = aspect === "16:9";
  const workRoot = opts.workdir ? resolve(expandHome(opts.workdir)) : undefined;
  const workdir = deriveWorkdir(resolvedTarget, hash, workRoot, landscape, aspect);
  await mkdir(workdir, { recursive: true });

  const existingSession = await readSessionIfExists(workdir);
  const probed =
    existingSession && existingSession.videoPath === resolvedTarget
      ? existingSession.probe
      : await probe(tools, resolvedTarget);

  const session: AgentSession = {
    version: 1,
    videoPath: resolvedTarget,
    aspect,
    workdir,
    ...(workRoot ? { workRoot } : {}),
    probe: probed,
  };
  await writeFile(join(workdir, AGENT_SESSION_FILE), JSON.stringify(session, null, 2));

  return { videoPath: resolvedTarget, workdir, workRoot, aspect, probe: probed };
}

export function runAgentCatalog(opts: {
  section?: AgentCatalogSection;
  template?: string;
} = {}): Record<string, unknown> {
  return getAgentCatalog(opts);
}

export interface AgentInspectResult {
  workdir: string;
  videoPath: string;
  aspect: AgentAspect;
  probe: Probe;
  overridesPath: string;
  hasTranscript: boolean;
  transcriptWordCount: number;
  currentPlan: {
    focusCues: NonNullable<OverrideDoc["screenFocus"]>;
    redactions: OverrideDoc["redactions"];
    scenes: NonNullable<OverrideDoc["addedScenes"]>;
    graphics: NonNullable<OverrideDoc["customGraphics"]>;
    cuts: OverrideDoc["cuts"];
    captionEditCount: number;
    captionsHidden: boolean;
    captionTheme?: OverrideDoc["captionTheme"];
    hasColorGrade: boolean;
    hasFrameStyle: boolean;
  };
}

export async function runAgentInspect(
  target: string,
  opts: { workdir?: string; aspect?: AgentAspect } = {},
): Promise<AgentInspectResult> {
  const ctx = await resolveAgentTarget(target, opts);
  const overrides = await readOverrideDocIfExists(ctx.workdir);

  let hasTranscript = false;
  let transcriptWordCount = 0;
  const prodPath = join(ctx.workdir, "production.json");
  if (existsSync(prodPath)) {
    try {
      const prod = JSON.parse(await readFile(prodPath, "utf8")) as {
        transcript?: { words?: Array<{ text?: string }> };
      };
      if (Array.isArray(prod.transcript?.words) && prod.transcript.words.length > 0) {
        hasTranscript = true;
        transcriptWordCount = prod.transcript.words.length;
      }
    } catch {
      // Ignore malformed production.json during inspect.
    }
  }

  return {
    workdir: ctx.workdir,
    videoPath: ctx.videoPath,
    aspect: ctx.aspect,
    probe: ctx.probe,
    overridesPath: join(ctx.workdir, "overrides.json"),
    hasTranscript,
    transcriptWordCount,
    currentPlan: {
      focusCues: overrides.screenFocus ?? [],
      redactions: overrides.redactions,
      scenes: overrides.addedScenes ?? [],
      graphics: overrides.customGraphics ?? [],
      cuts: overrides.cuts,
      captionEditCount:
        Object.keys(overrides.captions).length + Object.keys(overrides.captionWordsHidden).length,
      captionsHidden: overrides.captionsHidden === true,
      ...(overrides.captionTheme ? { captionTheme: overrides.captionTheme } : {}),
      hasColorGrade: overrides.colorGrade !== undefined && overrides.colorGrade !== false,
      hasFrameStyle: overrides.frameStyle !== undefined,
    },
  };
}

interface RawTranscriptWord {
  start: number;
  end: number;
  text: string;
}

export interface CompactTranscriptSegment {
  start: number;
  end: number;
  text: string;
}

function groupWordsIntoCompactSegments(words: readonly RawTranscriptWord[]): CompactTranscriptSegment[] {
  const segments: CompactTranscriptSegment[] = [];
  let buf: RawTranscriptWord[] = [];

  const flush = () => {
    if (buf.length === 0) return;
    segments.push({
      start: Number(buf[0]!.start.toFixed(2)),
      end: Number(buf[buf.length - 1]!.end.toFixed(2)),
      text: buf.map((w) => w.text.trim()).filter(Boolean).join(" "),
    });
    buf = [];
  };

  for (const w of words) {
    const prev = buf[buf.length - 1];
    const gap = prev ? w.start - prev.end : 0;
    const span = buf.length > 0 ? w.end - buf[0]!.start : 0;
    if (buf.length > 0 && (gap > 0.65 || span > 6.5 || buf.length >= 18)) {
      flush();
    }
    buf.push(w);
    if (/[.!?]$/.test(w.text.trim()) && buf.length >= 4) {
      flush();
    }
  }
  flush();
  return segments;
}

export interface AgentTranscribeResult {
  workdir: string;
  wordCount: number;
  segments?: CompactTranscriptSegment[];
  words?: Array<{ srcStart: number; srcEnd: number; text: string }>;
}

export async function runAgentTranscribe(
  target: string,
  opts: {
    workdir?: string;
    aspect?: AgentAspect;
    transcript?: string;
    words?: boolean;
    fromSec?: number;
    toSec?: number;
    quietStdout?: boolean;
  } = {},
): Promise<AgentTranscribeResult> {
  const ctx = await resolveAgentTarget(target, opts);
  const prodPath = join(ctx.workdir, "production.json");

  const readWords = async (): Promise<RawTranscriptWord[] | null> => {
    if (!existsSync(prodPath)) return null;
    try {
      const prod = JSON.parse(await readFile(prodPath, "utf8")) as {
        transcript?: { words?: RawTranscriptWord[] };
      };
      return Array.isArray(prod.transcript?.words) ? prod.transcript.words : null;
    } catch {
      return null;
    }
  };

  let rawWords = opts.transcript ? null : await readWords();
  if (!rawWords) {
    const origLog = console.log;
    if (opts.quietStdout) {
      console.log = (...args: unknown[]) => console.error(...args);
    }
    try {
      await produce(ctx.videoPath, {
        workdir: ctx.workRoot,
        aspect: ctx.aspect,
        produce: false,
        render: false,
        mezzanine: false,
        cleanup: "exact",
        captions: true,
        transcript: opts.transcript,
        zoom: false,
        jumpCuts: false,
      });
    } finally {
      if (opts.quietStdout) console.log = origLog;
    }
    rawWords = (await readWords()) ?? [];
  }

  const from = opts.fromSec ?? 0;
  const to = opts.toSec ?? Infinity;
  const filtered = rawWords.filter((w) => w.end >= from && w.start <= to);

  if (opts.words) {
    return {
      workdir: ctx.workdir,
      wordCount: filtered.length,
      words: filtered.map((w) => ({
        srcStart: Number(w.start.toFixed(3)),
        srcEnd: Number(w.end.toFixed(3)),
        text: w.text,
      })),
    };
  }

  return {
    workdir: ctx.workdir,
    wordCount: filtered.length,
    segments: groupWordsIntoCompactSegments(filtered),
  };
}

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

export function buildCoordinateGridFilter(): string {
  const filters: string[] = [];
  for (let i = 1; i <= 9; i++) {
    const frac = (i / 10).toFixed(1);
    const isMajor = i === 5;
    const color = isMajor ? "0x22D3EE@0.65" : "0xFFFFFF@0.35";
    const thickness = isMajor ? 2 : 1;
    filters.push(`drawbox=x='round(iw*${frac})':y=0:w=${thickness}:h=ih:color=${color}:t=fill`);
    filters.push(`drawbox=x=0:y='round(ih*${frac})':w=iw:h=${thickness}:color=${color}:t=fill`);
  }
  return filters.join(",");
}

function resolveFrameTimestamps(
  durationSec: number,
  opts: { at?: number[]; intervalSec?: number; count?: number },
): number[] {
  const maxT = Math.max(0, durationSec - 0.05);
  if (opts.at && opts.at.length > 0) {
    return [...new Set(opts.at.map((t) => Number(Math.max(0, Math.min(maxT, t)).toFixed(3))))].sort(
      (a, b) => a - b,
    );
  }
  if (opts.intervalSec !== undefined && opts.intervalSec > 0) {
    const out: number[] = [];
    for (let t = 0; t <= maxT + 1e-6; t += opts.intervalSec) {
      out.push(Number(Math.min(maxT, t).toFixed(3)));
      if (out.length >= 60) break;
    }
    return out;
  }
  const count = Math.max(1, Math.min(40, opts.count ?? 8));
  if (count === 1 || maxT <= 0) return [Number((maxT / 2).toFixed(3))];
  const step = maxT / (count - 1);
  return Array.from({ length: count }, (_, i) => Number(Math.min(maxT, i * step).toFixed(3)));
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
  const tools = getMediaTools();
  const outDir = join(ctx.workdir, "agent-frames");
  await mkdir(outDir, { recursive: true });

  const timestamps = resolveFrameTimestamps(ctx.probe.duration, opts);
  const grid = opts.grid === true;
  const maxWidth = opts.maxWidth ?? 1280;
  const vfParts: string[] = [];
  if (ctx.probe.width > maxWidth) {
    vfParts.push(`scale=${Math.round(maxWidth / 2) * 2}:-2`);
  }
  if (grid) {
    vfParts.push(buildCoordinateGridFilter());
  }

  const frames: AgentFrameItem[] = [];
  for (const tSec of timestamps) {
    const tag = tSec.toFixed(2).replace(".", "_");
    const suffix = grid ? "-grid" : "";
    const outPath = join(outDir, `frame-${tag}s${suffix}.jpg`);
    const args = [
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
    ];
    await run(tools.ffmpegPath, args);
    frames.push({ tSec, path: outPath });
  }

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

export interface AgentPlanApplyResult {
  workdir: string;
  overridesPath: string;
  addedFocusIds: string[];
  addedRedactionIds: string[];
  addedSceneIds: string[];
  addedGraphicIds: string[];
  addedCutCount: number;
  appliedCaptionEditCount: number;
  warnings: string[];
  totals: {
    focusCues: number;
    redactions: number;
    scenes: number;
    graphics: number;
    cuts: number;
  };
}

export async function runAgentPlan(
  target: string,
  plan: AgentEditPlanInput,
  opts: { workdir?: string; aspect?: AgentAspect } = {},
): Promise<AgentPlanApplyResult> {
  const ctx = await resolveAgentTarget(target, opts);
  const existing = await readOverrideDocIfExists(ctx.workdir);
  const applied = applyAgentEditPlan(existing, plan, { sourceDurationSec: ctx.probe.duration });
  const overridesPath = join(ctx.workdir, "overrides.json");
  await writeOverrideDoc(overridesPath, applied.doc, { refreshBackup: true });

  return {
    workdir: ctx.workdir,
    overridesPath,
    addedFocusIds: applied.addedFocusIds,
    addedRedactionIds: applied.addedRedactionIds,
    addedSceneIds: applied.addedSceneIds,
    addedGraphicIds: applied.addedGraphicIds,
    addedCutCount: applied.addedCutCount,
    appliedCaptionEditCount: applied.appliedCaptionEditCount,
    warnings: applied.warnings,
    totals: {
      focusCues: applied.doc.screenFocus?.length ?? 0,
      redactions: applied.doc.redactions.length,
      scenes: applied.doc.addedScenes?.length ?? 0,
      graphics: applied.doc.customGraphics?.length ?? 0,
      cuts: applied.doc.cuts.length,
    },
  };
}

export async function runAgentPlanClear(
  target: string,
  opts: { workdir?: string; aspect?: AgentAspect } = {},
): Promise<AgentPlanApplyResult> {
  return runAgentPlan(
    target,
    { mode: "replace", focusCues: [], redactions: [], scenes: [], graphics: [], cuts: [] },
    opts,
  );
}

function effectiveZoomScaleAt(cue: ScreenFocusCue, tSec: number): number {
  if (!hasZoom(cue.kind) || cue.zoomScale <= 1.001) return 1;
  const dur = cue.srcEnd - cue.srcStart;
  const ease = Math.min(cue.easeSec, dur * 0.45);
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
  const pts: number[] = [];
  for (const c of overrides.screenFocus ?? []) pts.push((c.srcStart + c.srcEnd) / 2);
  for (const r of overrides.redactions) pts.push((r.srcStart + r.srcEnd) / 2);
  for (const g of overrides.customGraphics ?? []) pts.push((g.srcStart + g.srcEnd) / 2);
  if (pts.length === 0) {
    return [Number((Math.max(0, durationSec - 0.05) / 2).toFixed(3))];
  }
  const maxT = Math.max(0, durationSec - 0.05);
  const rounded = pts
    .map((t) => Number(Math.max(0, Math.min(maxT, t)).toFixed(2)))
    .sort((a, b) => a - b);
  const deduped: number[] = [];
  for (const t of rounded) {
    if (deduped.length === 0 || t - deduped[deduped.length - 1]! >= 0.25) {
      deduped.push(t);
    }
  }
  return deduped.slice(0, 24);
}

function resolveGraphicFilePath(filePath: string, workdir: string): string {
  const expanded = expandHome(filePath);
  return isAbsolute(expanded) ? expanded : resolve(workdir, expanded);
}

export async function runAgentPreview(
  target: string,
  opts: { workdir?: string; aspect?: AgentAspect; at?: number[] } = {},
): Promise<AgentPreviewResult> {
  const ctx = await resolveAgentTarget(target, opts);
  const overrides = await readOverrideDocIfExists(ctx.workdir);
  const tools = getMediaTools();
  const outDir = join(ctx.workdir, "agent-previews");
  await mkdir(outDir, { recursive: true });

  const maxT = Math.max(0, ctx.probe.duration - 0.05);
  const timestamps =
    opts.at && opts.at.length > 0
      ? [...new Set(opts.at.map((t) => Number(Math.max(0, Math.min(maxT, t)).toFixed(3))))].sort(
          (a, b) => a - b,
        )
      : defaultPreviewTimestamps(overrides, ctx.probe.duration);

  const previews: AgentPreviewItem[] = [];
  for (const tSec of timestamps) {
    const activeRedactions: ResolvedRedaction[] = overrides.redactions
      .filter((r) => tSec >= r.srcStart && tSec <= r.srcEnd)
      .map((r) => ({
        id: r.id,
        outStart: 0,
        outEnd: 1,
        rect: r.rect,
        style: r.style,
      }));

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

    const rasterizedGraphics =
      activeGraphicsRaw.length > 0
        ? await rasterizeSvgOverlays(activeGraphicsRaw, ctx.workdir)
        : [];

    const filterParts: string[] = [];
    let label = "[0:v]";
    if (activeRedactions.length > 0) {
      label = appendRedactionFilters(filterParts, label, activeRedactions);
    }
    if (activeFocus.length > 0) {
      label = appendScreenFocusFilters(filterParts, label, activeFocus, {
        width: ctx.probe.width,
        height: ctx.probe.height,
      });
    }

    const extraInputArgs: string[] = [];
    for (let i = 0; i < rasterizedGraphics.length; i++) {
      const g = rasterizedGraphics[i]!;
      const inIdx = i + 1;
      extraInputArgs.push("-i", g.filePath);
      if (g.look === "card") {
        const cardLabel = `[pcard${i}]`;
        filterParts.push(`${label}drawbox=x=0:y=0:w=iw:h=ih:color=black@0.92:t=fill${cardLabel}`);
        label = cardLabel;
      }
      const scaledLabel = `[pgfx${i}]`;
      filterParts.push(
        `[${inIdx}:v]scale=${g.w}:${g.h}:force_original_aspect_ratio=decrease:flags=lanczos,format=rgba${scaledLabel}`,
      );
      const nextLabel = `[pgov${i}]`;
      const ox = `${g.x}+(${g.w}-w)/2`;
      const oy = g.align === "bottom" ? `${g.y}+${g.h}-h` : `${g.y}+(${g.h}-h)/2`;
      filterParts.push(`${label}${scaledLabel}overlay=x='${ox}':y='${oy}'${nextLabel}`);
      label = nextLabel;
    }

    const tag = tSec.toFixed(2).replace(".", "_");
    const outPath = join(outDir, `preview-${tag}s.png`);
    const args = [
      "-y",
      "-ss",
      tSec.toFixed(3),
      "-i",
      ctx.videoPath,
      ...extraInputArgs,
      "-frames:v",
      "1",
      ...(filterParts.length > 0 ? ["-filter_complex", filterParts.join(";"), "-map", label] : []),
      outPath,
    ];
    await run(tools.ffmpegPath, args);

    previews.push({
      tSec,
      path: outPath,
      activeFocusIds: activeFocus.map((f) => f.id),
      activeRedactionIds: activeRedactions.map((r) => r.id),
      activeGraphicIds: activeGraphicsRaw.map((g) => g.id),
    });
  }

  return {
    workdir: ctx.workdir,
    videoPath: ctx.videoPath,
    previews,
  };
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
    if (prev && r.start <= prev.end + 0.01) {
      prev.end = Math.max(prev.end, r.end);
    } else {
      merged.push({ ...r });
    }
  }

  const segs: Segment[] = [];
  let cursor = 0;
  for (const cut of merged) {
    if (cut.start - cursor > 0.02) {
      segs.push({ kind: "keep", srcIn: cursor, srcOut: cut.start });
    }
    segs.push({ kind: "remove", srcIn: cut.start, srcOut: cut.end, reason: "user" });
    cursor = cut.end;
  }
  if (durationSec - cursor > 0.02) {
    segs.push({ kind: "keep", srcIn: cursor, srcOut: durationSec });
  }
  return segs.length > 0 ? segs : [{ kind: "keep", srcIn: 0, srcOut: durationSec }];
}

function resolveDirectOutputSize(
  aspect: AgentAspect,
  src: { width: number; height: number },
): { width: number; height: number } {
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

async function renderDirectFfmpeg(
  ctx: AgentTargetContext,
  overrides: OverrideDoc,
  outPath: string,
): Promise<AgentRenderResult> {
  const tools = getMediaTools();
  const segs = buildCutlistFromOverrides(ctx.probe.duration, overrides.cuts);
  const map = new TimeMap(segs);
  const resolvedRedactions = resolveRedactions(overrides.redactions, map);
  const resolvedScreenFocus = resolveScreenFocus(overrides.screenFocus ?? [], map);
  const resolvedGraphics = resolveCustomGraphics(overrides.customGraphics ?? [], map);
  const outSize = resolveDirectOutputSize(ctx.aspect, ctx.probe);
  const fps = Math.round(ctx.probe.fps) || 30;
  const hasCuts = overrides.cuts.length > 0 && map.spans.length > 0;

  const rawOverlaySpecs = resolvedGraphics
    .map((g) => ({
      filePath: resolveGraphicFilePath(g.filePath, ctx.workdir),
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
  const overlaySpecs =
    rawOverlaySpecs.length > 0 ? await rasterizeSvgOverlays(rawOverlaySpecs, ctx.workdir) : [];

  ensureParentDir(outPath);
  const graph = buildFfmpegFilterGraph({
    width: outSize.width,
    height: outSize.height,
    fps,
    sourceSize: { width: ctx.probe.width, height: ctx.probe.height },
    spans: hasCuts ? map.spans : undefined,
    redactions: resolvedRedactions,
    screenFocus: resolvedScreenFocus,
    overlays: overlaySpecs,
  });

  const filterPath = join(ctx.workdir, "agent-render-filter.txt");
  await writeFile(filterPath, graph.filterComplex, "utf8");

  const overlayInputArgs = graph.overlayInputs.flatMap((item) =>
    item.isGif
      ? ["-ignore_loop", "0", "-i", resolve(item.filePath)]
      : item.isVideo
        ? ["-i", resolve(item.filePath)]
        : ["-framerate", String(fps), "-i", resolve(item.filePath)],
  );

  const preset = process.env.OSSCLIP_FFMPEG_PRESET ?? "veryfast";
  const crf = process.env.OSSCLIP_FFMPEG_CRF ?? "20";
  const audioMapArgs = ctx.probe.hasAudio
    ? ["-map", graph.audioOutLabel === "[0:a]" ? "0:a" : graph.audioOutLabel, "-c:a", "aac", "-b:a", "192k"]
    : ["-an"];

  await run(tools.ffmpegPath, [
    "-v",
    "error",
    "-y",
    "-i",
    ctx.videoPath,
    ...overlayInputArgs,
    "-filter_complex_script",
    filterPath,
    "-map",
    graph.videoOutLabel,
    ...audioMapArgs,
    "-c:v",
    "libx264",
    "-preset",
    preset,
    "-crf",
    crf,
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
    graphicCount: overlaySpecs.length,
    cutCount: overrides.cuts.length,
  };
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

  const hasProduceOnlyOverrides =
    (overrides.addedScenes?.length ?? 0) > 0 ||
    overrides.frameStyle !== undefined ||
    (overrides.colorGrade !== undefined && overrides.colorGrade !== false) ||
    Object.keys(overrides.captions).length > 0 ||
    Object.keys(overrides.captionWordsHidden).length > 0;

  const needsFullProduce =
    opts.captions === true ||
    (opts.cleanup !== undefined && opts.cleanup !== "exact") ||
    opts.transcript !== undefined ||
    opts.redact === true ||
    hasProduceOnlyOverrides;

  if (!needsFullProduce) {
    return renderDirectFfmpeg(ctx, overrides, outPath);
  }

  // Route produce's human progress logs to stderr so stdout stays pure JSON when requested.
  const origLog = console.log;
  if (opts.quietStdout) {
    console.log = (...args: unknown[]) => {
      console.error(...args);
    };
  }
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
    if (opts.quietStdout) {
      console.log = origLog;
    }
  }
}
