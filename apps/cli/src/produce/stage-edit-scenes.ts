import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import {
  MAX_MEAN_AREA_DISCARD,
  MAX_NORMALIZE_UPSCALE,
  OverrideDocSchema,
  TimeMap,
  applyCleanupChoices,
  applyUserCuts,
  checkGrounding,
  dismissedRemovals,
  emptyOverrideDoc,
  isAddedKey,
  landscapeLayout,
  mapFromKeptSpans,
  measureFace,
  rejectCtaKeyword,
  scanSourceText,
  vetoedRemovals,
  type ContentRect,
  type KeptSpan,
  type NormalizePlan,
  type OverrideDoc,
  type Scene,
  type Segment,
  type Transcript,
} from "@clipyk/core";
import { routeAroundSourceText } from "@clipyk/scenes/geometry";
import { SIDE_IMAGE_SUBDIR } from "../paths";
import { isInteractive } from "../interactive/tty";
import { StageAnimator } from "../ui/animation";
import { cleanupChoicesLine, coverKeepFraction } from "./editorial-resolvers";
import {
  filesIdentical,
  isRemoteScreenshotSrc,
  isSafeScreenshotSrc,
  planRenderPublicDir,
  planScreenshotSrcCopy,
  sideImageDestRel,
} from "./fs-helpers";
import type { MediaTools, ProduceOptions } from "./types";

async function readPriorTimeMap(work: string): Promise<TimeMap | null> {
  const priorRenderProps = join(work, "render-props.json");
  if (!existsSync(priorRenderProps)) return null;
  try {
    const prev = JSON.parse(await readFile(priorRenderProps, "utf8")) as { spans?: KeptSpan[] };
    return prev.spans ? mapFromKeptSpans(prev.spans) : null;
  } catch {
    return null;
  }
}

function backfillSplitSources(
  overrideDoc: OverrideDoc,
  map: TimeMap,
  priorMap: TimeMap | null,
): { overrideDoc: OverrideDoc; splitSrcResolved: boolean } {
  if (priorMap === null) return { overrideDoc, splitSrcResolved: false };
  let splitSrcResolved = false;
  const withSrc = overrideDoc.splits.map((sp) => {
    if (sp.src !== undefined || sp.at === undefined) return sp;
    splitSrcResolved = true;
    return { ...sp, src: Math.round(map.toSource(sp.at) * 1000) / 1000 };
  });
  if (!splitSrcResolved) return { overrideDoc, splitSrcResolved: false };
  console.log(
    `▸ anchored ${withSrc.filter((sp) => sp.src !== undefined).length} split(s) to source time`,
  );
  return { overrideDoc: { ...overrideDoc, splits: withSrc }, splitSrcResolved: true };
}

export async function loadOverrideDoc(
  overridesPath: string,
  initialOverrideDoc?: OverrideDoc,
): Promise<OverrideDoc> {
  if (initialOverrideDoc) return initialOverrideDoc;
  if (!existsSync(overridesPath)) return emptyOverrideDoc();
  const parsed = OverrideDocSchema.safeParse(JSON.parse(await readFile(overridesPath, "utf8")));
  if (!parsed.success) throw new Error(`${overridesPath} is not valid: ${parsed.error.message}`);
  return parsed.data;
}

function applyLoggedCleanupChoices(
  cutlist: Segment[],
  map: TimeMap,
  cleanup: OverrideDoc["cleanup"],
) {
  const cleanupVetoed = vetoedRemovals(cutlist, cleanup);
  const cleanupDismissed = dismissedRemovals(cutlist, cleanup);
  if (cleanupVetoed.length === 0 && cleanupDismissed.length === 0) {
    return { cutlist, map, cleanupVetoed, cleanupDismissed };
  }
  const nextCutlist = applyCleanupChoices(cutlist, cleanup);
  const nextMap = new TimeMap(nextCutlist);
  if (cleanupVetoed.length > 0)
    console.log(cleanupChoicesLine(cleanupVetoed, nextMap.outputDuration));
  if (cleanupDismissed.length > 0) {
    const sec = cleanupDismissed.reduce((sum, seg) => sum + (seg.srcOut - seg.srcIn), 0);
    console.log(
      `▸ dismissed ${cleanupDismissed.length} marker(s) — ${sec.toFixed(1)}s kept as footage`,
    );
  }
  return { cutlist: nextCutlist, map: nextMap, cleanupVetoed, cleanupDismissed };
}

