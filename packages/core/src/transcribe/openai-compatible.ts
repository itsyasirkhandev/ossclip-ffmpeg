import { basename } from "node:path";
import { z } from "zod/v4";
import { fetchTextWithTimeout } from "../publish/http";
import { TranscriptSchema, type Transcript, type Word } from "../schema";
import { NOISE_TOKEN, normalizeWords, type TranscribeProvider, type TranscribeRequest } from "./provider";

export function openaiTranscriptionsUrl(baseUrl: string): string {
  const trimmed = baseUrl.replace(/\/+$/, "");
  return trimmed.endsWith("/audio/transcriptions") ? trimmed : `${trimmed}/audio/transcriptions`;
}

const STATUS_HINTS: Record<number, string> = {
  401: " — the server rejected OSSCLIP_WHISPER_API_KEY (or none was sent — set it in the environment or ~/.ossclip/.env)",
  403: " — the server rejected OSSCLIP_WHISPER_API_KEY (or none was sent — set it in the environment or ~/.ossclip/.env)",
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
    super(`remote transcription POST ${url} failed: ${status}${hint}${bodySnippet ? `\n${bodySnippet}` : ""}`);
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
}

const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;
const BODY_SNIPPET_CHARS = 300;

async function buildTranscribeForm(
  audioPath: string,
  model: string,
  req: TranscribeRequest,
): Promise<FormData> {
  const { openAsBlob } = await import("node:fs");
  const blob = await openAsBlob(audioPath, {
    type: audioPath.endsWith(".ogg") ? "audio/ogg" : "audio/wav",
  });
  const form = new FormData();
  form.append("file", blob, basename(audioPath));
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

function resolveTranscriptLanguage(req: TranscribeRequest, serverLanguage?: string): string | undefined {
  if (req.language !== undefined && req.language !== "auto") return req.language;
  return serverLanguage?.toLowerCase();
}

export function createOpenAiCompatibleProvider(opts: OpenAiCompatibleOptions): TranscribeProvider {
  const url = openaiTranscriptionsUrl(opts.baseUrl);
  const fetchImpl = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  return {
    name: "openai-compatible",
    async transcribe(audioPath: string, req: TranscribeRequest): Promise<Transcript> {
      if (req.translate === true) {
        throw new Error(
          "--whisper-translate needs the local backend (the OpenAI-compatible API translates on a different endpoint and model) — use --whisper-backend local, or drop the flag.",
        );
      }
      const form = await buildTranscribeForm(audioPath, opts.model, req);
      const res = await fetchTextWithTimeout({
        fetchImpl,
        url,
        method: "POST",
        headers: opts.apiKey ? { Authorization: `Bearer ${opts.apiKey}` } : {},
        body: form,
        timeoutMs,
        unreachableLabel: `remote transcription unreachable at ${url}`,
      });
      if (!res.ok) throw new RemoteTranscribeHttpError(url, res.status, res.text.slice(0, BODY_SNIPPET_CHARS));
      const parsed = parseVerboseJson(res.text, url);
      if (!parsed.words || parsed.words.length === 0) {
        throw new Error(
          `the server answered without word timestamps — it must support response_format=verbose_json with timestamp_granularities[]=word (Groq and speaches do; a plain whisper.cpp server may not), or the audio contained no speech (${url})`,
        );
      }
      return TranscriptSchema.parse({
        language: resolveTranscriptLanguage(req, parsed.language),
        words: normalizeWords(extractTimedWords(parsed.words)),
      });
    },
  };
}
