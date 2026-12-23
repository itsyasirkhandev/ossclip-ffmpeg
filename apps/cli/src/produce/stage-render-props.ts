import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  loadConfig,
  scaleContentTimeline,
  scaleFramingWindows,
  type AudioEnhancePreset,
  type CaptionChoreography,
  type CaptionThemeId,
  type ClipWindow,
  type FaceBox,
  type FramingSegment,
  type LlmEffort,
  type LlmProvider,
  type OverrideDoc,
  type OverlayCue,
  type ProviderName,
  type ResolvedRedaction,
  type ResolvedScreenFocus,
  type SfxCue,
  type SfxLevel,
  type SvgGradeFilterSpec,
  type ZoomRegion,
} from "@clipyk/core";
import { recordRecentProject } from "../edit";
import { portraitOverridePath, resolvePortrait } from "../portrait-override";
import { recordedProduceArgs } from "../replay-argv";
import { faceSubject } from "./editorial-resolvers";
import { resolveYoutube } from "./flag-resolvers";
import type { JumpCutsMode, ProduceOptions } from "./types";

export function buildOptionalVisualProps(args: {
  fitFallback: boolean;
  contentTimeline: Parameters<typeof scaleContentTimeline>[0];
  framingTimeline: FramingSegment[] | null;
  mezzFactor: { x: number; y: number };
  playedFullFrame: { width: number; height: number } | null;
  sourceProbe: { width: number; height: number };
  content: { width: number; height: number };
  sourceFit: ProduceOptions["sourceFit"];
}) {
  const fallbackSize = args.playedFullFrame ?? {
    width: args.sourceProbe.width,
    height: args.sourceProbe.height,
  };
  return {
    sourceSize: fallbackSize,
    ...(args.fitFallback
      ? {
          contentTimeline: scaleContentTimeline(args.contentTimeline, args.mezzFactor),
          sourceSize: fallbackSize,
          contentCropMode: "fit" as const,
        }
      : {}),
    ...(args.framingTimeline
      ? {
          framingTimeline: scaleFramingWindows(args.framingTimeline, args.mezzFactor),
          sourceSize: fallbackSize,
        }
      : {}),
    ...(args.sourceFit === "contain"
      ? { sourceFit: "contain" as const, sourceSize: args.playedFullFrame ?? args.content }
      : {}),
  };
}

function buildOptionalCaptionProps(args: {
  captionTheme: CaptionThemeId;
  baseCaptionTheme: CaptionThemeId;
  captionChoreography?: CaptionChoreography;
}): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (args.captionTheme !== "default") out.captionTheme = args.captionTheme;
  if (args.baseCaptionTheme !== "default") out.baseCaptionTheme = args.baseCaptionTheme;
  if (args.captionChoreography) out.captionChoreography = args.captionChoreography;
  return out;
}

function buildOptionalMediaFeatureProps(args: {
  sfxCues: SfxCue[];
  overlayCues: OverlayCue[];
  colorGradeSpec?: SvgGradeFilterSpec;
  frameStyle?: OverrideDoc["frameStyle"];
  resolvedRedactions: ResolvedRedaction[];
  resolvedScreenFocus?: ResolvedScreenFocus[];
  zoomRegions?: ZoomRegion[];
}): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (args.sfxCues.length > 0) out.sfxCues = args.sfxCues;
  if (args.overlayCues.length > 0) out.overlayCues = args.overlayCues;
  if (args.colorGradeSpec) out.colorGrade = args.colorGradeSpec;
  if (args.frameStyle) out.frameStyle = args.frameStyle;
  if (args.resolvedRedactions.length > 0) out.redactions = args.resolvedRedactions;
  if (args.resolvedScreenFocus && args.resolvedScreenFocus.length > 0)
    out.screenFocus = args.resolvedScreenFocus;
  if (args.zoomRegions && args.zoomRegions.length > 0) out.zoomRegions = args.zoomRegions;
  return out;
}

