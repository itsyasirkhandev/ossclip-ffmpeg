import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  COVER_PROVENANCE_BASENAME,
  THUMBNAIL_MODEL_DEFAULT,
  YOUTUBE_APPROVED_BASENAME,
  YOUTUBE_PROMPT_VERSION,
  YoutubePackSchema,
  coverDecision,
  coverHeadline,
  formatYoutubeMarkdown,
  generateThumbnailImage,
  generateYoutubePack,
  loadConfig,
  pickCoverFrame,
  readCoverProvenance,
  run,
  stampedTranscript,
  writeCoverProvenance,
  type FaceBox,
  type LlmEffort,
  type LlmProvider,
  type ProviderName,
  type Scene,
  type CoverStyleId,
  type Theme,
  type TimeMap,
  type Transcript,
  type YoutubePack,
} from "@clipyk/core";
import { renderCover } from "@clipyk/renderer";
import { coverTextRect, regionsDuring } from "@clipyk/scenes/geometry";
import {
  COVER_FRAME_BASENAME,
  buildCoverRender,
  coverBannerText,
  coverTextHold,
  createCoverFaceDetector,
  provenanceVideoPath,
} from "../cover";
import { editHint } from "../interactive/edit-hint";
import { thumbnailRetryLoop } from "../interactive/thumbnail-approve";
import { isInteractive } from "../interactive/tty";
import { artifactPath, expandHome } from "../paths";
import { PhaseTimer, formatPhaseLine } from "../phase-timing";
import { printProductionCompleteBanner } from "../ui/animation";
import { actualProvider } from "./cache-keys";
import { faceSubject } from "./editorial-resolvers";
import { readApprovedYoutubePack, thumbnailStep } from "./thumbnail-step";
import type { MediaTools, ProduceOptions, ProduceResult } from "./types";
import { resolveCoverStyle } from "./flag-resolvers";

export interface CoverRenderStageArgs {
  opts: ProduceOptions;
  cfg: ReturnType<typeof loadConfig>;
  tools: MediaTools;
  input: string;
  work: string;
  outPath: string;
  sourceDuration: number;
  cropVf: string | undefined;
  faceBox: FaceBox | null;
  frame: { width: number; height: number };
  theme: Theme;
  beatSheet: { hook: string; coverText?: string } | undefined;
  sourceTextRegions: Parameters<typeof regionsDuring>[0];
  map: TimeMap;
}

export interface PostRenderStageArgs extends CoverRenderStageArgs {
  skipCoverRender?: boolean;
  youtube: boolean;
  portrait: string | undefined;
  audience: string | undefined;
  thumbnailBrief: string | undefined;
  geminiKey: string | undefined;
  interactive: boolean;
  provider: LlmProvider | null;
  providerName: ProviderName;
  llmEffort: LlmEffort | undefined;
  transcript: Transcript;
  map: TimeMap;
  scenes: Scene[];
  phases: PhaseTimer;
}

async function writeCoverProvenanceSafe(
  work: string,
  bannerText: string,
  textSource: ReturnType<typeof coverTextHold>["textSource"],
  pick: NonNullable<Awaited<ReturnType<typeof pickCoverFrame>>>,
  frameName: string,
  input: string,
  cropVf: string | undefined,
  frame: { width: number; height: number },
  coverPath: string,
  coverStyle: CoverStyleId,
): Promise<void> {
  try {
    await writeCoverProvenance(work, {
      version: 1,
      text: bannerText,
      textSource,
      frame: {
        source: "source",
        timeSec: pick.timeSec,
        face: pick.face ?? null,
        hasFace: pick.hasFace,
        sharpness: pick.sharpness,
        fileName: frameName,
        sourceVideo: provenanceVideoPath(work, input),
        cropVf: cropVf || null,
      },
      size: { width: frame.width, height: frame.height },
      style: coverStyle,
      out: coverPath,
    });
  } catch (err) {
    console.log(
      `  ⚠ could not write ${COVER_PROVENANCE_BASENAME} (${err instanceof Error ? err.message : String(err)}) — ` +
        "the cover shipped; a later headline change will re-pick the frame",
    );
  }
}

