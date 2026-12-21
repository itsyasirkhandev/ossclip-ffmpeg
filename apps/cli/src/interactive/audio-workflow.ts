import { basename, dirname, extname, join, resolve } from "node:path";
import { existsSync } from "node:fs";
import { run } from "@clipyk/core";
import {
  combineArgs,
  defaultCombinePath,
  defaultSeparatePaths,
  revealInFileManager,
  scanAudios,
  separateArgs,
} from "../media";
import { runSyncCommand } from "../sync";
import { livePickerDeps, pickPath, pickerAvailable, type PickerDeps } from "./picker";
import { log, promptExistingFilePath, select, unwrap } from "./prompts";
import { isInteractive } from "./tty";
import { StageAnimator } from "../ui/animation";

const BROWSE_FILE = "__browse_file__";
const TYPE_PATH = "__type_path__";
const REFRESH_AUDIO = "__refresh_audio__";

export type AudioWorkflowChoice = "extract" | "already" | "sync";

export interface AudioWorkflowDeps {
  ffmpeg: string;
  canBrowse: boolean;
  pickerDeps: PickerDeps;
}

/**
 * The extract / already-ready / auto-sync select shared by the produce wizard's
 * gated audio-workflow step and the combine wizard. Pure prompt — no I/O — so
 * the choice matrix stays testable without a TTY.
 *
 * `firstExtract` flips the extract label when `_audio` already exists on
 * disk (re-extract vs first extract).
 */
export function audioWorkflowOptions(firstExtract: boolean): Array<{
  value: AudioWorkflowChoice;
  label: string;
  hint?: string;
}> {
  return [
    {
      value: "extract",
      label: firstExtract
        ? "Extract audio for enhancement (creates _silent.mp4 and _audio.mp3)"
        : "Re-extract audio for enhancement",
      hint: "recommended",
    },
    {
      value: "already",
      label: "Audio is already extracted / I have the enhanced audio ready",
    },
    {
      value: "sync",
      label: "Sync external mic audio automatically (GCC-PHAT)",
      hint: "aligns unaligned external audio to scratch track",
    },
  ];
}

/** Default derived paths for a source video (silent / audio / combined). */
export function audioWorkflowPaths(videoPath: string): {
  baseName: string;
  silent: string;
  audio: string;
  combined: string;
} {
  const dir = dirname(videoPath);
  const ext = extname(videoPath);
  const rawBase = basename(videoPath, ext);
  const baseName = rawBase.replace(/(_silent|_combined)$/i, "");
  const sep = defaultSeparatePaths(videoPath);
  return {
    baseName,
    silent: join(dir, `${baseName}_silent${ext}`),
    audio: sep.audio,
    combined: defaultCombinePath(videoPath),
  };
}

/**
 * Run the separate → (user enhances externally) → pick enhanced → combine
 * sub-flow, or the GCC-PHAT auto-sync sub-flow. Returns the path the rest of
 * the wizard should use as input.
 *
 * `mode: "extract"` runs the ffmpeg split and reveals the audio file so the
 * user can drag it into their enhancer; `mode: "already"` skips the split and
 * goes straight to picking the enhanced track (combine falls back to the
 * original video when no `_silent` exists, muxing the new audio over it);
 * `mode: "sync"` picks an external mic recording and runs `runSyncCommand`.
 */
async function extractSilentAndAudio(
  videoPath: string,
  silent: string,
  extractedAudio: string,
  ffmpeg: string,
): Promise<void> {
  log.info("Extracting silent video and audio with FFmpeg…");
  try {
    const { videoArgs, audioArgs } = separateArgs(videoPath, silent, extractedAudio);
    await run(ffmpeg, videoArgs);
    await run(ffmpeg, audioArgs);
    log.success(`Audio extracted: ${extractedAudio}`);
    log.step("Opening file location so you can drag the audio into your enhancer…");
    revealInFileManager(extractedAudio);
  } catch (err: unknown) {
    log.error(
      `Unable to extract audio with FFmpeg: ${err instanceof Error ? err.message : String(err)}. Verify FFmpeg is installed with \`clipyk doctor\`.`,
    );
    throw err;
  }
}

