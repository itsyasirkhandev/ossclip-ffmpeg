import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod/v4";
import {
  TimeMap,
  aiVisualRedactionsToRedactions,
  buildZoomPlan,
  captionWordsDiffer,
  detectRedactions,
  formatBloopSpan,
  formatClipTime,
  formatCutReport,
  formatRetakeGroup,
  formatUsageReport,
  loadConfig,
  measureFaceInWindows,
  mergeRedactions,
  mergeScreenFocus,
  planScreenTaste,
  resolveRedactions,
  resolveScreenFocus,
  SCREEN_TASTE_PROMPT_VERSION,
  type OcrFrameObservation,
  type ScreenFocusCue,
  type AiVisualRedaction,
  type Analysis,
  type AppliedRepair,
  type BeatsValidationIssue,
  type CaptionChoreography,
  type CaptionThemeId,
  type ClipWindow,
  type FaceBox,
  type FramingSegment,
  type LlmProvider,
  type NormalizePlan,
  type OverrideDoc,
  type Production,
  type ProductionOverlays,
  type Redaction,
  type RedactionStyle,
  type RetakeGroup,
  type Scene,
  type Segment,
  type SfxLevel,
  type SfxPlacement,
  type SfxValidationIssue,
  type Theme,
  type Transcript,
} from "@clipyk/core";
import { isInteractive } from "../interactive/tty";
import { StageAnimator } from "../ui/animation";
import { faceSubject, resolveJumpCuts } from "./editorial-resolvers";
import { formatRedactionStatus, shouldRunOcrScan } from "./flag-resolvers";
import {
  punchPlanFor,
  spanFaceCacheKey,
  spanFaceMask,
  spanFaceMaskFromFaces,
  spanFaceWindows,
} from "./render-signals";
import type { MediaTools, ProduceOptions } from "./types";

export interface AccountingReportInputs {
  cfg: ReturnType<typeof loadConfig>;
  graphicsLine: string | undefined;
  beatIssues: BeatsValidationIssue[];
  sfxLine: string | undefined;
  sfxAllIssues: SfxValidationIssue[];
  overlayLine: string | undefined;
  overlayWarnings: string[];
  logoFinderLine: string;
  cutCheckLines: string[];
  resolvedRedactionsCount: number;
  redactionsLine: string;
  provider: LlmProvider | null;
  producerStamp: Production["producer"];
}

export interface ProduceReportInputs extends AccountingReportInputs {
  production: Production;
  opts: ProduceOptions;
  clipWindow: ClipWindow | null;
  clipTargetSec: number | undefined;
  sourceDuration: number;
  bloops: Array<Parameters<typeof formatBloopSpan>[1]>;
  rawTranscript: Transcript;
  retakeGroups: RetakeGroup[];
  cutResult: { changed: boolean; reports: string[] };
  repairs: AppliedRepair[];
  groundingIssues: Array<{ component: string; sceneId: string; field: string; token: string }>;
}

async function scanOcrRedactions(args: {
  opts: ProduceOptions;
  tools: MediaTools;
  input: string;
  work: string;
  sourceProbe: Parameters<typeof detectRedactions>[2];
  redactStyle: RedactionStyle;
  compiledRedactPatterns: RegExp[];
  includeDefaults: boolean;
  includePii: boolean;
}): Promise<{ redactions: Redaction[]; frames: OcrFrameObservation[] }> {
  const keepRedactions = args.includeDefaults || args.includePii;
  const animTitle = keepRedactions ? "CREDENTIAL SCAN" : "SCREEN TASTE";
  const animSub = keepRedactions
    ? "Scanning source frames for credentials, PII & screen layout..."
    : "Scanning source frames for screen layout & focus targets...";
  const redactAnim = isInteractive()
    ? new StageAnimator(animTitle, animSub, "render").start()
    : null;
  try {
    const detectResult = await detectRedactions(args.tools, args.input, args.sourceProbe, {
      cacheDir: args.work,
      texts: args.opts.redactText,
      patterns: args.compiledRedactPatterns,
      includeDefaults: args.includeDefaults,
      includePii: args.includePii,
      style: args.redactStyle,
      createOcrWorker: args.opts.createOcrWorker,
    });
    if (detectResult.warning) console.log(`  ⚠ redactions: ${detectResult.warning}`);
    return {
      redactions: keepRedactions ? detectResult.redactions : [],
      frames: detectResult.frames ?? [],
    };
  } catch (err) {
    console.log(
      `  ⚠ redactions: OCR scan skipped (${String(err instanceof Error ? err.message : err)})`,
    );
    return { redactions: [], frames: [] };
  } finally {
    redactAnim?.stop();
  }
}

