import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { z } from "zod/v4";
import { REMOTE_UPLOAD_MAX_BYTES, type IngestTools } from "../ingest";
import { fetchTextWithTimeout } from "../publish/http";
import { TranscriptSchema, type Transcript, type Word } from "../schema";
import { mergeChunkTranscripts, splitAudioIntoOpusChunks } from "./groq-chunking";
import {
  NOISE_TOKEN,
  normalizeWords,
  type TranscribeProvider,
  type TranscribeRequest,
} from "./provider";

export function openaiTranscriptionsUrl(baseUrl: string): string {
  const trimmed = baseUrl.replace(/\/+$/, "");
  return trimmed.endsWith("/audio/transcriptions") ? trimmed : `${trimmed}/audio/transcriptions`;
}

const STATUS_HINTS: Record<number, string> = {
  401: " — the server rejected CLIPYK_WHISPER_API_KEY / GROQ_API_KEY (or none was sent — set it in the environment or ~/.clipyk/.env)",
  403: " — the server rejected CLIPYK_WHISPER_API_KEY / GROQ_API_KEY (or none was sent — set it in the environment or ~/.clipyk/.env)",
  404: " — no /audio/transcriptions here — whisperUrl should be the OpenAI-compatible base ending in /v1 (e.g. https://api.groq.com/openai/v1)",
  413: " — audio too large for this server — free Groq caps uploads at 25MB; use --whisper-backend local or the dev tier",
  429: " — rate limited (Groq free tier: 8h audio/day)",
};

export class RemoteTranscribeHttpError extends Error {
  constructor(
    readonly url: string,
    readonly status: number,
    bodySnippet: string,
  ) {
    const hint = STATUS_HINTS[status] ?? "";
    super(
      `remote transcription POST ${url} failed: ${status}${hint}${bodySnippet ? `\n${bodySnippet}` : ""}`,
    );
    this.name = "RemoteTranscribeHttpError";
  }
}

const RemoteWordSchema = z.looseObject({
  word: z.string(),
  start: z.number(),
  end: z.number(),
});
const VerboseJsonSchema = z.looseObject({
  language: z.string().optional(),
  words: z.array(RemoteWordSchema).optional(),
});

export interface OpenAiCompatibleOptions {
  baseUrl: string;
  model: string;
  apiKey?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  tools?: Partial<IngestTools>;
  maxUploadBytes?: number;
  chunkDurationSec?: number;
}

const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;
const BODY_SNIPPET_CHARS = 300;

async function buildTranscribeForm(
  audioPath: string,
  model: string,
  req: TranscribeRequest,
): Promise<FormData> {
  const { openAsBlob } = await import("node:fs");
  const mimeType = audioPath.endsWith(".ogg") ? "audio/ogg" : "audio/wav";
  const blob = await openAsBlob(audioPath, { type: mimeType });
  const fileName = basename(audioPath);
  const form = new FormData();
  form.append("file", new File([blob], fileName, { type: mimeType }), fileName);
  form.append("model", model);
  form.append("response_format", "verbose_json");
  form.append("timestamp_granularities[]", "word");
  if (req.language !== undefined && req.language !== "auto") form.append("language", req.language);
  if (req.prompt !== undefined) form.append("prompt", req.prompt);
  return form;
}

function parseVerboseJson(text: string, url: string): z.infer<typeof VerboseJsonSchema> {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(
      `remote transcription answered non-JSON from ${url}: ${text.slice(0, BODY_SNIPPET_CHARS)}`,
    );
  }
  return VerboseJsonSchema.parse(json);
}

function extractTimedWords(rawWords: readonly z.infer<typeof RemoteWordSchema>[]): Word[] {
  const words: Word[] = [];
  for (const w of rawWords) {
    const wordText = w.word.trim();
    if (!wordText || NOISE_TOKEN.test(wordText)) continue;
    words.push({
      text: wordText,
      start: Math.max(0, w.start),
      end: w.end,
    });
  }
  return words;
}

function resolveTranscriptLanguage(
  req: TranscribeRequest,
  serverLanguage?: string,
): string | undefined {
  if (req.language !== undefined && req.language !== "auto") return req.language;
  return serverLanguage?.toLowerCase();
}