export async function loadOverridesAndApplyCuts(args: {
  work: string;
  cutlist: Segment[];
  map: TimeMap;
  initialOverrideDoc?: OverrideDoc;
}) {
  const { work } = args;
  const overridesPath = join(work, "overrides.json");
  let overrideDoc = await loadOverrideDoc(overridesPath, args.initialOverrideDoc);

  const cutlistProposed = args.cutlist;
  const cleaned = applyLoggedCleanupChoices(args.cutlist, args.map, overrideDoc.cleanup);
  const priorMap = await readPriorTimeMap(work);
  const cutResult = applyUserCuts(overrideDoc, cleaned.cutlist, cleaned.map, priorMap);
  const { cutlist, map } = cutResult;
  const backfilled = backfillSplitSources(cutResult.doc, map, priorMap);
  overrideDoc = backfilled.overrideDoc;

  if (overrideDoc.cuts.length > 0) {
    console.log(
      `▸ ${overrideDoc.cuts.length} user cut(s) removed ${cutResult.removedSec.toFixed(1)}s ` +
        `of output (${map.outputDuration.toFixed(1)}s remaining)`,
    );
  }
  for (const r of cutResult.reports) console.log(`  ⚠ ${r}`);

  return {
    overridesPath,
    overrideDoc,
    cutlistProposed,
    cleanupVetoed: cleaned.cleanupVetoed,
    cleanupDismissed: cleaned.cleanupDismissed,
    cutResult,
    splitSrcResolved: backfilled.splitSrcResolved,
    cutlist,
    map,
  };
}

function formatFaceStatusLine(
  faceBox: Awaited<ReturnType<typeof measureFace>>,
  faceSamples: number,
  sourceFit: ProduceOptions["sourceFit"],
): string {
  if (faceBox) {
    const rotated = faceBox.framesRotated
      ? `, ${faceBox.framesRotated} recovered by tilt sweep`
      : "";
    return (
      `▸ face at ${(faceBox.centerYFrac * 100).toFixed(0)}% down the frame, ` +
      `${(faceBox.sizeFrac * 100).toFixed(0)}% tall (${faceBox.framesDetected}/${faceBox.framesSampled} frames${rotated})`
    );
  }
  if (sourceFit === "contain") {
    return `▸ no face detected in ${faceSamples} sampled frames (showing full frame via --source-fit contain)`;
  }
  return (
    `▸ no face detected in ${faceSamples} sampled frames — using the ASSUMED framing; ` +
    "the crop may be wrong, check the output"
  );
}

function logFramingPlanStatus(
  framingPlan: NormalizePlan | null,
  contentTimelineLength: number,
): boolean {
  if (!framingPlan) return false;
  if (framingPlan.ok) {
    console.log(
      `▸ framing: ${framingPlan.segments.length} windows rendered from props (no re-encode)`,
    );
    return false;
  }
  const why = [
    ...(framingPlan.coverUpscale > MAX_NORMALIZE_UPSCALE
      ? [`would upscale ×${framingPlan.coverUpscale.toFixed(2)} > ${MAX_NORMALIZE_UPSCALE}`]
      : []),
    ...(framingPlan.areaDiscardWeighted > MAX_MEAN_AREA_DISCARD
      ? [`would discard ${(framingPlan.areaDiscardWeighted * 100).toFixed(0)}% of the picture`]
      : []),
  ];
  console.log(
    `  ⚠ strip too small to unify (${
      why.length > 0 ? why.join("; ") : "a screen segment would lose its content"
    }) — letterboxed stretches render FITTED at natural size; ` +
      `framing will visibly change at ${contentTimelineLength - 1} boundaries`,
  );
  return true;
}