async function readTasteInstructions(path: string | undefined): Promise<string | undefined> {
  if (!path) return undefined;
  if (existsSync(path)) return readFile(path, "utf8");
  console.log(`  ⚠ screen-taste: instructions file not found: ${path}`);
  return undefined;
}

async function readTasteCache(
  cachePath: string,
  cacheSig: string,
): Promise<{ focusCues: ScreenFocusCue[]; piiRedactions: Redaction[] } | null> {
  if (!existsSync(cachePath)) return null;
  try {
    const cached = JSON.parse(await readFile(cachePath, "utf8")) as {
      sig?: string;
      focusCues?: ScreenFocusCue[];
      piiRedactions?: Redaction[];
    };
    if (
      cached.sig !== cacheSig ||
      !Array.isArray(cached.focusCues) ||
      !Array.isArray(cached.piiRedactions)
    ) {
      return null;
    }
    console.log(
      `▸ screen-taste (cached): ${cached.focusCues.length} focus cue(s), ${cached.piiRedactions.length} contextual PII blur(s)`,
    );
    return { focusCues: cached.focusCues, piiRedactions: cached.piiRedactions };
  } catch {
    return null;
  }
}

async function runScreenTastePass(args: {
  opts: ProduceOptions;
  work: string;
  provider: LlmProvider | null;
  transcript: Transcript;
  frames: readonly OcrFrameObservation[];
  sourceDuration: number;
  redactStyle: RedactionStyle;
}): Promise<{ focusCues: ScreenFocusCue[]; piiRedactions: Redaction[] }> {
  const empty = { focusCues: [], piiRedactions: [] };
  if (args.opts.screenTaste !== true) return empty;
  if (!args.provider) {
    console.log(
      "  ⚠ screen-taste: skipped (needs an LLM provider — pass --produce or configure an LLM)",
    );
    return empty;
  }
  if (args.frames.length === 0) {
    console.log("  ⚠ screen-taste: skipped (no OCR frames available)");
    return empty;
  }
  const instructions = await readTasteInstructions(args.opts.instructions);
  const cachePath = join(args.work, "screen-taste.json");
  const cacheSig = JSON.stringify({
    v: SCREEN_TASTE_PROMPT_VERSION,
    frames: args.frames.length,
    intent: args.opts.intent ?? "",
    instructions: instructions ?? "",
    style: args.redactStyle,
  });
  const hit = await readTasteCache(cachePath, cacheSig);
  if (hit) return hit;

  const res = await planScreenTaste({
    transcript: args.transcript,
    frames: args.frames,
    sourceDurationSec: args.sourceDuration,
    provider: args.provider,
    instructions,
    intent: args.opts.intent,
    redactionStyle: args.redactStyle,
  });
  await writeFile(
    cachePath,
    JSON.stringify(
      { sig: cacheSig, focusCues: res.focusCues, piiRedactions: res.piiRedactions },
      null,
      2,
    ),
  );
  console.log(
    `▸ screen-taste: ${res.focusCues.length} focus cue(s), ${res.piiRedactions.length} contextual PII blur(s) from ${res.digestFrames} keyframe(s)`,
  );
  return { focusCues: res.focusCues, piiRedactions: res.piiRedactions };
}

