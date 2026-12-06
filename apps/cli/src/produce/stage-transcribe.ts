import { existsSync, statSync } from "node:fs";
import { readFile, rm, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import {
  REMOTE_UPLOAD_MAX_BYTES,
  TranscriptSchema,
  createOpenAiCompatibleProvider,
  encodeUploadAudio,
  loadConfig,
  openaiTranscriptionsUrl,
  run,
  runWhisper,
  sliceWavArgs,
  stitchTakeTranscripts,
  takeWindows,
  whisperPromptFor,
  type TakeWindow,
  type Transcript,
} from "@ossclip/core";
import { expandHome } from "../paths";
import { PhaseTimer } from "../phase-timing";
import {
  modelImpliedLanguage,
  modelUrl,
  validModelSources,
  whisperModelPath,
} from "../setup/manifest";
import { remoteWhisperHost, resolveWhisperBackend } from "../whisper-backend";
import { isInteractive } from "../interactive/tty";
import { StageAnimator } from "../ui/animation";
import {
  TranscriptKeySchema,
  transcriptCacheReusable,
  type TranscriptKey,
} from "./cache-keys";
import { resolveWhisperLanguage } from "./editorial-resolvers";
import { preflight } from "./fs-helpers";
import type { MediaTools, ProduceOptions } from "./types";


async function decodeByTake(
  args: {
    tools: MediaTools;
    audioPath: string;
    work: string;
    folderClipDurations: number[] | null;
  },
  decode: (wav: string, tag: string) => Promise<Transcript>,
): Promise<Transcript> {
  if (args.folderClipDurations === null || args.folderClipDurations.length < 2) {
    return decode(args.audioPath, "");
  }
  const parts: Array<{ window: TakeWindow; transcript: Transcript }> = [];
  for (const [i, window] of takeWindows(args.folderClipDurations).entries()) {
    const wav = join(args.work, `audio-clip-${i + 1}.wav`);
    await run(args.tools.ffmpegPath, sliceWavArgs(args.audioPath, wav, window));
    try {
      parts.push({ window, transcript: await decode(wav, `-clip-${i + 1}`) });
    } finally {
      await rm(wav, { force: true });
    }
  }
  return stitchTakeTranscripts(parts);
}

async function runRemoteWhisper(args: {
  backend: { kind: "remote"; baseUrl: string; model: string; apiKey?: string };
  tools: MediaTools;
  audioPath: string;
  work: string;
  folderClipDurations: number[] | null;
  requestedKey: TranscriptKey;
  dictionary: string[];
  phases: PhaseTimer;
}): Promise<Transcript> {
  const host = remoteWhisperHost(args.backend.baseUrl);
  return args.phases.time("transcribe", async () => {
    const anim = isInteractive()
      ? new StageAnimator("REMOTE ASR", `Transcribing via ${host} (${args.backend.model})...`, "whisper").start()
      : null;
    if (!anim) console.log(`▸ transcribing remotely (${host}, ${args.backend.model})…`);
    try {
      return await decodeByTake(args, async (wav, tag) => {
        const uploadPath = join(args.work, `audio-upload${tag}.ogg`);
        await encodeUploadAudio(args.tools, wav, uploadPath);
        const bytes = statSync(uploadPath).size;
        if (bytes > REMOTE_UPLOAD_MAX_BYTES) {
          throw new Error(
            `the compressed audio is ${(bytes / 1_000_000).toFixed(1)} MB, over the ` +
              `${(REMOTE_UPLOAD_MAX_BYTES / 1_000_000).toFixed(0)} MB single-file limit for remote ` +
              `transcription (about 100 minutes of speech at this bitrate).\n` +
              `Transcribe locally with --whisper-backend local, split the take, or point ` +
              `OSSCLIP_WHISPER_URL at a server with a larger cap (Groq's dev tier allows 100 MB).`,
          );
        }
        return createOpenAiCompatibleProvider({
          baseUrl: args.backend.baseUrl,
          model: args.backend.model,
          ...(args.backend.apiKey !== undefined ? { apiKey: args.backend.apiKey } : {}),
        }).transcribe(uploadPath, {
          language: args.requestedKey.language,
          prompt: whisperPromptFor(args.dictionary),
        });
      });
    } finally {
      anim?.stop();
    }
  });
}

async function runLocalWhisper(args: {
  cfg: ReturnType<typeof loadConfig>;
  tools: MediaTools;
  audioPath: string;
  work: string;
  folderClipDurations: number[] | null;
  requestedKey: TranscriptKey;
  dictionary: string[];
  phases: PhaseTimer;
}): Promise<Transcript> {
  await preflight(
    args.cfg.whisperPath,
    "Run `ossclip setup`, install whisper.cpp yourself (https://github.com/ggml-org/whisper.cpp), or set OSSCLIP_WHISPER.",
  );
  const model = args.requestedKey.model;
  const modelPath = whisperModelPath(model, args.cfg.modelDir);
  if (!existsSync(modelPath)) {
    throw new Error(
      `whisper model not found at ${modelPath}.\n` +
        `Run \`ossclip setup${model === args.cfg.model ? "" : ` --model ${model}`}\` to download it — or manually:\n` +
        `  curl -L -o ${modelPath} ${modelUrl(model, validModelSources(args.cfg.modelSources))}`,
    );
  }
  const whisperAnim = isInteractive()
    ? new StageAnimator("WHISPER ASR", `Transcribing audio stream with ${basename(modelPath)}...`, "whisper").start()
    : null;
  if (!whisperAnim) console.log(`▸ transcribing (${basename(modelPath)})…`);
  const transcript = await args.phases.time("transcribe", () =>
    decodeByTake(args, (wav, tag) =>
      runWhisper(
        {
          whisperPath: args.cfg.whisperPath,
          modelPath,
          outBase: join(args.work, `whisper${tag}`),
          language: args.requestedKey.language,
          ...(args.requestedKey.translate === true ? { translate: true } : {}),
          prompt: whisperPromptFor(args.dictionary),
        },
        wav,
      ),
    ),
  );
  if (whisperAnim) whisperAnim.stop();
  return transcript;
}

function resolveAndLogWhisperLanguage(
  opts: ProduceOptions,
  cfg: ReturnType<typeof loadConfig>,
  requestedModel: string,
): string | undefined {
  const whisperLang = resolveWhisperLanguage(
    opts.whisperLanguage,
    cfg.language,
    modelImpliedLanguage(requestedModel),
  );
  if (whisperLang.warning) console.log(whisperLang.warning);
  if (whisperLang.source === "config" || whisperLang.source === "model") {
    const via = whisperLang.source === "config" ? "config" : `model ${requestedModel}`;
    console.log(`▸ whisper language: ${whisperLang.language} (from ${via}; --whisper-language overrides)`);
  }
  return whisperLang.language;
}

function assembleTranscriptKey(
  backend: { kind: "local" } | { kind: "remote"; baseUrl: string; model: string },
  requestedModel: string,
  language: string | undefined,
  translate: boolean | undefined,
  dictionary: string[],
): TranscriptKey {
  const key: TranscriptKey = { model: backend.kind === "remote" ? backend.model : requestedModel };
  if (language !== undefined) key.language = language;
  if (backend.kind === "remote") key.backend = `remote:${openaiTranscriptionsUrl(backend.baseUrl)}`;
  if (translate === true) key.translate = true;
  if (dictionary.length > 0) key.dictionary = dictionary;
  return key;
}

function buildRequestedTranscriptKey(
  opts: ProduceOptions,
  cfg: ReturnType<typeof loadConfig>,
  dictionary: string[],
) {
  const requestedModel = opts.whisperModel ?? cfg.model;
  const language = resolveAndLogWhisperLanguage(opts, cfg, requestedModel);
  const backendPick = resolveWhisperBackend(opts.whisperBackend, cfg, process.env);
  if (!backendPick.ok) throw new Error(backendPick.message);
  const backend = backendPick.backend;
  if (backend.kind === "remote" && opts.whisperTranslate === true) {
    throw new Error(
      "--whisper-translate needs the local backend (the OpenAI-compatible API translates on a " +
        "different endpoint and model) — use --whisper-backend local, or drop the flag.",
    );
  }
  return {
    backend,
    requestedKey: assembleTranscriptKey(backend, requestedModel, language, opts.whisperTranslate, dictionary),
  };
}

export async function runTranscribeStage(args: {
  opts: ProduceOptions;
  cfg: ReturnType<typeof loadConfig>;
  tools: MediaTools;
  work: string;
  audioPath: string;
  folderClipDurations: number[] | null;
  dictionary: string[];
  phases: PhaseTimer;
}) {
  const { opts, cfg, tools, work, audioPath, folderClipDurations, dictionary, phases } = args;
  const transcriptCache = join(work, "transcript.json");
  const transcriptKeyPath = join(work, "transcript-key.json");
  const { backend, requestedKey } = buildRequestedTranscriptKey(opts, cfg, dictionary);

  let cacheVerdict: ReturnType<typeof transcriptCacheReusable> | null = null;
  if (!opts.transcript && existsSync(transcriptCache)) {
    const recorded = existsSync(transcriptKeyPath)
      ? TranscriptKeySchema.parse(JSON.parse(await readFile(transcriptKeyPath, "utf8")))
      : null;
    cacheVerdict = transcriptCacheReusable(recorded, requestedKey, cfg.model);
  }

  let transcript: Transcript;
  if (opts.transcript) {
    transcript = TranscriptSchema.parse(
      JSON.parse(await readFile(resolve(expandHome(opts.transcript)), "utf8")),
    );
    console.log(`▸ transcript injected from ${opts.transcript} (${transcript.words.length} words)`);
    await rm(transcriptKeyPath, { force: true });
  } else if (cacheVerdict?.reuse) {
    transcript = TranscriptSchema.parse(JSON.parse(await readFile(transcriptCache, "utf8")));
    console.log(`▸ transcript cached (${transcript.words.length} words)`);
  } else {
    if (cacheVerdict !== null) {
      const fmt = (k: TranscriptKey) => `${k.model}/lang ${k.language ?? "default"}`;
      console.log(
        `▸ transcript cache is for model ${fmt(cacheVerdict.recorded)} — ` +
          `re-transcribing with ${fmt(requestedKey)}`,
      );
    }
    transcript =
      backend.kind === "remote"
        ? await runRemoteWhisper({ backend, tools, audioPath, work, folderClipDurations, requestedKey, dictionary, phases })
        : await runLocalWhisper({ cfg, tools, audioPath, work, folderClipDurations, requestedKey, dictionary, phases });
    console.log(`▸ transcribed ${transcript.words.length} words`);
    await writeFile(transcriptKeyPath, JSON.stringify(requestedKey, null, 2));
  }
  await writeFile(transcriptCache, JSON.stringify(transcript, null, 2));
  return { transcript, requestedKey, backend };
}