export async function measureFaceAndRouteText(args: {
  opts: ProduceOptions;
  tools: MediaTools;
  input: string;
  work: string;
  sourceProbe: { width: number; height: number; duration: number };
  detection: { uniform: ContentRect | null; timeline: readonly unknown[] };
  cropVf: string | undefined;
  framingPlan: NormalizePlan | null;
  frame: { width: number; height: number };
  landscape: boolean;
  map: TimeMap;
  assembled: Parameters<typeof routeAroundSourceText>[0];
}) {
  const {
    opts,
    tools,
    input,
    work,
    sourceProbe,
    detection,
    cropVf,
    framingPlan,
    frame,
    landscape,
    map,
    assembled,
  } = args;
  const fitFallback = logFramingPlanStatus(framingPlan, detection.timeline.length);
  const contentRect: ContentRect = detection.uniform ?? {
    x: 0,
    y: 0,
    w: sourceProbe.width,
    h: sourceProbe.height,
    full: true,
  };
  const content = { width: contentRect.w, height: contentRect.h };
  const mezzanineWillBuild = opts.mezzanine;

  const faceSamples = 9;
  const faceSampleAnim = isInteractive()
    ? new StageAnimator(
        "FACE POSITIONING",
        `Sampling ${faceSamples} frames for speaker eye-line & crop framing...`,
        "render",
      ).start()
    : null;
  const faceBox = await measureFace(tools, input, sourceProbe.duration, {
    cacheDir: work,
    cropVf,
    samples: faceSamples,
  });
  if (faceSampleAnim) faceSampleAnim.stop();
  console.log(formatFaceStatusLine(faceBox, faceSamples, opts.sourceFit));

  const coverKeep = coverKeepFraction(content, frame);
  if (opts.sourceFit !== "contain" && coverKeep && coverKeep.kept < 0.95) {
    console.log(
      `▸ source is ${(content.width / content.height).toFixed(2)}:1 — a full-frame crop keeps ` +
        `${(coverKeep.kept * 100).toFixed(0)}% of its ${coverKeep.axis}. ` +
        "Use --source-fit contain to show the whole frame instead.",
    );
  }

  const sourceText = opts.sourceIsEdited
    ? await scanSourceText(tools, input, sourceProbe.duration, {
        cacheDir: work,
        assumeEdited: true,
        cropVf,
      })
    : { regions: [], assumed: false, framesSampled: 0 };
  if (sourceText.regions.length > 0) {
    console.log(
      sourceText.assumed
        ? "▸ --source-is-edited: assuming burned-in text in the title and caption bands"
        : `▸ source already has on-screen text in ${sourceText.regions.length} band(s) (${sourceText.framesSampled} frames sampled)`,
    );
  }
  const textRegions = sourceText.regions.flatMap((r) => {
    if (!Number.isFinite(r.endSec)) return [{ ...r, startSec: 0, endSec: map.outputDuration }];
    const startSec = map.toOutputClamped(r.startSec);
    const endSec = map.toOutputClamped(r.endSec);
    return endSec > startSec ? [{ ...r, startSec, endSec }] : [];
  });
  const routed = routeAroundSourceText(assembled, textRegions, frame);
  logRoutedScenes(routed, landscape);
  return {
    fitFallback,
    contentRect,
    content,
    mezzanineWillBuild,
    faceBox,
    sourceText,
    textRegions,
    routed,
  };
}

function logRoutedScenes(
  routed: ReturnType<typeof routeAroundSourceText>,
  landscape: boolean,
): void {
  for (const r of routed.relayouts)
    console.log(`  ▸ scene ${r.id}: ${r.from} → ${r.to} (source text in the way)`);
  for (const m of routed.moved) {
    console.log(
      `  ▸ scene ${m.id}: graphic moved into the free band at ` +
        `${(m.y * 100).toFixed(0)}-${((m.y + m.h) * 100).toFixed(0)}%`,
    );
  }
  for (const o of routed.overlaid) {
    console.log(
      `  ▸ scene ${o.id}: ${o.from} → ${o.to} (no room clear of the video — moved to ${o.to})`,
    );
  }
  for (const s of routed.skipped) console.log(`  ⚠ scene ${s.id} skipped: ${s.reason}`);
  if (!landscape) return;
  for (const c of routed.cues) {
    const want = landscapeLayout(c.layout);
    if (want === c.layout) continue;
    console.log(`  ▸ ${c.id}: ${c.layout} → ${want} (landscape; source-text routing had moved it)`);
    c.layout = want;
  }
}

function stripInvalidCtaKeywords(
  holders: Array<{ id: string; props?: Record<string, unknown> }>,
): Array<{ sceneId: string; keyword: string; reason: string }> {
  const ctaRejections: Array<{ sceneId: string; keyword: string; reason: string }> = [];
  for (const holder of holders) {
    const kw = holder.props?.keyword;
    if (typeof kw !== "string" || kw.length === 0) continue;
    const reason = rejectCtaKeyword(kw);
    if (!reason) continue;
    delete (holder.props as Record<string, unknown>).keyword;
    ctaRejections.push({ sceneId: holder.id, keyword: kw, reason });
  }
  for (const r of new Map(ctaRejections.map((x) => [x.keyword, x])).values()) {
    console.log(`  ⚠ CTA keyword dropped — ${r.reason}`);
  }
  return ctaRejections;
}