async function runRedactionDetection(args: {
  opts: ProduceOptions;
  tools: MediaTools;
  input: string;
  work: string;
  sourceProbe: Parameters<typeof detectRedactions>[2];
  redactEnabled: boolean;
  redactStyle: RedactionStyle;
  compiledRedactPatterns: RegExp[];
  overrideDoc: OverrideDoc;
  map: TimeMap;
  provider: LlmProvider | null;
  transcript: Transcript;
  sourceDuration: number;
  aiVisualRedactions?: readonly AiVisualRedaction[];
}) {
  const needsRedactionOcr = shouldRunOcrScan(args.redactEnabled, args.opts.redactPii);
  const needsTasteOcr = args.opts.screenTaste === true && args.provider !== null;
  const scanned =
    needsRedactionOcr || needsTasteOcr
      ? await scanOcrRedactions({
          ...args,
          includeDefaults: args.redactEnabled,
          includePii: args.opts.redactPii === true,
        })
      : { redactions: [], frames: [] };
  const taste = await runScreenTastePass({
    opts: args.opts,
    work: args.work,
    provider: args.provider,
    transcript: args.transcript,
    frames: scanned.frames,
    sourceDuration: args.sourceDuration,
    redactStyle: args.redactStyle,
  });
  const redactionsAllowed =
    args.redactEnabled || args.opts.redactPii === true || args.opts.screenTaste === true;
  const aiDirectorRedactions = redactionsAllowed
    ? aiVisualRedactionsToRedactions(args.aiVisualRedactions, args.transcript, args.redactStyle)
    : [];
  const autoRedactions = [...scanned.redactions, ...taste.piiRedactions, ...aiDirectorRedactions];
  const mergedRedactions = mergeRedactions(
    autoRedactions,
    args.overrideDoc.redactions,
    args.overrideDoc.hiddenRedactions,
  );
  const resolvedRedactions = resolveRedactions(mergedRedactions, args.map, args.redactStyle);
  const mergedFocus = mergeScreenFocus(
    taste.focusCues,
    args.overrideDoc.screenFocus ?? [],
    args.overrideDoc.hiddenScreenFocus ?? [],
  );
  const resolvedScreenFocus = resolveScreenFocus(mergedFocus, args.map);
  const redactionsLine = formatRedactionStatus({
    enabled: args.redactEnabled || args.opts.redactPii === true || taste.piiRedactions.length > 0,
    autoCount: autoRedactions.length,
    resolved: resolvedRedactions,
  });
  console.log(redactionsLine);
  return { autoRedactions, resolvedRedactions, resolvedScreenFocus, redactionsLine };
}

function buildRepairsReportSection(
  repairs: AppliedRepair[],
  groundingIssues: Array<{ component: string; sceneId: string; field: string; token: string }>,
): string {
  let out = "";
  const landed = repairs.filter((r) => r.applied);
  if (landed.length > 0) {
    out +=
      "\ntranscript repairs (mishearings corrected before captions — FINDINGS §17/§21):\n" +
      landed.map((r) => `  "${r.heard}" → "${r.correction}"`).join("\n") +
      "\n";
  }
  const refused = repairs.filter((r) => !r.applied);
  if (refused.length > 0) {
    out +=
      "\nrepairs refused (proposed but not a mishearing):\n" +
      refused.map((r) => `  "${r.heard}" → "${r.correction}": ${r.rejected}`).join("\n") +
      "\n";
  }
  if (groundingIssues.length > 0) {
    out +=
      "\ngrounding warnings (labels the take never says — FINDINGS §14):\n" +
      groundingIssues
        .map((g) => `  ${g.component} ${g.sceneId} ${g.field}: "${g.token}"`)
        .join("\n") +
      "\n";
  }
  return out;
}

function buildUsageReportSection(
  args: Pick<AccountingReportInputs, "provider" | "cfg" | "producerStamp">,
): string {
  if (!args.provider) return "";
  let out = formatUsageReport(args.provider.usage, args.cfg.pricing);
  if (args.provider.usage.length === 0 && args.producerStamp) {
    const models =
      args.producerStamp.models.length > 0 ? ` (${args.producerStamp.models.join(", ")})` : "";
    out += `\nllm: no calls this run — planned by ${args.producerStamp.provider}${models}, reused from the workdir cache\n`;
  }
  return out;
}

function buildAccountingReportSections(args: AccountingReportInputs): string {
  let out = "";
  if (args.graphicsLine) {
    out +=
      `\n${args.graphicsLine} (FINDINGS §118)\n` +
      args.beatIssues
        .filter((i) => !i.issue.startsWith("graphics:"))
        .map((i) => `  ⚠ moment ${i.moment}: ${i.issue}\n`)
        .join("");
  }
  if (args.sfxLine) {
    out +=
      `\n${args.sfxLine}\n` +
      args.sfxAllIssues.map((i) => `  ⚠ placement ${i.placement}: ${i.issue}\n`).join("");
  }
  if (args.overlayLine) {
    out += `\n${args.overlayLine}\n` + args.overlayWarnings.map((w) => `  ⚠ ${w}\n`).join("");
  }
  out += `\n${args.logoFinderLine}\n`;
  if (args.cutCheckLines.length > 0) out += `\n${args.cutCheckLines.join("\n")}\n`;
  if (args.resolvedRedactionsCount > 0) {
    out += `\n${args.redactionsLine.replace(/^▸\s*/, "")}\n`;
  }
  out += buildUsageReportSection(args);
  return out;
}

