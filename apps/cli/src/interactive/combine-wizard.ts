import { basename, extname, resolve } from "node:path";
import { existsSync } from "node:fs";
import { loadConfig } from "@clipyk/core";
import { scanVideos } from "../media";
import {
  audioWorkflowLiveDeps,
  audioWorkflowOptions,
  audioWorkflowPaths,
  runAudioWorkflow,
  type AudioWorkflowChoice,
} from "./audio-workflow";
import { livePickerDeps, pickPath, pickerAvailable } from "./picker";
import { assertInteractive, intro, log, promptExistingFilePath, select, unwrap } from "./prompts";
import { produceWizard } from "./produce-wizard";

const BROWSE_FILE = "__browse_file__";
const TYPE_PATH = "__type_path__";

function produceWizardOpts(cfg: ReturnType<typeof loadConfig>, input: string) {
  return {
    speaker: cfg.speaker,
    modelDir: cfg.modelDir,
    input,
    watermark: cfg.watermark,
    audience: cfg.audience,
    portrait: cfg.portrait,
    thumbnailBrief: cfg.thumbnailBrief,
    resolution: cfg.resolution,
  };
}

async function resolveVideoChoice(
  chosen: string,
  pickerDeps: ReturnType<typeof livePickerDeps>,
): Promise<string | undefined> {
  if (chosen === BROWSE_FILE) {
    const picked = await pickPath("file", pickerDeps);
    return picked && existsSync(picked) ? resolve(picked) : undefined;
  }
  if (chosen === TYPE_PATH)
    return promptExistingFilePath("Path to video file", "E:\\Youtube\\recording.mp4");
  return resolve(chosen);
}

async function selectCombineVideoPath(
  initialVideo: string | undefined,
  canBrowse: boolean,
  pickerDeps: ReturnType<typeof livePickerDeps>,
): Promise<string> {
  let videoPath = initialVideo ? resolve(initialVideo) : undefined;
  if (videoPath && existsSync(videoPath)) return videoPath;

  const candidateDirs = [process.cwd(), "E:\\Youtube", resolve(process.cwd(), "..")];
  const options = [
    ...scanVideos(candidateDirs)
      .slice(0, 15)
      .map((v) => ({ value: v.path, label: v.label })),
    ...(canBrowse ? [{ value: BROWSE_FILE, label: "Browse with file dialog…" }] : []),
    { value: TYPE_PATH, label: "Type a path…" },
  ];

  while (!videoPath) {
    const chosen = unwrap<string>(
      await select({
        message: "Select video file (ScreenArc export or raw video)",
        options,
      }),
    );
    videoPath = await resolveVideoChoice(chosen, pickerDeps);
  }
  return videoPath;
}

async function runCombineAudioStep(
  videoPath: string,
  optsAudio: string | undefined,
  ffmpeg: string,
): Promise<{ finalInput: string; skipped: boolean }> {
  const isSilentAlready = basename(videoPath, extname(videoPath)).toLowerCase().endsWith("_silent");
  if (isSilentAlready) {
    if (!optsAudio) return { finalInput: videoPath, skipped: false };
    const finalInput = await runAudioWorkflow({
      videoPath,
      mode: "already",
      deps: audioWorkflowLiveDeps(ffmpeg),
      audio: optsAudio,
    });
    return { finalInput, skipped: false };
  }

  const { audio: extractedAudio } = audioWorkflowPaths(videoPath);
  const audioAction = unwrap<AudioWorkflowChoice | "skip">(
    await select({
      message: "Audio separation or sync",
      options: [
        ...audioWorkflowOptions(!existsSync(extractedAudio)),
        {
          value: "skip" as const,
          label: "Keep this video as-is (no external audio enhancement)",
          hint: "proceed directly to produce wizard",
        },
      ],
    }),
  );

  if (audioAction === "skip") return { finalInput: videoPath, skipped: true };

  const finalInput = await runAudioWorkflow({
    videoPath,
    mode: audioAction,
    deps: audioWorkflowLiveDeps(ffmpeg),
    audio: optsAudio,
  });
  return { finalInput, skipped: false };
}

export async function combineWizard(
  opts: { video?: string; audio?: string } = {},
): Promise<string[]> {
  assertInteractive("combine wizard");
  intro("clipyk combine & produce");

  const cfg = loadConfig();
  const ffmpeg = cfg.ffmpegPath || "ffmpeg";
  const pickerDeps = livePickerDeps();
  const videoPath = await selectCombineVideoPath(
    opts.video,
    pickerAvailable(pickerDeps),
    pickerDeps,
  );
  const { finalInput, skipped } = await runCombineAudioStep(videoPath, opts.audio, ffmpeg);

  if (!skipped) {
    log.step("Proceeding to produce wizard for final cuts, captions, and graphics…");
  }
  return await produceWizard(produceWizardOpts(cfg, finalInput));
}
