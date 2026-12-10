import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import {
  CONFIG_DIR,
  COVER_IN_VIDEO_CAP_SEC,
  COVER_IN_VIDEO_FLOOR_SEC,
  NASTALIQ_FONT_NAME,
  NASTALIQ_FONT_REL,
  ZOOM_MAX_SCALE,
  assessCueFraming,
  bakeCube,
  captionsNeedNastaliq,
  coverInVideoWindow,
  gradeToSvgFilterSpec,
  loadConfig,
  lutHash,
  makeMezzanine,
  mezzanineFileName,
  mezzanineScale,
  nastaliqFontFile,
  parseCubeLut,
  readCoverProvenance,
  resolveGradeToLook,
  scaleContentTimeline,
  scaleFramingWindows,
  wallpaperFile,
  wallpaperIndex,
  type AudioEnhancePreset,
  type CaptionChoreography,
  type CaptionLine,
  type CaptionThemeId,
  type ClipWindow,
  type ContentRect,
  type FaceBox,
  type ZoomRegion,
  type FramingSegment,
  type LlmEffort,
  type LlmProvider,
  type NormalizePlan,
  type OverrideDoc,
  type OverlayCue,
  type Production,
  type ProviderName,
  type ResolvedRedaction,
  type ResolvedScreenFocus,
  type SfxCue,
  type SfxLevel,
  type SvgGradeFilterSpec,
  type Theme,
  type TimeMap,
} from "@ossclip/core";
import { DEFAULT_FACE, layoutSlots } from "@ossclip/scenes/geometry";
import { recordRecentProject, resolveEditorPageDir } from "../edit";
import { SIDE_IMAGE_SUBDIR } from "../paths";
import { portraitOverridePath, resolvePortrait } from "../portrait-override";
import { recordedProduceArgs } from "../replay-argv";
import { isInteractive } from "../interactive/tty";
import { StageAnimator } from "../ui/animation";
import { maybeRenderCoverImage, type CoverRenderStageArgs } from "./stage-post";
import { faceSubject, resolveCaptionsHidden } from "./editorial-resolvers";
import {
  coverInVideoCandidates,
  coverInVideoFileName,
  frameWallpaperSource,
  resolveCoverInVideo,
  resolveProductionColorGrade,
  resolveYoutube,
} from "./flag-resolvers";
import {
  PRIMARY_VIDEO_SLOT_AREA,
  copyIfChanged,
  isRemoteScreenshotSrc,
  linkRenderSource,
} from "./fs-helpers";
import { buildFaceRenderProp, buildOptionalFeatureProps, buildOptionalVisualProps } from "./stage-render-props";
import type { MediaTools, ProduceOptions } from "./types";


function logPerSceneFraming(
  framingPlan: NormalizePlan | null,
  map: TimeMap,
  graphicCues: Array<{ id: string; layout: Parameters<typeof layoutSlots>[0]; startSec: number; endSec: number }>,
  frame: { width: number; height: number },
): void {
  if (!framingPlan) return;
  const toSource = (outSec: number): number => {
    for (const sp of map.spans) {
      if (outSec >= sp.outIn && outSec < sp.outOut) return sp.srcIn + (outSec - sp.outIn);
    }
    return map.spans[map.spans.length - 1]?.srcOut ?? outSec;
  };
  const issues = assessCueFraming(
    graphicCues.flatMap((c) => {
      const v = layoutSlots(c.layout, DEFAULT_FACE, [], frame).video;
      if (v.opacity <= 0 || v.rect.w * v.rect.h < PRIMARY_VIDEO_SLOT_AREA) return [];
      return [{
        id: c.id,
        layout: c.layout,
        startSec: toSource(c.startSec),
        endSec: toSource(c.endSec),
        slot: { width: v.rect.w * frame.width, height: v.rect.h * frame.height },
      }];
    }),
    framingPlan.segments,
    framingPlan.faceFracOfCanvas,
    framingPlan.canvas,
    ZOOM_MAX_SCALE,
  );
  const tight = issues.filter((f) => f.headFracOfSlot > 1);
  for (const f of tight) {
    console.log(
      `  ⚠ ${f.cueId} (${f.layout}): head is ${(f.headFracOfSlot * 100).toFixed(0)}% of its ` +
        `video slot — the crop will trim it. This layout is too wide for how close the speaker is here.`,
    );
  }
  if (issues.length > 0 && tight.length === 0) {
    const worst = issues.reduce((a, b) => (b.headFracOfSlot > a.headFracOfSlot ? b : a));
    console.log(
      `▸ framing: every scene fits its slot (tightest ${worst.cueId} at ` +
        `${(worst.headFracOfSlot * 100).toFixed(0)}% of its band)`,
    );
  }
}