function buildProduceReportText(args: ProduceReportInputs): string {
  const {
    production,
    opts,
    clipWindow,
    clipTargetSec,
    sourceDuration,
    bloops,
    rawTranscript,
    retakeGroups,
    cutResult,
  } = args;
  let report = formatCutReport(production);
  if (clipWindow && clipTargetSec !== undefined) {
    const dur = clipWindow.endSec - clipWindow.startSec;
    report +=
      `\nclip window (--clip ${clipTargetSec}):\n` +
      `  ${formatClipTime(clipWindow.startSec)}–${formatClipTime(clipWindow.endSec)} of ` +
      `${formatClipTime(sourceDuration)} (${dur.toFixed(1)}s selected, ` +
      `${((dur / sourceDuration) * 100).toFixed(0)}% of the take)\n` +
      `  reason: ${clipWindow.reason}\n`;
  }
  if (bloops.length > 0) {
    report +=
      `\nbloopers cut (you said "${opts.blooperMarker}" — FINDINGS §122):\n` +
      bloops.map((b) => `  ${formatBloopSpan(rawTranscript, b)}`).join("\n") +
      "\n";
  }
  if (retakeGroups.length > 0) {
    report +=
      "\nretakes collapsed (runs with --blooper-marker — FINDINGS §128):\n" +
      retakeGroups.map((g) => formatRetakeGroup(rawTranscript, g)).join("\n") +
      "\n";
  }
  if (cutResult.changed && cutResult.reports.length > 0) {
    report +=
      "\noverrides re-anchored by your cut (nothing moved silently):\n" +
      cutResult.reports.map((r) => `  ${r}`).join("\n") +
      "\n";
  }
  report += buildRepairsReportSection(args.repairs, args.groundingIssues);
  report += buildAccountingReportSections(args);
  report +=
    "\nnote: the cut, captions and graphics are AI-generated — review the output before publishing.\n";
  return report;
}

async function measureSpanFacesCached(args: {
  tools: MediaTools;
  input: string;
  work: string;
  hash: string;
  map: TimeMap;
}): Promise<boolean[] | null> {
  const spanFaceCache = join(
    args.work,
    `face-spans-${spanFaceCacheKey(args.map.spans, args.hash)}.json`,
  );
  if (existsSync(spanFaceCache)) {
    return z
      .array(z.boolean())
      .length(args.map.spans.length)
      .parse(JSON.parse(await readFile(spanFaceCache, "utf8")));
  }
  const maskAnim = isInteractive()
    ? new StageAnimator(
        "SUBJECT TRACKING",
        `Measuring who the subject is across ${args.map.spans.length} kept spans...`,
        "render",
      ).start()
    : null;
  try {
    const spanFaces = await measureFaceInWindows(
      args.tools,
      args.input,
      spanFaceWindows(args.map.spans),
      { workDir: args.work },
    );
    const measured = spanFaceMaskFromFaces(spanFaces);
    await writeFile(spanFaceCache, JSON.stringify(measured));
    return measured;
  } catch (err) {
    console.log(
      `  ⚠ per-span face measurement failed (${err instanceof Error ? err.message : String(err)})` +
        " — every span shares the whole-take verdict this run",
    );
    return null;
  } finally {
    maskAnim?.stop();
  }
}

async function resolveSpanFaceMask(args: {
  opts: ProduceOptions;
  tools: MediaTools;
  input: string;
  work: string;
  hash: string;
  map: TimeMap;
  framingTimeline: FramingSegment[] | null;
  globalSubject: "face" | "screen";
}): Promise<boolean[]> {
  if (args.framingTimeline)
    return spanFaceMask(args.map.spans, args.framingTimeline, args.globalSubject);
  if (!args.opts.subjectTracking) return spanFaceMask(args.map.spans, null, args.globalSubject);
  const measured = await measureSpanFacesCached(args);
  if (measured) {
    const faceSpans = measured.filter(Boolean).length;
    console.log(
      `▸ subject per span (measured): ${faceSpans} face-only, ${measured.length - faceSpans} screen`,
    );
  }
  return measured ?? spanFaceMask(args.map.spans, null, args.globalSubject);
}

