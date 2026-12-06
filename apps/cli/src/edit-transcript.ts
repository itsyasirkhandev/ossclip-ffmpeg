import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod/v4";
import {
  OverrideDocSchema,
  SegmentSchema,
  StoredRepairSchema,
  TranscriptSchema,
  WordSchema,
  livePreviewMap,
  mapFromKeptSpans,
  replayStoredRepairs,
  type KeptSpan,
  type Segment,
  type StoredRepair,
  type TimeMap,
  type Word,
} from "@ossclip/core";

const StoredRepairsSchema = z.array(StoredRepairSchema);

const KeptSpansSchema = z.array(
  z.object({
    srcIn: z.number(),
    srcOut: z.number(),
    outIn: z.number(),
    outOut: z.number(),
  }),
);

function parseStoredRepairs(production: Record<string, unknown>): StoredRepair[] | null {
  if (production.repairs === undefined) return [];
  const parsed = StoredRepairsSchema.safeParse(production.repairs);
  return parsed.success ? parsed.data : null;
}

function findTranscriptOffset(baseWords: readonly Word[], slicedWords: readonly Word[]): number {
  const first = slicedWords[0];
  let offset = first
    ? baseWords.findIndex((w) => w.start === first.start && w.text === first.text)
    : 0;
  if (offset === -1 && slicedWords.length === baseWords.length) offset = 0;
  return offset;
}

function wordsMatchExactly(a: readonly Word[], b: readonly Word[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((w, i) => {
    const p = b[i]!;
    return w.text === p.text && w.start === p.start && w.end === p.end;
  });
}

async function readJsonSafe(path: string): Promise<Record<string, unknown> | null> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function repairedWordsFromProduction(
  production: Record<string, unknown>,
  dictionary: string[] | undefined,
): Word[] | null {
  const recorded = z.array(WordSchema).safeParse(production.captionWords);
  if (recorded.success) return recorded.data;
  const parsedTranscript = TranscriptSchema.safeParse(production.transcript);
  const stored = parseStoredRepairs(production);
  if (!parsedTranscript.success || stored === null) return null;
  const applied = stored.filter((r) => r.applied === true);
  if (applied.length === 0) return parsedTranscript.data.words;
  const decided = replayStoredRepairs(
    parsedTranscript.data,
    applied,
    dictionary !== undefined ? { dictionary } : {},
  );
  return decided.applied.every((r) => r.applied) ? decided.transcript.words : null;
}

export async function withStoredRepairsForWorkdir(
  dir: string,
  raw: unknown,
  dictionary: string[] | undefined,
): Promise<unknown> {
  const base = TranscriptSchema.safeParse(raw);
  if (!base.success) return raw;
  const production = await readJsonSafe(join(dir, "production.json"));
  if (production === null) return raw;
  const sliced = TranscriptSchema.safeParse(production.transcript);
  if (!sliced.success) return raw;
  const offset = findTranscriptOffset(base.data.words, sliced.data.words);
  if (offset === -1) return raw;
  const caption = z.array(WordSchema).safeParse(production.captionWords);
  if (caption.success) {
    const span = base.data.words.slice(offset, offset + sliced.data.words.length);
    if (wordsMatchExactly(span, sliced.data.words)) {
      return {
        ...base.data,
        words: [
          ...base.data.words.slice(0, offset),
          ...caption.data,
          ...base.data.words.slice(offset + sliced.data.words.length),
        ],
      };
    }
  }
  const stored = parseStoredRepairs(production);
  if (stored === null || !stored.some((r) => r.applied === true)) return raw;
  return replayStoredRepairs(base.data, stored, {
    offset,
    ...(dictionary !== undefined ? { dictionary } : {}),
  }).transcript;
}

async function readKeptSpans(dir: string): Promise<KeptSpan[] | null> {
  const props = await readJsonSafe(join(dir, "render-props.json"));
  if (props === null) return null;
  const parsed = KeptSpansSchema.safeParse(props.spans);
  return parsed.success && parsed.data.length > 0 ? parsed.data : null;
}

async function readCutlistProposal(dir: string): Promise<Segment[]> {
  const production = await readJsonSafe(join(dir, "production.json"));
  if (production === null || !Array.isArray(production.cutlistProposed)) return [];
  const parsed = z.array(SegmentSchema).safeParse(production.cutlistProposed);
  return parsed.success ? parsed.data : [];
}

export async function heardMapForWorkdir(dir: string): Promise<TimeMap | null> {
  const spans = await readKeptSpans(dir);
  if (spans === null) return null;
  const [proposal, rawOverrides] = await Promise.all([
    readCutlistProposal(dir),
    readJsonSafe(join(dir, "overrides.json")),
  ]);
  if (rawOverrides !== null) {
    const doc = OverrideDocSchema.safeParse(rawOverrides);
    if (doc.success) {
      const live = livePreviewMap(proposal, doc.data.cleanup, doc.data.cuts, spans);
      if (live) return live.newMap;
    }
  }
  return mapFromKeptSpans(spans);
}

async function readRawTranscriptWords(dir: string): Promise<{ text: string; end?: number }[]> {
  const raw = await readJsonSafe(join(dir, "transcript.json"));
  if (raw === null || !Array.isArray(raw.words)) return [];
  return raw.words.flatMap((w) => {
    const o = w as { text?: unknown; end?: unknown } | null;
    if (typeof o?.text !== "string") return [];
    return typeof o.end === "number" && Number.isFinite(o.end)
      ? [{ text: o.text, end: o.end }]
      : [{ text: o.text }];
  });
}

export async function heardWordsForWorkdir(
  dir: string,
  dictionary: string[] | undefined,
): Promise<{ text: string; end?: number }[]> {
  const production = await readJsonSafe(join(dir, "production.json"));
  const repaired = production !== null ? repairedWordsFromProduction(production, dictionary) : null;
  if (repaired !== null && repaired.length > 0) {
    const map = await heardMapForWorkdir(dir);
    return map ? repaired.filter((w) => map.mapWord(w) !== null) : repaired;
  }
  return readRawTranscriptWords(dir);
}