async function bakeCubeLutToWorkdir(
  resolvedLook: Extract<ReturnType<typeof resolveGradeToLook>, { kind: "lut" }>,
  work: string,
  gradeFromNote: string,
): Promise<{ path: string; hash: string } | undefined> {
  try {
    if (basename(resolvedLook.lutRef) !== resolvedLook.lutRef) {
      throw new Error(
        `"${resolvedLook.lutRef}" is not a bare filename — LUTs live in ${join(CONFIG_DIR, "luts")}`,
      );
    }
    const lutPath = join(CONFIG_DIR, "luts", resolvedLook.lutRef);
    const cubeText = bakeCube({
      base: parseCubeLut(readFileSync(lutPath, "utf8")),
      params: resolvedLook.tweaks,
      intensity: resolvedLook.intensity,
    });
    const hash = lutHash(cubeText);
    const bakedPath = join(work, `grade-${hash}.cube`);
    await writeFile(bakedPath, cubeText);
    console.log(`▸ color grade: LUT ${resolvedLook.lutRef}${gradeFromNote}`);
    return { path: bakedPath, hash };
  } catch (err) {
    console.log(`⚠ color grade skipped — ${err instanceof Error ? err.message : String(err)}`);
    return undefined;
  }
}

async function resolveColorGradeAssets(args: {
  overrideDoc: OverrideDoc;
  opts: ProduceOptions;
  cfg: ReturnType<typeof loadConfig>;
  mezzanineWillBuild: boolean;
  work: string;
}): Promise<{ colorGradeSpec?: SvgGradeFilterSpec; gradeLut?: { path: string; hash: string } }> {
  const gradeResolution = resolveProductionColorGrade({
    override: args.overrideDoc.colorGrade,
    flag: args.opts.colorGrade,
    config: args.cfg.colorGrade,
  });
  for (const w of gradeResolution.warnings) console.log(w);
  if (gradeResolution.grade === undefined) return {};

  const notes: Record<string, string> = {
    config: " (from config; --no-color-grade overrides)",
    override: " (editor override)",
  };
  const gradeFromNote = notes[gradeResolution.source ?? ""] ?? "";
  const resolvedLook = resolveGradeToLook(gradeResolution.grade);
  if (resolvedLook.kind === "preset") {
    console.log(`▸ color grade: ${gradeResolution.grade.preset}${gradeFromNote}`);
    return { colorGradeSpec: gradeToSvgFilterSpec(resolvedLook) };
  }
  if (!args.mezzanineWillBuild) {
    console.log(
      "⚠ color grade skipped — a .cube LUT is baked into the mezzanine, " +
        "and --no-mezzanine means this run doesn't build one",
    );
    return {};
  }
  return { gradeLut: await bakeCubeLutToWorkdir(resolvedLook, args.work, gradeFromNote) };
}