function missingWordsError(url: string): Error {
  return new Error(
    `the server answered without word timestamps — it must support response_format=verbose_json with timestamp_granularities[]=word (Groq and speaches do; a plain whisper.cpp server may not), or the audio contained no speech (${url})`,
  );
}

async function postSingleFile(params: {
  audioPath: string;
  req: TranscribeRequest;
  url: string;
  model: string;
  apiKey: string | undefined;
  fetchImpl: typeof fetch;
  timeoutMs: number;
  allowEmptyWords: boolean;
}): Promise<Transcript> {
  const form = await buildTranscribeForm(params.audioPath, params.model, params.req);
  const res = await fetchTextWithTimeout({
    fetchImpl: params.fetchImpl,
    url: params.url,
    method: "POST",
    headers: params.apiKey ? { Authorization: `Bearer ${params.apiKey}` } : {},
    body: form,
    timeoutMs: params.timeoutMs,
    unreachableLabel: `remote transcription unreachable at ${params.url}`,
  });
  if (!res.ok) {
    throw new RemoteTranscribeHttpError(
      params.url,
      res.status,
      res.text.slice(0, BODY_SNIPPET_CHARS),
    );
  }
  const parsed = parseVerboseJson(res.text, params.url);
  if (!parsed.words || (!params.allowEmptyWords && parsed.words.length === 0)) {
    throw missingWordsError(params.url);
  }
  return TranscriptSchema.parse({
    language: resolveTranscriptLanguage(params.req, parsed.language),
    words: normalizeWords(extractTimedWords(parsed.words)),
  });
}

async function transcribeChunkedAudio(params: {
  audioPath: string;
  req: TranscribeRequest;
  url: string;
  model: string;
  apiKey: string | undefined;
  fetchImpl: typeof fetch;
  timeoutMs: number;
  tools: Partial<IngestTools> | undefined;
  chunkDurationSec: number | undefined;
}): Promise<Transcript> {
  const tmpDir = await mkdtemp(join(tmpdir(), "clipyk-groq-chunks-"));
  try {
    const chunks = await splitAudioIntoOpusChunks({
      audioPath: params.audioPath,
      outDir: tmpDir,
      ...(params.tools !== undefined ? { tools: params.tools } : {}),
      ...(params.chunkDurationSec !== undefined
        ? { chunkDurationSec: params.chunkDurationSec }
        : {}),
    });
    const parts: Array<{ startSec: number; transcript: Transcript }> = [];
    for (const chunk of chunks) {
      const transcript = await postSingleFile({
        audioPath: chunk.path,
        req: params.req,
        url: params.url,
        model: params.model,
        apiKey: params.apiKey,
        fetchImpl: params.fetchImpl,
        timeoutMs: params.timeoutMs,
        allowEmptyWords: true,
      });
      parts.push({ startSec: chunk.startSec, transcript });
    }
    const merged = mergeChunkTranscripts(parts);
    if (merged.words.length === 0) throw missingWordsError(params.url);
    return merged;
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
}

export function createOpenAiCompatibleProvider(opts: OpenAiCompatibleOptions): TranscribeProvider {
  const url = openaiTranscriptionsUrl(opts.baseUrl);
  const fetchImpl = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxUploadBytes = opts.maxUploadBytes ?? REMOTE_UPLOAD_MAX_BYTES;

  return {
    name: "openai-compatible",
    async transcribe(audioPath: string, req: TranscribeRequest): Promise<Transcript> {
      if (req.translate === true) {
        throw new Error(
          "--whisper-translate needs the local backend (the OpenAI-compatible API translates on a different endpoint and model) — use --whisper-backend local, or drop the flag.",
        );
      }
      const { size } = await stat(audioPath);
      if (size > maxUploadBytes) {
        return transcribeChunkedAudio({
          audioPath,
          req,
          url,
          model: opts.model,
          apiKey: opts.apiKey,
          fetchImpl,
          timeoutMs,
          tools: opts.tools,
          chunkDurationSec: opts.chunkDurationSec,
        });
      }
      return postSingleFile({
        audioPath,
        req,
        url,
        model: opts.model,
        apiKey: opts.apiKey,
        fetchImpl,
        timeoutMs,
        allowEmptyWords: false,
      });
    },
  };
}
