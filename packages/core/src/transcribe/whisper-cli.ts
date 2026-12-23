import { readFile } from "node:fs/promises";
import { run } from "../exec";
import type { Transcript, Word } from "../schema";
import { NOISE_TOKEN, normalizeWords } from "./provider";

export interface WhisperJson {
  result?: { language?: string };
  transcription: Array<{
    offsets: { from: number; to: number };
    text: string;
  }>;
}

function utf8ExpectedSequenceLen(lead: number): number {
  if (lead >= 0xf0) return 4;
  if (lead >= 0xe0) return 3;
  if (lead >= 0xc0) return 2;
  return 1;
}

function utf8DanglingTailLen(bytes: Buffer): number {
  let i = bytes.length - 1;
  let cont = 0;
  while (i >= 0 && cont < 3 && (bytes[i]! & 0xc0) === 0x80) {
    i--;
    cont++;
  }
  if (i < 0) return 0;
  const need = utf8ExpectedSequenceLen(bytes[i]!);
  return need > 1 && cont < need - 1 ? bytes.length - i : 0;
}

function repairSplitSegments(json: WhisperJson): WhisperJson {
  const out: WhisperJson["transcription"] = [];
  for (const seg of json.transcription ?? []) {
    const prev = out[out.length - 1];
    const bytes = Buffer.from(seg.text, "latin1");
    if (
      prev &&
      bytes.length > 0 &&
      (bytes[0]! & 0xc0) === 0x80 &&
      utf8DanglingTailLen(Buffer.from(prev.text, "latin1")) > 0
    ) {
      prev.text += seg.text;
      prev.offsets = {
        from: Math.min(prev.offsets.from, seg.offsets.from),
        to: Math.max(prev.offsets.to, seg.offsets.to),
      };
    } else {
      out.push({ ...seg, offsets: { ...seg.offsets } });
    }
  }
  return {
    ...json,
    transcription: out.map((s) => ({
      ...s,
      text: Buffer.from(s.text, "latin1").toString("utf8"),
    })),
  };
}

const STRICT_UTF8 = new TextDecoder("utf-8", { fatal: true });

export function parseWhisperOutput(raw: Buffer): Transcript {
  let text: string | null = null;
  try {
    text = STRICT_UTF8.decode(raw);
  } catch {
    // Invalid UTF-8: fall through to byte-space repair.
  }
  if (text !== null) return parseWhisperJson(JSON.parse(text) as WhisperJson);
  return parseWhisperJson(repairSplitSegments(JSON.parse(raw.toString("latin1")) as WhisperJson));
}

function appendSegmentWord(words: Word[], seg: WhisperJson["transcription"][number]): void {
  const raw = seg.text;
  const text = raw?.trim();
  if (!text || NOISE_TOKEN.test(text)) return;
  const startsWord = /^\s/.test(raw) || words.length === 0;
  const start = seg.offsets.from / 1000;
  const end = seg.offsets.to / 1000;
  const last = words[words.length - 1];
  if (!startsWord && last && !/[۔؟]$/.test(last.text)) {
    last.text += text;
    last.end = Math.max(last.end, end);
    return;
  }
  words.push({ text, start, end });
}

function stripReplacementChars(words: Word[]): void {
  for (let i = words.length - 1; i >= 0; i--) {
    const w = words[i]!;
    if (!w.text.includes("\uFFFD")) continue;
    const cleaned = w.text.replaceAll("\uFFFD", "");
    if (cleaned) {
      w.text = cleaned;
      continue;
    }
    const prev = words[i - 1];
    const next = words[i + 1];
    if (prev) prev.end = Math.max(prev.end, w.end);
    else if (next) next.start = Math.min(next.start, w.start);
    words.splice(i, 1);
  }
}

export function parseWhisperJson(json: WhisperJson): Transcript {
  const words: Word[] = [];
  for (const seg of json.transcription ?? []) {
    appendSegmentWord(words, seg);
  }
  stripReplacementChars(words);
  return { language: json.result?.language ?? "en", words: normalizeWords(words) };
}

export interface WhisperOptions {
  whisperPath: string;
  modelPath: string;
  outBase: string;
  language?: string;
  prompt?: string;
  translate?: boolean;
  /** Keep whisper's text context across 30 s windows (drop `-mc 0`), for post-cut caption retime only. */
  keepContext?: boolean;
}

export function whisperArgs(opts: WhisperOptions, wavPath: string): string[] {
  const args = [
    "-m",
    opts.modelPath,
    "-f",
    wavPath,
    "-oj",
    "-of",
    opts.outBase,
    "-ml",
    "1",
    ...(opts.keepContext === true ? [] : ["-mc", "0"]),
    "--no-prints",
  ];
  if (opts.language !== undefined) args.push("-l", opts.language);
  if (opts.translate === true) args.push("-tr");
  if (opts.prompt !== undefined) args.push("--prompt", opts.prompt);
  return args;
}

export function whisperPromptFor(dictionary: readonly string[]): string | undefined {
  if (dictionary.length === 0) return undefined;
  return `Vocabulary: ${dictionary.join(", ")}.`;
}

export async function runWhisper(opts: WhisperOptions, wavPath: string): Promise<Transcript> {
  await run(opts.whisperPath, whisperArgs(opts, wavPath));
  return parseWhisperOutput(await readFile(`${opts.outBase}.json`));
}