async function extractAndRenderPickedCover(
  args: CoverRenderStageArgs,
  cover: "banner" | "textless",
  pick: NonNullable<Awaited<ReturnType<typeof pickCoverFrame>>>,
  heldCover: ReturnType<typeof coverTextHold>,
): Promise<void> {
  const { opts, cfg, input, work, outPath, cropVf, frame, theme } = args;
  const frameName = COVER_FRAME_BASENAME;
  const scale = `scale=${frame.width}:${frame.height}:force_original_aspect_ratio=increase,crop=${frame.width}:${frame.height}`;
  const vf = cropVf ? `${cropVf},${scale}` : scale;
  await run(cfg.ffmpegPath, [
    "-v",
    "error",
    "-ss",
    pick.timeSec.toFixed(3),
    "-i",
    input,
    "-frames:v",
    "1",
    "-vf",
    vf,
    "-y",
    join(work, frameName),
  ]);
  const coverPath = resolve(
    opts.coverPath !== undefined ? expandHome(opts.coverPath) : artifactPath(outPath, ".cover.jpg"),
  );
  const bannerText = resolveCoverBannerForPick(
    cover,
    pick,
    heldCover,
    args.sourceTextRegions,
    frame,
  );
  const coverStyle = resolveCoverStyle(opts.coverStyle, cfg.coverStyle);
  const coverRender = buildCoverRender({
    frameFileName: frameName,
    text: bannerText,
    theme,
    face: pick.face,
    frame: { width: frame.width, height: frame.height },
    publicDir: work,
    outPath: coverPath,
    browserExecutable: cfg.browserExecutable,
    style: coverStyle,
  });
  await renderCover(coverRender.props, coverRender.opts);
  console.log(`✓ cover → ${coverPath}`);
  await writeCoverProvenanceSafe(
    work,
    bannerText,
    heldCover.textSource,
    pick,
    frameName,
    input,
    cropVf,
    frame,
    coverPath,
    coverStyle,
  );
}

async function resolveCoverPlan(args: CoverRenderStageArgs & { forceCover?: boolean }) {
  const coverEnabled = args.opts.cover === true || args.forceCover === true;
  const generatedCoverText = coverHeadline(args.beatSheet?.coverText ?? args.beatSheet?.hook ?? "");
  const heldCover = coverTextHold({
    generated: generatedCoverText,
    persisted: await readCoverProvenance(args.work),
    reset: args.opts.coverTextReset === true,
  });
  if (coverEnabled && heldCover.message) console.log(heldCover.message);
  return { cover: coverDecision(coverEnabled, heldCover.text), heldCover };
}

export async function maybeRenderCoverImage(
  args: CoverRenderStageArgs & { forceCover?: boolean },
): Promise<boolean> {
  const { cover, heldCover } = await resolveCoverPlan(args);
  if (cover === "none") return false;

  const pick = await pickCoverFrame(args.tools, args.input, args.map.outputDuration, {
    toSource: (t) => args.map.toSource(t),
    cacheDir: args.work,
    cropVf: args.cropVf,
    subject: faceSubject(args.faceBox),
    detectFace: await createCoverFaceDetector(),
  });
  if (!pick) {
    console.log("▸ no usable cover frame found — skipping cover");
    return false;
  }
  await extractAndRenderPickedCover(args, cover, pick, heldCover);
  return true;
}

function resolveCoverBannerForPick(
  cover: "banner" | "textless",
  pick: NonNullable<Awaited<ReturnType<typeof pickCoverFrame>>>,
  heldCover: ReturnType<typeof coverTextHold>,
  sourceTextRegions: Parameters<typeof regionsDuring>[0],
  frame: { width: number; height: number },
): string {
  if (cover !== "banner") {
    console.log(
      `▸ cover from ${pick.timeSec.toFixed(1)}s (${pick.hasFace ? "face" : "no face"}, ` +
        `sharpness ${pick.sharpness.toFixed(0)}) — no banner text (run --produce for one)`,
    );
    return "";
  }
  const sourceTitled =
    regionsDuring(sourceTextRegions, pick.timeSec - 0.5, pick.timeSec + 0.5).length > 0;
  console.log(
    `▸ cover from ${pick.timeSec.toFixed(1)}s (${pick.hasFace ? "face" : "no face"}, ` +
      `sharpness ${pick.sharpness.toFixed(0)})…`,
  );
  const banner = coverBannerText({
    text: heldCover.text,
    textSource: heldCover.textSource,
    sourceTitled,
  });
  if (banner.note) console.log(banner.note);
  if (banner.text !== "" && pick.face) {
    const band = coverTextRect(pick.face, frame);
    console.log(
      `  ▸ banner in the ${band.y + band.h / 2 < pick.face.centerYFrac ? "band above" : "band below"} ` +
        `the face (${(band.y * 100).toFixed(0)}-${((band.y + band.h) * 100).toFixed(0)}%)`,
    );
  }
  return banner.text;
}