async function resolveAudioChoice(
  chosenAudio: string,
  baseName: string,
  deps: AudioWorkflowDeps,
): Promise<string | undefined> {
  if (chosenAudio === REFRESH_AUDIO) return undefined;
  if (chosenAudio === BROWSE_FILE) {
    const picked = await pickPath("file", deps.pickerDeps);
    return picked && existsSync(picked) ? resolve(picked) : undefined;
  }
  if (chosenAudio === TYPE_PATH)
    return promptExistingFilePath("Path to enhanced audio file", `${baseName}_enhanced.wav`);
  return resolve(chosenAudio);
}

async function selectEnhancedAudioPath(
  videoPath: string,
  baseName: string,
  deps: AudioWorkflowDeps,
  initialAudio?: string,
  promptMessage = "Select enhanced audio file",
): Promise<string> {
  let audioPath = initialAudio ? resolve(initialAudio) : undefined;
  while (!audioPath || !existsSync(audioPath)) {
    const scanned = scanAudios(dirname(videoPath), baseName).map((a) => ({
      value: a.path,
      label: a.label,
      hint: a.hint,
    }));
    const actions: Array<{ value: string; label: string; hint?: string }> = [
      ...(deps.canBrowse ? [{ value: BROWSE_FILE, label: "Browse for audio file…" }] : []),
      { value: REFRESH_AUDIO, label: "Refresh audio list (waiting for export/save…)" },
      { value: TYPE_PATH, label: "Type audio path…" },
    ];
    const audioChoices = [...scanned, ...actions];

    const chosenAudio = unwrap<string>(
      await select({ message: promptMessage, options: audioChoices }),
    );
    audioPath = await resolveAudioChoice(chosenAudio, baseName, deps);
  }
  return audioPath;
}

async function muxVideoWithAudio(
  sourceVideo: string,
  audioPath: string,
  combined: string,
  ffmpeg: string,
): Promise<void> {
  log.info(`Combining video and audio…\n  Video: ${sourceVideo}\n  Audio: ${audioPath}`);
  const combining = isInteractive()
    ? new StageAnimator(
        "COMBINE",
        `Muxing ${basename(sourceVideo)} + ${basename(audioPath)}`,
      ).start()
    : null;
  try {
    await run(ffmpeg, combineArgs(sourceVideo, audioPath, combined));
    combining?.stop();
    log.success(`Combined video created: ${combined}`);
  } catch (err: unknown) {
    combining?.stop();
    log.error(
      `Unable to combine video and audio with FFmpeg: ${err instanceof Error ? err.message : String(err)}. Verify FFmpeg is installed with \`clipyk doctor\`.`,
    );
    throw err;
  }
}

export async function runAudioWorkflow(opts: {
  videoPath: string;
  mode: AudioWorkflowChoice;
  deps: AudioWorkflowDeps;
  /** Pre-supplied audio path (combine wizard's --audio / opts.audio). */
  audio?: string;
}): Promise<string> {
  const { videoPath, mode, deps } = opts;
  const { silent, audio: extractedAudio, combined, baseName } = audioWorkflowPaths(videoPath);

  if (mode === "sync") {
    const audioPath = await selectEnhancedAudioPath(
      videoPath,
      baseName,
      deps,
      opts.audio,
      "Select external mic audio file to sync",
    );
    const result = await runSyncCommand(videoPath, audioPath, {});
    return result.outPath;
  }

  if (mode === "extract") {
    await extractSilentAndAudio(videoPath, silent, extractedAudio, deps.ffmpeg);
  }

  const audioPath = await selectEnhancedAudioPath(videoPath, baseName, deps, opts.audio);
  const sourceVideoToCombine = existsSync(silent) ? silent : videoPath;
  await muxVideoWithAudio(sourceVideoToCombine, audioPath, combined, deps.ffmpeg);
  return combined;
}

/** Live picker deps + browse availability, for callers that need both. */
export function audioWorkflowLiveDeps(ffmpeg: string): AudioWorkflowDeps {
  const pickerDeps = livePickerDeps();
  return {
    ffmpeg,
    canBrowse: pickerAvailable(pickerDeps),
    pickerDeps,
  };
}
