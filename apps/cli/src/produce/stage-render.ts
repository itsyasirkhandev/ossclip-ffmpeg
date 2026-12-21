import { existsSync, rmSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { cpus } from "node:os";
import { join } from "node:path";
import {
  THUMBNAIL_APPROVED_BASENAME,
  ThumbnailConceptSchema,
  approvedOverlayText,
  generateThumbnailConcept,
  loadConfig,
  loudnorm,
  portraitMimeType,
  thumbnailDecision,
  type AudioEnhancePreset,
  type LlmProvider,
  type ProviderName,
  type Scene,
  type TimeMap,
  type Transcript,
} from "@clipyk/core";
import { makeCancelSignal, renderProduction, type RenderPhase } from "@clipyk/renderer";
import { approveThumbnailConcept } from "../interactive/thumbnail-approve";
import { moveFile } from "../paths";
import { PhaseTimer } from "../phase-timing";
import { RenderTimelineHUD, StageAnimator } from "../ui/animation";
import {
  renderCancellation,
  renderSignalAction,
  renderSignalPhaseOf,
  resolveRenderConcurrency,
  type RenderCancellation,
  type RenderSignalPhase,
} from "./render-signals";
import { thumbnailConceptCacheName } from "./thumbnail-step";
import type { MediaTools, ProduceOptions } from "./types";

function shouldPromptThumbnailApproval(
  interactive: boolean,
  youtube: boolean,
  portrait: string | undefined,
  geminiKey: string | undefined,
  provider: LlmProvider | null,
): boolean {
  if (!interactive || provider == null || portrait === undefined) return false;
  const keyOk = geminiKey !== undefined && geminiKey !== "";
  if (thumbnailDecision(youtube, portrait, keyOk, existsSync(portrait)) !== "generate")
    return false;
  return portraitMimeType(portrait) !== undefined;
}

async function maybeApproveThumbnailPreRender(args: {
  interactive: boolean;
  youtube: boolean;
  portrait: string | undefined;
  geminiKey: string | undefined;
  provider: LlmProvider | null;
  providerName: ProviderName;
  work: string;
  opts: ProduceOptions;
  beatSheet: { hook: string; coverText?: string } | undefined;
  audience: string | undefined;
  thumbnailBrief: string | undefined;
  transcript: Transcript;
  map: TimeMap;
  phases: PhaseTimer;
}): Promise<void> {
  const {
    interactive,
    youtube,
    portrait,
    geminiKey,
    provider,
    providerName,
    work,
    opts,
    beatSheet,
    audience,
    thumbnailBrief,
    transcript,
    map,
    phases,
  } = args;
  if (!shouldPromptThumbnailApproval(interactive, youtube, portrait, geminiKey, provider)) return;

  const approvedConceptPath = join(work, THUMBNAIL_APPROVED_BASENAME);
  if (existsSync(approvedConceptPath)) {
    console.log(
      `▸ thumbnail: concept already decided (${THUMBNAIL_APPROVED_BASENAME} — delete it to revisit)`,
    );
    return;
  }
  const heardTexts = transcript.words.filter((w) => map.mapWord(w) !== null).map((w) => w.text);
  const conceptCache = join(
    work,
    thumbnailConceptCacheName({
      providerName,
      llmModel: opts.llmModel,
      intent: opts.intent,
      hook: beatSheet?.hook,
      audience,
      brief: thumbnailBrief,
      transcriptWords: heardTexts,
    }),
  );
  const initial = existsSync(conceptCache)
    ? ThumbnailConceptSchema.parse(JSON.parse(await readFile(conceptCache, "utf8")))
    : undefined;
  try {
    const approved = await approveThumbnailConcept({
      initial,
      generateConcept: async (note) => {
        const fresh = await phases.time("llm", () =>
          generateThumbnailConcept(provider!, {
            hook: beatSheet?.hook,
            intent: opts.intent,
            audience,
            brief: thumbnailBrief,
            note,
            transcriptText: heardTexts.join(" "),
          }),
        );
        return { ...fresh, overlayText: approvedOverlayText(fresh.overlayText) };
      },
    });
    await writeFile(approvedConceptPath, JSON.stringify(approved, null, 2));
  } catch (err) {
    console.log(
      `▸ thumbnail: concept approval unavailable (${err instanceof Error ? err.message : String(err)}) ` +
        "— the post-render step will try again",
    );
  }
}

function startRenderProgressUi(args: {
  interactive: boolean;
  outputDuration: number;
  scenes: Scene[];
  aspect: ProduceOptions["aspect"];
  landscape: boolean;
  concurrency: number;
}): { renderHud: RenderTimelineHUD | null; onProgress: (p: number) => void } {
  if (args.interactive) {
    const renderHud = new RenderTimelineHUD({
      totalDurationSec: args.outputDuration,
      sceneNames: args.scenes.map((s) => s.component),
      fps: 30,
      aspect: args.aspect ?? (args.landscape ? "16:9" : "9:16"),
    }).start();
    return { renderHud, onProgress: (p) => renderHud.setProgress(p) };
  }
  const tabsNote = "";
  console.log(`▸ rendering…${tabsNote}`);
  let lastPct = -10;
  return {
    renderHud: null,
    onProgress: (p) => {
      const pct = Math.floor(p * 100);
      if (pct >= lastPct + 10) {
        lastPct = pct;
        process.stdout.write(`  ${pct}%\n`);
      }
    },
  };
}

function finishRenderCancel(
  renderHud: RenderTimelineHUD | null,
  c: RenderCancellation,
  note?: string,
): never {
  renderHud?.stop();
  if (note) console.log(note);
  for (const path of c.removePaths) rmSync(path, { force: true });
  console.log(c.message);
  process.exit(c.exitCode);
}

async function runRemotionRenderWithSignals(args: {
  interactive: boolean;
  opts: ProduceOptions;
  cfg: ReturnType<typeof loadConfig>;
  props: Parameters<typeof renderProduction>[0];
  renderPublicDirPath: string;
  rawPath: string;
  outputScale: number;
  map: TimeMap;
  scenes: Scene[];
  landscape: boolean;
  phases: PhaseTimer;
}): Promise<void> {
  const {
    interactive,
    opts,
    cfg,
    props,
    renderPublicDirPath,
    rawPath,
    outputScale,
    map,
    scenes,
    landscape,
    phases,
  } = args;
  const renderConcurrency = resolveRenderConcurrency(
    opts.concurrency,
    cfg.renderConcurrency,
    cpus().length,
  );
  if (renderConcurrency.warning) console.log(renderConcurrency.warning);
  const { renderHud, onProgress } = startRenderProgressUi({
    interactive,
    outputDuration: map.outputDuration,
    scenes,
    aspect: opts.aspect,
    landscape,
    concurrency: renderConcurrency.concurrency,
  });

  const renderCancel = makeCancelSignal();
  const cancellations: RenderCancellation[] = [];
  let signalPhase: RenderSignalPhase = "pre-render";
  let signalCount = 0;
  const onCancelSignal = (signal: "SIGINT" | "SIGTERM") => {
    signalCount += 1;
    if (cancellations.length === 0) cancellations.push(renderCancellation(signal, rawPath));
    const action = renderSignalAction(signalPhase, signalCount);
    if (action.cancel) renderCancel.cancel();
    if (action.exitNow) finishRenderCancel(renderHud, cancellations[0]!, action.note);
  };
  const onSigint = () => onCancelSignal("SIGINT");
  const onSigterm = () => onCancelSignal("SIGTERM");
  process.on("SIGINT", onSigint);
  process.on("SIGTERM", onSigterm);

  try {
    await phases.time("render", () =>
      renderProduction(props, {
        publicDir: renderPublicDirPath,
        outPath: rawPath,
        browserExecutable: cfg.browserExecutable,
        concurrency: renderConcurrency.concurrency,
        scale: outputScale,
        cancelSignal: renderCancel.cancelSignal,
        ffmpegPath: cfg.ffmpegPath,
        preset: opts.preset ?? cfg.ffmpegPreset,
        crf: opts.crf ?? cfg.crf,
        onPhase: (phase: RenderPhase) => {
          signalPhase = renderSignalPhaseOf(phase);
        },
        onProgress,
      }),
    );
    signalPhase = "post-render";
  } catch (err) {
    const cancellation = cancellations[0];
    if (!cancellation) throw err;
    finishRenderCancel(renderHud, cancellation);
  } finally {
    process.off("SIGINT", onSigint);
    process.off("SIGTERM", onSigterm);
  }
  const tailCancellation = cancellations[0];
  if (tailCancellation) finishRenderCancel(renderHud, tailCancellation);
  renderHud?.stop();
}

export async function runRenderAndMasterStage(args: {
  interactive: boolean;
  opts: ProduceOptions;
  cfg: ReturnType<typeof loadConfig>;
  tools: MediaTools;
  work: string;
  outPath: string;
  renderPublicDirPath: string;
  props: Parameters<typeof renderProduction>[0];
  outputScale: number;
  map: TimeMap;
  scenes: Scene[];
  landscape: boolean;
  audioEnhance: AudioEnhancePreset;
  youtube: boolean;
  portrait: string | undefined;
  provider: LlmProvider | null;
  providerName: ProviderName;
  beatSheet: { hook: string; coverText?: string } | undefined;
  audience: string | undefined;
  thumbnailBrief: string | undefined;
  transcript: Transcript;
  phases: PhaseTimer;
}): Promise<{ geminiKey: string | undefined }> {
  const { interactive, work, outPath, tools, audioEnhance, phases } = args;
  const rawPath = join(work, "render-raw.mp4");
  const geminiKey = process.env.GEMINI_API_KEY;

  await maybeApproveThumbnailPreRender({
    interactive,
    youtube: args.youtube,
    portrait: args.portrait,
    geminiKey,
    provider: args.provider,
    providerName: args.providerName,
    work,
    opts: args.opts,
    beatSheet: args.beatSheet,
    audience: args.audience,
    thumbnailBrief: args.thumbnailBrief,
    transcript: args.transcript,
    map: args.map,
    phases,
  });

  await runRemotionRenderWithSignals({
    interactive,
    opts: args.opts,
    cfg: args.cfg,
    props: args.props,
    renderPublicDirPath: args.renderPublicDirPath,
    rawPath,
    outputScale: args.outputScale,
    map: args.map,
    scenes: args.scenes,
    landscape: args.landscape,
    phases,
  });

  const masterAnim = interactive
    ? new StageAnimator(
        "MASTERING",
        audioEnhance !== "off"
          ? `Audio enhancement (${audioEnhance}) + dual-pass loudness normalization (EBU R128)...`
          : "Dual-pass loudness normalization (EBU R128 broadcast standard)...",
        "master",
      ).start()
    : null;
  if (!masterAnim) {
    console.log(
      audioEnhance !== "off"
        ? `▸ normalizing loudness + audio enhancement (${audioEnhance})…`
        : "▸ normalizing loudness…",
    );
  }
  const normPath = join(work, "render-norm.mp4");
  await phases.time("ffmpeg", () => loudnorm(tools, rawPath, normPath, { enhance: audioEnhance }));
  if (masterAnim) masterAnim.stop();
  await moveFile(normPath, outPath);
  return { geminiKey };
}