async function encodeMezzanineIfMissing(args: {
  tools: MediaTools;
  input: string;
  mezz: string;
  contentFull: boolean;
  cropVf: string | undefined;
  mezzScale: ReturnType<typeof mezzanineScale>;
  gradeLut?: { path: string; hash: string };
}): Promise<void> {
  if (existsSync(args.mezz)) return;
  const label = args.contentFull
    ? "Building dense-keyframe mezzanine stream..."
    : "Building dense-keyframe mezzanine stream (trimming letterbox)...";
  const mezzAnim = isInteractive() ? new StageAnimator("MEZZANINE ENCODE", label, "render").start() : null;
  if (!mezzAnim) {
    console.log(
      args.contentFull
        ? "▸ building mezzanine (dense keyframes)…"
        : "▸ building mezzanine (dense keyframes, letterbox bars trimmed)…",
    );
  }
  await makeMezzanine(args.tools, args.input, args.mezz, {
    cropVf: args.cropVf || undefined,
    scale: args.mezzScale ?? undefined,
    lut: args.gradeLut,
  });
  mezzAnim?.stop();
}

function computeMezzanineScaleMeta(
  mezzScale: ReturnType<typeof mezzanineScale>,
  contentRect: ContentRect,
) {
  if (!mezzScale) return { mezzFactor: { x: 1, y: 1 }, playedFullFrame: null };
  return {
    mezzFactor: { x: mezzScale.width / contentRect.w, y: mezzScale.height / contentRect.h },
    playedFullFrame: { width: mezzScale.width, height: mezzScale.height },
  };
}

async function buildOrLinkRenderVideo(args: {
  tools: MediaTools;
  input: string;
  work: string;
  contentRect: ContentRect;
  sourceFps: number;
  renderSize: Production["render"];
  sourceFit: ProduceOptions["sourceFit"];
  cropVf: string | undefined;
  mezzanineWillBuild: boolean;
  gradeLut?: { path: string; hash: string };
}) {
  const { tools, input, work, contentRect, sourceFps, renderSize, sourceFit, cropVf, mezzanineWillBuild, gradeLut } = args;
  let renderVideo = input;
  let mezzScale: ReturnType<typeof mezzanineScale> = null;
  if (mezzanineWillBuild) {
    mezzScale = mezzanineScale({ width: contentRect.w, height: contentRect.h, fps: sourceFps }, renderSize, sourceFit ?? "cover");
    const mezz = join(work, mezzanineFileName(!contentRect.full, mezzScale, gradeLut?.hash));
    await encodeMezzanineIfMissing({ tools, input, mezz, contentFull: contentRect.full, cropVf, mezzScale, gradeLut });
    if (mezzScale) {
      console.log(
        `▸ mezzanine: ${contentRect.w}x${contentRect.h}@${Math.round(sourceFps)} → ` +
          `${mezzScale.width}x${mezzScale.height}@${Math.round(mezzScale.fps)} (render-sized — decode is the render bottleneck)`,
      );
    }
    renderVideo = mezz;
  }
  if (dirname(resolve(renderVideo)) !== resolve(work)) {
    renderVideo = linkRenderSource(renderVideo, work);
  }
  return { renderVideo, ...computeMezzanineScaleMeta(mezzScale, contentRect) };
}

type CoverInVideoArgs = CoverRenderStageArgs & {
  renderPublicDirPath: string;
  captionLines: CaptionLine[];
};

async function findCoverSource(work: string, outPath: string): Promise<{ source?: string; candidates: string[] }> {
  const candidates = coverInVideoCandidates({
    provenanceOut: (await readCoverProvenance(work))?.out,
    outPath,
  });
  return { source: candidates.find((p) => existsSync(p)), candidates };
}