export function buildOptionalFeatureProps(args: {
  watermark: boolean;
  coverInVideo?: { fileName: string; durationSec: number };
  captionsHidden: boolean;
  graphicsHidden: boolean;
  captionsFlagOff: boolean;
  addedSceneIssues: { id: string; reason: string }[];
  sfxCues: SfxCue[];
  overlayCues: OverlayCue[];
  colorGradeSpec?: SvgGradeFilterSpec;
  frameStyle?: OverrideDoc["frameStyle"];
  resolvedRedactions: ResolvedRedaction[];
  resolvedScreenFocus?: ResolvedScreenFocus[];
  zoomRegions?: ZoomRegion[];
  captionTheme: CaptionThemeId;
  baseCaptionTheme: CaptionThemeId;
  captionChoreography?: CaptionChoreography;
}): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (args.watermark) out.watermark = true;
  if (args.coverInVideo) out.coverInVideo = args.coverInVideo;
  if (args.captionsHidden) out.captionsHidden = true;
  if (args.graphicsHidden) out.graphicsHidden = true;
  if (args.captionsFlagOff) out.captionsHiddenByFlag = true;
  if (args.addedSceneIssues.length > 0) out.addedSceneIssues = args.addedSceneIssues;
  return {
    ...out,
    ...buildOptionalMediaFeatureProps(args),
    ...buildOptionalCaptionProps(args),
  };
}

export function buildFaceRenderProp(
  faceBox: FaceBox | null,
  content: { width: number; height: number },
) {
  if (!faceBox) return null;
  return {
    centerYFrac: faceBox.centerYFrac,
    centerXFrac: faceBox.centerXFrac,
    sizeFrac: faceBox.sizeFrac,
    sourceAspect: content.height > 0 ? content.width / content.height : undefined,
    subject: faceSubject(faceBox),
  };
}

export async function recordCommandAndResolveMeta(args: {
  opts: ProduceOptions;
  cfg: ReturnType<typeof loadConfig>;
  work: string;
  outPath: string;
  provider: LlmProvider | null;
  providerName: ProviderName;
  llmEffort: LlmEffort | undefined;
  clipWindow: ClipWindow | null;
  watermark: boolean;
  coverInVideoOn: boolean;
  jumpCutsMode: JumpCutsMode;
  dictionary: string[];
  sfxOn: boolean;
  sfxLevel: SfxLevel;
  audioEnhance: AudioEnhancePreset;
  baseCaptionTheme: CaptionThemeId;
  choreographCaptionsOn: boolean;
}) {
  const { opts, cfg, work } = args;
  const youtube = resolveYoutube(opts.youtube, cfg.youtube);
  const portrait = resolvePortrait({
    overridePath: portraitOverridePath(work),
    flagPortrait: opts.portrait,
    cfgPortrait: cfg.portrait,
  })?.path;
  const audience = opts.audience ?? (typeof cfg.audience === "string" ? cfg.audience : undefined);
  const thumbnailBrief =
    opts.thumbnailBrief ??
    (typeof cfg.thumbnailBrief === "string" ? cfg.thumbnailBrief : undefined);

  const recordedArgs = recordedProduceArgs({
    llm: args.provider ? args.providerName : undefined,
    llmEffort: args.llmEffort,
    clipWindow: args.clipWindow
      ? `${args.clipWindow.startWord}:${args.clipWindow.endWord}`
      : undefined,
    watermark: args.watermark,
    coverInVideo: args.coverInVideoOn,
    captions: opts.captions ?? true,
    jumpCuts: args.jumpCutsMode,
    subjectTracking: opts.subjectTracking === true,
    dictionary: args.dictionary,
    youtube,
    portrait,
    audience,
    thumbnailBrief,
    sfx: args.sfxOn,
    sfxLevel: args.sfxLevel,
    audioEnhance: args.audioEnhance !== "off" ? args.audioEnhance : undefined,
    captionTheme: args.baseCaptionTheme,
    choreographCaptions: args.choreographCaptionsOn,
  });
  if (recordedArgs[0] === "produce") {
    await writeFile(
      join(work, "command.json"),
      JSON.stringify(
        {
          execPath: process.execPath,
          execArgv: process.execArgv,
          script: process.argv[1],
          args: recordedArgs,
          cwd: process.cwd(),
          out: args.outPath,
        },
        null,
        2,
      ),
    );
    await recordRecentProject(work);
  }
  return { youtube, portrait, audience, thumbnailBrief };
}