export async function runRedactionReportAndMotionStage(
  args: Omit<ProduceReportInputs, "production" | "resolvedRedactionsCount" | "redactionsLine"> & {
    tools: MediaTools;
    originalInput: string;
    input: string;
    work: string;
    hash: string;
    audioPath: string;
    sourceProbe: Production["source"]["probe"];
    faceBox: FaceBox | null;
    redactEnabled: boolean;
    redactStyle: RedactionStyle;
    compiledRedactPatterns: RegExp[];
    overrideDoc: OverrideDoc;
    map: TimeMap;
    transcript: Transcript;
    analysis: Analysis;
    cutlist: Segment[];
    cutlistProposed: Segment[];
    scenes: Scene[];
    sfxPlan: { level: SfxLevel; placements: SfxPlacement[] } | undefined;
    overlayPlan: ProductionOverlays | undefined;
    theme: Theme;
    captionTheme: CaptionThemeId;
    captionChoreography?: CaptionChoreography;
    output: { width: number; height: number };
    framingPlan: NormalizePlan | null;
    aiVisualRedactions?: readonly AiVisualRedaction[];
  },
) {
  const { opts, tools, work, map, framingPlan, faceBox } = args;
  const { autoRedactions, resolvedRedactions, resolvedScreenFocus, redactionsLine } =
    await runRedactionDetection({
      opts,
      tools,
      input: args.input,
      work,
      sourceProbe: args.sourceProbe,
      redactEnabled: args.redactEnabled,
      redactStyle: args.redactStyle,
      compiledRedactPatterns: args.compiledRedactPatterns,
      overrideDoc: args.overrideDoc,
      map,
      provider: args.provider,
      transcript: args.transcript,
      sourceDuration: args.sourceDuration,
      aiVisualRedactions: args.aiVisualRedactions,
    });

  const production: Production = {
    version: 1,
    source: {
      path: args.originalInput,
      probe: args.sourceProbe,
      audioPath: args.audioPath,
      face: faceBox,
    },
    cleanup: opts.cleanup,
    intent: opts.intent,
    transcript: args.rawTranscript,
    repairs: args.repairs.length > 0 ? args.repairs : undefined,
    ...(captionWordsDiffer(args.rawTranscript.words, args.transcript.words)
      ? { captionWords: args.transcript.words }
      : {}),
    analysis: args.analysis,
    cutlist: args.cutlist,
    cutlistProposed: args.cutlistProposed,
    ...(args.clipWindow && args.clipTargetSec !== undefined
      ? { clip: { targetSec: args.clipTargetSec, ...args.clipWindow } }
      : {}),
    scenes: args.scenes.length > 0 ? args.scenes : undefined,
    sfx: args.sfxPlan,
    overlays: args.overlayPlan,
    producer: args.producerStamp,
    ...(autoRedactions.length > 0 ? { redactions: autoRedactions } : {}),
    theme: args.theme,
    ...(args.captionTheme !== "default" ? { captionTheme: args.captionTheme } : {}),
    ...(args.captionChoreography ? { captionChoreography: args.captionChoreography } : {}),
    render: { width: args.output.width, height: args.output.height, fps: 30 },
  };
  await writeFile(join(work, "production.json"), JSON.stringify(production, null, 2));

  const report = buildProduceReportText({
    ...args,
    production,
    resolvedRedactionsCount: resolvedRedactions.length,
    redactionsLine,
  });
  await writeFile(join(work, "report.txt"), report);
  console.log("");
  console.log(report);
  console.log("");

  const acceptedFramingPlan = framingPlan?.ok ? framingPlan : null;
  const framingTimeline: FramingSegment[] | null =
    acceptedFramingPlan && opts.sourceFit !== "contain"
      ? acceptedFramingPlan.segments.map((seg, i): FramingSegment => ({
          startSec: seg.startSec,
          endSec: seg.endSec,
          window: seg.window,
          subject: acceptedFramingPlan.subject[i] ?? "screen",
          bias: acceptedFramingPlan.bias[i] ?? { x: 0.5, y: 0.5 },
        }))
      : null;
  const jumpCutsMode = resolveJumpCuts(opts.jumpCuts);
  const globalSubject = faceSubject(faceBox);
  const spanIsFaceOnly = await resolveSpanFaceMask({
    opts,
    tools,
    input: args.input,
    work,
    hash: args.hash,
    map,
    framingTimeline,
    globalSubject,
  });
  const punch = punchPlanFor(map.spans, jumpCutsMode, spanIsFaceOnly);
  const zoomOff = opts.zoom === false;
  const zoom = buildZoomPlan(map.outputDuration, {
    clipStarts: map.spans.map((sp) => sp.outIn),
    allowedClips: spanIsFaceOnly,
  });
  console.log(
    zoomOff
      ? "▸ zoom: off (--no-zoom) — static camera; jump cuts land unconcealed"
      : `▸ zoom: ${zoom.zoomedClips} clip(s) zoomed, ${zoom.staticClips} static ` +
          `(screen subject), ${zoom.rampSec}s push then hold (${zoom.segments.length} segments)`,
  );

  return {
    resolvedRedactions,
    resolvedScreenFocus,
    production,
    acceptedFramingPlan,
    framingTimeline,
    jumpCutsMode,
    globalSubject,
    punch,
    zoomOff,
    zoom,
  };
}