async function stageCoverInVideoAsset(args: CoverInVideoArgs): Promise<{
  coverInVideoOn: boolean;
  coverGenerated: boolean;
  coverInVideo?: { fileName: string; durationSec: number };
}> {
  const coverInVideoOn = resolveCoverInVideo(args.opts.coverInVideo, args.cfg.coverInVideo);
  if (!coverInVideoOn) return { coverInVideoOn, coverGenerated: false };
  let { source, candidates } = await findCoverSource(args.work, args.outPath);
  let coverGenerated = false;
  if (source === undefined) {
    coverGenerated = await maybeRenderCoverImage({ ...args, forceCover: true });
    if (coverGenerated) {
      ({ source, candidates } = await findCoverSource(args.work, args.outPath));
    }
  }
  if (source === undefined) {
    console.log(
      `  ⚠ cover in video: no cover image yet (looked for ${candidates.join(", ")}) — no overlay this run; ` +
        "it uses the cover a previous run or `ossclip cover` leaves behind",
    );
    return { coverInVideoOn, coverGenerated };
  }
  const fileName = coverInVideoFileName(source);
  const dest = join(args.renderPublicDirPath, fileName);
  mkdirSync(dirname(dest), { recursive: true });
  copyFileSync(source, dest);
  const durationSec = coverInVideoWindow(
    args.captionLines.find((l) => l.words.length > 0)?.words ?? [],
    { capSec: COVER_IN_VIDEO_CAP_SEC, floorSec: COVER_IN_VIDEO_FLOOR_SEC },
  );
  console.log(
    `▸ cover in video: ${basename(source)} over the first ${durationSec.toFixed(2)}s` +
      `${args.opts.coverInVideo === undefined ? " (from config; --no-cover-in-video overrides)" : ""}`,
  );
  return { coverInVideoOn, coverGenerated, coverInVideo: { fileName, durationSec } };
}

function stageWallpaperBackground(
  bg: Extract<NonNullable<OverrideDoc["frameStyle"]>["background"], { type: "wallpaper" }>,
  renderPublicDirPath: string,
): NonNullable<OverrideDoc["frameStyle"]>["background"] {
  const n = wallpaperIndex(bg.file);
  const source = frameWallpaperSource(bg.file, resolveEditorPageDir());
  if (source === undefined || !existsSync(source)) {
    console.log(`  ⚠ frame background: wallpaper #${n} not bundled — using the theme backdrop instead`);
    return { type: "none" };
  }
  copyIfChanged(source, join(renderPublicDirPath, bg.file));
  return { ...bg, file: wallpaperFile(n) };
}

function stageImageBackground(
  bg: Extract<NonNullable<OverrideDoc["frameStyle"]>["background"], { type: "image" }>,
  work: string,
  renderPublicDirPath: string,
): NonNullable<OverrideDoc["frameStyle"]>["background"] {
  if (isRemoteScreenshotSrc(bg.file)) return bg;
  const source = isAbsolute(bg.file) ? bg.file : resolve(work, bg.file);
  if (!existsSync(source)) {
    console.log(`  ⚠ frame background: ${bg.file} not found — using the theme backdrop instead`);
    return { type: "none" };
  }
  const destRel = `${SIDE_IMAGE_SUBDIR}/${basename(source)}`;
  copyIfChanged(source, join(renderPublicDirPath, destRel));
  return { ...bg, file: destRel };
}

function stageFrameStyleAssets(
  overrideDoc: OverrideDoc,
  work: string,
  renderPublicDirPath: string,
): OverrideDoc["frameStyle"] | undefined {
  if (!overrideDoc.frameStyle) return undefined;
  const frameStyle = { ...overrideDoc.frameStyle };
  if (frameStyle.background.type === "wallpaper") {
    frameStyle.background = stageWallpaperBackground(frameStyle.background, renderPublicDirPath);
  } else if (frameStyle.background.type === "image") {
    frameStyle.background = stageImageBackground(frameStyle.background, work, renderPublicDirPath);
  }
  return frameStyle;
}

function findLastCtaCue(
  graphicCues: Array<{ startSec: number; endSec: number; props?: Record<string, unknown> }>,
) {
  const ctaCue = [...graphicCues]
    .reverse()
    .find((c) => typeof c.props?.keyword === "string" && (c.props.keyword as string).length > 0);
  if (!ctaCue) return { ctaKeyword: undefined, ctaWindow: undefined };
  return {
    ctaKeyword: ctaCue.props!.keyword as string,
    ctaWindow: { startSec: ctaCue.startSec, endSec: ctaCue.endSec },
  };
}