function logScreenshotResults(
  srcRejections: Array<{
    sceneId: string;
    src: string;
    reason: "unsafe" | "not-found" | "conflict";
  }>,
  srcCopies: Array<{ src: string; from: string; destRel: string }>,
  isFolder: boolean,
): void {
  const reasons = {
    unsafe: "names a path, not a bare filename — refusing to let it drive a file lookup",
    "not-found": `not found in the workdir or ${isFolder ? "the source folder" : "beside the source video"}`,
  };
  for (const r of new Map(srcRejections.map((x) => [x.src, x])).values()) {
    const why =
      r.reason === "conflict"
        ? `a DIFFERENT file already answers to "${basename(r.src)}" in ${SIDE_IMAGE_SUBDIR}/`
        : reasons[r.reason];
    console.log(`  ⚠ image "${r.src}" ${why} — rendering the frame as a placeholder instead`);
  }
  for (const c of new Map(srcCopies.map((x) => [x.src, x])).values()) {
    console.log(`  ▸ image "${c.src}" copied into ${c.destRel} (found in ${c.from})`);
  }
}

export function validateSceneCopyAndAssets(args: {
  scenes: Scene[];
  graphicCues: Array<{ id: string; props?: Record<string, unknown> }>;
  overrideDoc: OverrideDoc;
  transcript: Transcript;
  speaker: string | undefined;
  isFolder: boolean;
  work: string;
  originalInput: string;
  input: string;
  mezzanineWillBuild: boolean;
}) {
  const {
    scenes,
    graphicCues,
    overrideDoc,
    transcript,
    speaker,
    isFolder,
    work,
    originalInput,
    input,
    mezzanineWillBuild,
  } = args;
  const scenesAsRendered = scenes
    .filter((sc) => !isAddedKey(sc.id))
    .map((sc) => {
      const edit = overrideDoc.scenes[sc.id]?.props;
      return edit && Object.keys(edit).length > 0
        ? { ...sc, overrides: { ...sc.overrides, ...edit } }
        : sc;
    });
  const groundingIssues = checkGrounding(scenesAsRendered, transcript, speaker);
  for (const g of groundingIssues) {
    console.log(
      `  ⚠ grounding: ${g.component} ${g.sceneId} ${g.field} "${g.token}" — not in the take`,
    );
  }

  const holders = [...scenes, ...graphicCues];
  const ctaRejections = stripInvalidCtaKeywords(holders);
  const renderPublicDirPath = planRenderPublicDir({
    input,
    inputIsAnalysisInput: true,
    mezzanineWillBuild,
    work,
  });
  const sideDirs = isFolder ? [work, originalInput] : [work, dirname(input)];
  const srcRejections: Array<{
    sceneId: string;
    src: string;
    reason: "unsafe" | "not-found" | "conflict";
  }> = [];
  const srcCopies: Array<{ src: string; from: string; destRel: string }> = [];
  for (const holder of holders) {
    resolveHolderScreenshotSrc(holder, sideDirs, renderPublicDirPath, srcRejections, srcCopies);
    resolveHolderTechBadgeLogo(holder, sideDirs, renderPublicDirPath, srcRejections, srcCopies);
  }
  logScreenshotResults(srcRejections, srcCopies, isFolder);
  return { groundingIssues, ctaRejections, srcRejections, renderPublicDirPath };
}

function copySideScreenshotIfNeeded(
  src: string,
  foundDir: string,
  renderPublicDirPath: string,
  srcCopies: Array<{ src: string; from: string; destRel: string }>,
): string | null {
  const destRel = sideImageDestRel(src);
  const destAbs = join(renderPublicDirPath, destRel);
  const sourceAbs = join(foundDir, src);
  const destExists = existsSync(destAbs);
  const plan = planScreenshotSrcCopy({
    exists: destExists,
    identical: destExists && filesIdentical(sourceAbs, destAbs),
  });
  if (plan === "conflict") return null;
  if (plan === "copy") {
    mkdirSync(dirname(destAbs), { recursive: true });
    copyFileSync(sourceAbs, destAbs);
    srcCopies.push({ src, from: foundDir, destRel });
  }
  return destRel;
}

function dropInvalidScreenshotSrc(
  holder: { id: string; props?: Record<string, unknown> },
  src: string,
  reason: "unsafe" | "not-found" | "conflict",
  srcRejections: Array<{
    sceneId: string;
    src: string;
    reason: "unsafe" | "not-found" | "conflict";
  }>,
): void {
  delete (holder.props as Record<string, unknown>).src;
  srcRejections.push({ sceneId: holder.id, src, reason });
}