async function resolveYoutubePack(args: PostRenderStageArgs): Promise<YoutubePack | undefined> {
  const {
    work,
    provider,
    providerName,
    llmEffort,
    opts,
    audience,
    transcript,
    map,
    beatSheet,
    phases,
  } = args;
  const approved = await readApprovedYoutubePack(work);
  if (approved) {
    console.log(
      `▸ youtube: metadata from your edited pack (delete ${YOUTUBE_APPROVED_BASENAME} to regenerate)`,
    );
    return approved;
  }
  if (!provider) {
    console.log("▸ youtube: metadata needs an LLM provider — skipped (thumbnail unaffected)");
    return undefined;
  }
  const packKeyFor = (p: string): string =>
    createHash("sha1")
      .update(
        JSON.stringify([
          YOUTUBE_PROMPT_VERSION,
          p,
          opts.llmModel ?? "",
          ...(llmEffort !== undefined ? [llmEffort] : []),
          opts.intent ?? "",
          audience ?? "",
          transcript.words.map((w) => w.text),
          map.spans.map((s) => [Math.round(s.srcIn * 1000), Math.round(s.outIn * 1000)]),
        ]),
      )
      .digest("hex")
      .slice(0, 8);
  const packCache = join(work, `youtube-${packKeyFor(providerName)}.json`);
  if (existsSync(packCache)) {
    console.log("▸ youtube: metadata cached");
    return YoutubePackSchema.parse(JSON.parse(await readFile(packCache, "utf8")));
  }
  try {
    const pack = await phases.time("llm", () =>
      generateYoutubePack(provider, {
        transcriptText: stampedTranscript(transcript.words, map),
        intent: opts.intent,
        hook: beatSheet?.hook,
        coverText: beatSheet?.coverText,
        audience,
        durationSec: map.outputDuration,
      }),
    );
    const writer = actualProvider(provider.usage, "youtube_pack", providerName);
    await writeFile(
      join(work, `youtube-${packKeyFor(writer)}.json`),
      JSON.stringify(pack, null, 2),
    );
    return pack;
  } catch (err) {
    console.log(
      `  ⚠ youtube metadata unavailable: ${err instanceof Error ? err.message : String(err)}\n` +
        "    (not cached — the next run retries the pass)",
    );
    return undefined;
  }
}

async function writeYoutubeMarkdownIfPresent(
  args: PostRenderStageArgs,
): Promise<{ youtubeMdPath?: string; packTitle?: string }> {
  const pack = await resolveYoutubePack(args);
  if (!pack) return {};
  const youtubeMdPath = artifactPath(args.outPath, ".youtube.md");
  await writeFile(youtubeMdPath, formatYoutubeMarkdown(pack));
  console.log(`✓ youtube pack → ${youtubeMdPath}`);
  return { youtubeMdPath, packTitle: pack.titles[0] };
}

async function maybeRunThumbnailRetry(
  thumbnail: Awaited<ReturnType<typeof thumbnailStep>>,
  interactive: boolean,
  geminiKey: string | undefined,
  thumbnailModel: string,
): Promise<void> {
  if (!thumbnail || !interactive || !geminiKey) return;
  await thumbnailRetryLoop({
    imagePath: thumbnail.path,
    imageCachePath: thumbnail.imageCachePath,
    concept: thumbnail.concept,
    apiKey: geminiKey,
    model: thumbnailModel,
    portrait: thumbnail.portrait,
    generate: generateThumbnailImage,
  });
}

async function runYoutubeAndThumbnailOutputs(
  args: PostRenderStageArgs,
): Promise<{ youtubeMdPath?: string; thumbnailPath?: string }> {
  if (!args.youtube) return {};
  const { youtubeMdPath, packTitle } = await writeYoutubeMarkdownIfPresent(args);
  const thumbnailModel =
    typeof args.cfg.thumbnailModel === "string" ? args.cfg.thumbnailModel : THUMBNAIL_MODEL_DEFAULT;
  const thumbnail = await thumbnailStep({
    youtube: args.youtube,
    portraitPath: args.portrait,
    apiKey: args.geminiKey,
    model: thumbnailModel,
    work: args.work,
    outPath: args.outPath,
    provider: args.provider ?? undefined,
    providerName: args.providerName,
    llmModel: args.opts.llmModel,
    intent: args.opts.intent,
    hook: args.beatSheet?.hook,
    audience: args.audience,
    brief: args.thumbnailBrief,
    titleAngle: packTitle,
    transcriptWords: args.transcript.words
      .filter((w) => args.map.mapWord(w) !== null)
      .map((w) => w.text),
    time: (fn) => args.phases.time("llm", fn),
  });
  await maybeRunThumbnailRetry(thumbnail, args.interactive, args.geminiKey, thumbnailModel);
  return { youtubeMdPath, thumbnailPath: thumbnail?.path };
}

export async function runPostRenderStage(args: PostRenderStageArgs): Promise<ProduceResult> {
  const { opts, work, outPath, sourceDuration, provider, providerName, map, scenes, phases } = args;
  if (!args.skipCoverRender) {
    await maybeRenderCoverImage(args);
  }
  const { youtubeMdPath, thumbnailPath } = await runYoutubeAndThumbnailOutputs(args);

  console.log(formatPhaseLine(phases.timings(), phases.totalMs()));
  console.log(`✓ done → ${outPath}`);
  if (isInteractive()) {
    const renderMs = phases.timings().render;
    printProductionCompleteBanner({
      outPath,
      coverPath:
        opts.cover === true ? (opts.coverPath ?? artifactPath(outPath, ".cover.jpg")) : undefined,
      youtubePath: youtubeMdPath,
      thumbnailPath,
      sourceDurationSec: sourceDuration,
      outputDurationSec: map.outputDuration,
      sceneCount: scenes.length,
      llmProvider: provider ? providerName : undefined,
      renderTimeSec: renderMs ? renderMs / 1000 : undefined,
    });
  }
  console.log(editHint(work));
  return {
    workdir: work,
    out: outPath,
    rendered: true,
    sourceDurationSec: sourceDuration,
    sceneCount: scenes.length,
    llmProvider: provider ? providerName : undefined,
    phaseTimings: phases.timings(),
  };
}