function stageCaptionsAndCta(args: {
  opts: ProduceOptions;
  overrideDoc: OverrideDoc;
  aiZoomRegions?: ZoomRegion[];
  captionLines: CaptionLine[];
  graphicCues: Array<{ startSec: number; endSec: number; props?: Record<string, unknown> }>;
  renderPublicDirPath: string;
}) {
  const captionsHidden = resolveCaptionsHidden(args.opts.captions, args.overrideDoc.captionsHidden);
  if (captionsHidden) {
    console.log(
      args.opts.captions === false ? "▸ captions: off (--no-captions)" : "▸ captions: hidden by editor override",
    );
  }
  if (!captionsHidden && captionsNeedNastaliq(args.captionLines)) {
    const dest = join(args.renderPublicDirPath, NASTALIQ_FONT_REL);
    if (!existsSync(dest)) {
      mkdirSync(dirname(dest), { recursive: true });
      copyFileSync(nastaliqFontFile(), dest);
    }
    console.log(`▸ captions: RTL lines detected — bundled ${NASTALIQ_FONT_NAME} staged as ${NASTALIQ_FONT_REL}`);
  }
  const { ctaKeyword, ctaWindow } = findLastCtaCue(args.graphicCues);
  if (ctaKeyword) {
    console.log(
      captionsHidden
        ? `▸ CTA keyword "${ctaKeyword}" styling skipped — captions hidden`
        : `▸ CTA keyword "${ctaKeyword}" styled only at ${ctaWindow!.startSec.toFixed(1)}–${ctaWindow!.endSec.toFixed(1)}s`,
    );
  }
  return { captionsHidden, ctaKeyword, ctaWindow };
}