function localScreenshotSrc(holder: { props?: Record<string, unknown> }): string | null {
  const src = holder.props?.src;
  if (typeof src !== "string" || src.length === 0 || isRemoteScreenshotSrc(src)) return null;
  return src;
}

function resolveHolderScreenshotSrc(
  holder: { id: string; props?: Record<string, unknown> },
  sideDirs: string[],
  renderPublicDirPath: string,
  srcRejections: Array<{
    sceneId: string;
    src: string;
    reason: "unsafe" | "not-found" | "conflict";
  }>,
  srcCopies: Array<{ src: string; from: string; destRel: string }>,
): void {
  const src = localScreenshotSrc(holder);
  if (src === null) return;
  if (!isSafeScreenshotSrc(src)) {
    dropInvalidScreenshotSrc(holder, src, "unsafe", srcRejections);
    return;
  }
  const foundDir = sideDirs.find((dir) => existsSync(join(dir, src)));
  if (!foundDir) {
    dropInvalidScreenshotSrc(holder, src, "not-found", srcRejections);
    return;
  }
  if (foundDir === renderPublicDirPath) return;
  const destRel = copySideScreenshotIfNeeded(src, foundDir, renderPublicDirPath, srcCopies);
  if (destRel === null) {
    dropInvalidScreenshotSrc(holder, src, "conflict", srcRejections);
    return;
  }
  (holder.props as Record<string, unknown>).src = destRel;
}

function resolveHolderTechBadgeLogo(
  holder: { id: string; component?: string; props?: Record<string, unknown> },
  sideDirs: string[],
  renderPublicDirPath: string,
  srcRejections: Array<{
    sceneId: string;
    src: string;
    reason: "unsafe" | "not-found" | "conflict";
  }>,
  srcCopies: Array<{ src: string; from: string; destRel: string }>,
): void {
  if (holder.component !== "TechBadge") return;
  const raw = holder.props?.logoUrl;
  if (typeof raw !== "string") return;
  const logoUrl = raw.trim();
  if (
    !logoUrl ||
    logoUrl.startsWith("data:") ||
    logoUrl.startsWith("/api/library/file") ||
    isRemoteScreenshotSrc(logoUrl)
  ) {
    return;
  }
  if (logoUrl.startsWith("/")) {
    if (!existsSync(logoUrl)) {
      console.log(
        `  ⚠ TechBadge ${holder.id}: logoUrl "${logoUrl}" not found — falling back to icon`,
      );
      delete (holder.props as Record<string, unknown>).logoUrl;
      srcRejections.push({ sceneId: holder.id, src: logoUrl, reason: "not-found" });
    }
    return;
  }
  if (!isSafeScreenshotSrc(logoUrl)) {
    console.log(
      `  ⚠ TechBadge ${holder.id}: logoUrl "${logoUrl}" is not a safe relative filename — falling back to icon`,
    );
    delete (holder.props as Record<string, unknown>).logoUrl;
    srcRejections.push({ sceneId: holder.id, src: logoUrl, reason: "unsafe" });
    return;
  }
  if (logoUrl.includes("/")) {
    const destAbs = join(renderPublicDirPath, logoUrl);
    if (!existsSync(destAbs)) {
      console.log(
        `  ⚠ TechBadge ${holder.id}: logoUrl "${logoUrl}" not found in workdir — falling back to icon`,
      );
      delete (holder.props as Record<string, unknown>).logoUrl;
      srcRejections.push({ sceneId: holder.id, src: logoUrl, reason: "not-found" });
    }
    return;
  }
  const foundDir = sideDirs.find((dir) => existsSync(join(dir, logoUrl)));
  if (!foundDir) {
    console.log(
      `  ⚠ TechBadge ${holder.id}: logoUrl "${logoUrl}" not found beside input video — falling back to icon`,
    );
    delete (holder.props as Record<string, unknown>).logoUrl;
    srcRejections.push({ sceneId: holder.id, src: logoUrl, reason: "not-found" });
    return;
  }
  const destRel = copySideScreenshotIfNeeded(logoUrl, foundDir, renderPublicDirPath, srcCopies);
  if (destRel === null) {
    console.log(
      `  ⚠ TechBadge ${holder.id}: logoUrl "${logoUrl}" conflicts with an existing file in side-images/ — falling back to icon`,
    );
    delete (holder.props as Record<string, unknown>).logoUrl;
    srcRejections.push({ sceneId: holder.id, src: logoUrl, reason: "conflict" });
    return;
  }
  (holder.props as Record<string, unknown>).logoUrl = destRel;
}