export async function runVisualsAndPropsStage(args: {
  opts: ProduceOptions;
  cfg: ReturnType<typeof loadConfig>;
  tools: MediaTools;
  input: string;
  work: string;
  outPath: string;
  renderPublicDirPath: string;
  framingPlan: NormalizePlan | null;
  framingTimeline: FramingSegment[] | null;
  fitFallback: boolean;
  contentTimeline: Parameters<typeof scaleContentTimeline>[0];
  contentRect: ContentRect;
  content: { width: number; height: number };
  sourceProbe: { width: number; height: number; fps: number; duration?: number };
  beatSheet?: CoverRenderStageArgs["beatSheet"];
  sourceTextRegions?: CoverRenderStageArgs["sourceTextRegions"];
  cropVf: string | undefined;
  mezzanineWillBuild: boolean;
  map: TimeMap;
  faceBox: FaceBox | null;
  frame: { width: number; height: number };
  production: Production;
  theme: Theme;
  configBaseTheme: Theme;
  overrideDoc: OverrideDoc;
  aiZoomRegions?: ZoomRegion[];
  captionLines: CaptionLine[];
  baseCaptionLines: CaptionLine[];
  sceneCues: any[];
  baseSceneCues: any[];
  graphicCues: any[];
  textRegions: any[];
  zoomOff: boolean;
  zoomSegments: any[];
  punch: any;
  sfxCues: SfxCue[];
  overlayCues: OverlayCue[];
  resolvedRedactions: ResolvedRedaction[];
  resolvedScreenFocus?: ResolvedScreenFocus[];
  addedSceneIssues: { id: string; reason: string }[];
  captionTheme: CaptionThemeId;
  baseCaptionTheme: CaptionThemeId;
  captionChoreography?: CaptionChoreography;
  watermark: boolean;
}) {
  logPerSceneFraming(args.framingPlan, args.map, args.graphicCues, args.frame);
  const { colorGradeSpec, gradeLut } = await resolveColorGradeAssets({
    overrideDoc: args.overrideDoc, opts: args.opts, cfg: args.cfg,
    mezzanineWillBuild: args.mezzanineWillBuild, work: args.work,
  });
  const { renderVideo, mezzFactor, playedFullFrame } = await buildOrLinkRenderVideo({
    tools: args.tools, input: args.input, work: args.work, contentRect: args.contentRect,
    sourceFps: args.sourceProbe.fps, renderSize: args.production.render,
    sourceFit: args.opts.sourceFit, cropVf: args.cropVf,
    mezzanineWillBuild: args.mezzanineWillBuild, gradeLut,
  });
  const { captionsHidden, ctaKeyword, ctaWindow } = stageCaptionsAndCta({
    opts: args.opts, overrideDoc: args.overrideDoc, captionLines: args.captionLines,
    graphicCues: args.graphicCues, renderPublicDirPath: args.renderPublicDirPath,
  });
  const { watermark } = args;
  if (watermark) {
    console.log(
      `▸ watermark: "made with ossclip" in the top-left safe area` +
        `${args.opts.watermark === undefined ? " (from config; --no-watermark overrides)" : ""}`,
    );
  }
  const { coverInVideoOn, coverGenerated, coverInVideo } = await stageCoverInVideoAsset({
    opts: args.opts, cfg: args.cfg, tools: args.tools, input: args.input,
    work: args.work, outPath: args.outPath,
    sourceDuration: args.sourceProbe.duration ?? args.map.outputDuration,
    cropVf: args.cropVf, faceBox: args.faceBox, frame: args.frame, theme: args.theme,
    beatSheet: args.beatSheet,
    sourceTextRegions: args.sourceTextRegions ?? [],
    map: args.map,
    renderPublicDirPath: args.renderPublicDirPath, captionLines: args.captionLines,
  });
  const frameStyle = stageFrameStyleAssets(args.overrideDoc, args.work, args.renderPublicDirPath);

  const props = {
    videoFileName: basename(renderVideo),
    cropVf: args.cropVf || undefined,
    spans: [...args.map.spans],
    captionLines: args.captionLines,
    sceneCues: args.sceneCues,
    theme: args.theme,
    baseSceneCues: args.baseSceneCues,
    baseTheme: args.configBaseTheme,
    baseCaptionLines: args.baseCaptionLines,
    settings: { ...args.frame, fps: args.production.render.fps },
    outputDurationSec: args.map.outputDuration,
    face: buildFaceRenderProp(args.faceBox, args.content),
    zoomPlan: args.zoomOff ? [] : args.zoomSegments,
    ...(args.zoomOff ? { staticCamera: true } : {}),
    ctaKeyword,
    ctaWindow,
    sourceTextRegions: args.textRegions,
    ...buildOptionalVisualProps({
      fitFallback: args.fitFallback,
      contentTimeline: args.contentTimeline,
      framingTimeline: args.framingTimeline,
      mezzFactor,
      playedFullFrame,
      sourceProbe: args.sourceProbe,
      content: args.content,
      sourceFit: args.opts.sourceFit,
    }),
    punch: args.punch,
    ...buildOptionalFeatureProps({
      watermark,
      coverInVideo,
      captionsHidden,
      graphicsHidden: args.overrideDoc.graphicsHidden === true,
      captionsFlagOff: args.opts.captions === false,
      addedSceneIssues: args.addedSceneIssues,
      sfxCues: args.sfxCues,
      overlayCues: args.overlayCues,
      zoomRegions: args.overrideDoc.zoomRegions ?? args.aiZoomRegions,
      colorGradeSpec,
      frameStyle,
      resolvedRedactions: args.resolvedRedactions,
      resolvedScreenFocus: args.resolvedScreenFocus,
      captionTheme: args.captionTheme,
      baseCaptionTheme: args.baseCaptionTheme,
      captionChoreography: args.captionChoreography,
    }),
  };
  await writeFile(join(args.work, "render-props.json"), JSON.stringify(props, null, 2));
  return { props, watermark, coverInVideoOn, coverGenerated };
}

