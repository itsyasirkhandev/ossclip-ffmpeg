import { existsSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import type { OcrWord } from "./redactions";

const TRAINEDDATA_TIMEOUT_MS = 8000;
const ENG_TRAINEDDATA_URL =
  "https://cdn.jsdelivr.net/npm/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz";

export interface TesseractWordLike {
  text: string;
  confidence?: number;
  bbox: {
    x0: number;
    y0: number;
    x1: number;
    y1: number;
  };
}

export interface TesseractLineLike {
  words: readonly TesseractWordLike[];
}

export interface TesseractParagraphLike {
  lines: readonly TesseractLineLike[];
}

export interface TesseractBlockLike {
  paragraphs: readonly TesseractParagraphLike[];
}

export interface TesseractPageLike {
  blocks?: readonly TesseractBlockLike[] | null;
  tsv?: string | null;
}

export interface OcrWorkerLike {
  recognize(
    image: string | Buffer,
    options?: Record<string, unknown>,
    output?: { blocks?: boolean; tsv?: boolean; text?: boolean },
  ): Promise<{ data: TesseractPageLike }>;
  setParameters?(params: Record<string, unknown>): Promise<unknown>;
  terminate(): Promise<unknown>;
}

export interface ParseTesseractWordsOptions {
  minConfidence?: number;
}

interface RawBoxInput {
  text: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  conf: number | undefined;
  lineId: string;
}

function isBoxValid(box: RawBoxInput, minConfidence: number): boolean {
  if (box.conf !== undefined && (!Number.isFinite(box.conf) || box.conf < minConfidence)) {
    return false;
  }
  return (
    Number.isFinite(box.x0) &&
    Number.isFinite(box.y0) &&
    Number.isFinite(box.x1) &&
    Number.isFinite(box.y1)
  );
}

function normalizeBoxWord(
  box: RawBoxInput,
  frameWidth: number,
  frameHeight: number,
  minConfidence: number,
): OcrWord | null {
  const trimmed = box.text.trim();
  if (!trimmed || !isBoxValid(box, minConfidence)) return null;

  const x0 = Math.max(0, Math.min(frameWidth, box.x0));
  const y0 = Math.max(0, Math.min(frameHeight, box.y0));
  const x1 = Math.max(0, Math.min(frameWidth, box.x1));
  const y1 = Math.max(0, Math.min(frameHeight, box.y1));
  if (x1 <= x0 || y1 <= y0) return null;

  return {
    text: trimmed,
    x: x0 / frameWidth,
    y: y0 / frameHeight,
    w: (x1 - x0) / frameWidth,
    h: (y1 - y0) / frameHeight,
    ...(box.conf !== undefined ? { conf: box.conf } : {}),
    lineId: box.lineId,
  };
}

function appendLineWords(
  words: OcrWord[],
  line: TesseractLineLike,
  lineId: string,
  frameWidth: number,
  frameHeight: number,
  minConfidence: number,
): void {
  for (const w of line.words) {
    const parsed = normalizeBoxWord(
      {
        text: w.text,
        x0: w.bbox.x0,
        y0: w.bbox.y0,
        x1: w.bbox.x1,
        y1: w.bbox.y1,
        conf: w.confidence,
        lineId,
      },
      frameWidth,
      frameHeight,
      minConfidence,
    );
    if (parsed) words.push(parsed);
  }
}

function parseTesseractBlocks(
  blocks: readonly TesseractBlockLike[],
  frameWidth: number,
  frameHeight: number,
  minConfidence: number,
): OcrWord[] {
  const words: OcrWord[] = [];
  for (let b = 0; b < blocks.length; b++) {
    const block = blocks[b]!;
    for (let p = 0; p < block.paragraphs.length; p++) {
      const para = block.paragraphs[p]!;
      for (let l = 0; l < para.lines.length; l++) {
        appendLineWords(
          words,
          para.lines[l]!,
          `${b}:${p}:${l}`,
          frameWidth,
          frameHeight,
          minConfidence,
        );
      }
    }
  }
  return words;
}

function parseTsvRow(
  rawLine: string,
  frameWidth: number,
  frameHeight: number,
  minConfidence: number,
): OcrWord | null {
  if (!rawLine) return null;
  const cols = rawLine.split("\t");
  if (cols.length < 12 || Number(cols[0]) !== 5) return null;
  const left = Number(cols[6]);
  const top = Number(cols[7]);
  const wPx = Number(cols[8]);
  const hPx = Number(cols[9]);
  if (!Number.isFinite(wPx) || !Number.isFinite(hPx) || wPx <= 0 || hPx <= 0) return null;
  return normalizeBoxWord(
    {
      text: cols.slice(11).join("\t"),
      x0: left,
      y0: top,
      x1: left + wPx,
      y1: top + hPx,
      conf: Number(cols[10]),
      lineId: `${cols[1]}:${cols[2]}:${cols[3]}:${cols[4]}`,
    },
    frameWidth,
    frameHeight,
    minConfidence,
  );
}

function parseTesseractTsv(
  tsv: string,
  frameWidth: number,
  frameHeight: number,
  minConfidence: number,
): OcrWord[] {
  const words: OcrWord[] = [];
  for (const rawLine of tsv.split(/\r?\n/)) {
    const parsed = parseTsvRow(rawLine, frameWidth, frameHeight, minConfidence);
    if (parsed) words.push(parsed);
  }
  return words;
}

export function parseTesseractWords(
  input: string | TesseractPageLike,
  frameWidth: number,
  frameHeight: number,
  opts: ParseTesseractWordsOptions = {},
): OcrWord[] {
  if (
    !Number.isFinite(frameWidth) ||
    !Number.isFinite(frameHeight) ||
    frameWidth <= 0 ||
    frameHeight <= 0
  ) {
    return [];
  }
  const minConfidence = opts.minConfidence ?? 0;

  if (typeof input === "string") {
    return parseTesseractTsv(input, frameWidth, frameHeight, minConfidence);
  }
  if (Array.isArray(input.blocks) && input.blocks.length > 0) {
    return parseTesseractBlocks(input.blocks, frameWidth, frameHeight, minConfidence);
  }
  if (typeof input.tsv === "string" && input.tsv.trim().length > 0) {
    return parseTesseractTsv(input.tsv, frameWidth, frameHeight, minConfidence);
  }
  return [];
}

export async function resolveTraineddataDir(override?: string): Promise<string> {
  if (override) {
    await mkdir(override, { recursive: true });
    return override;
  }
  const preferred = join(homedir(), ".clipyk", "tesseract");
  try {
    await mkdir(preferred, { recursive: true });
    return preferred;
  } catch {
    const fallback = join(tmpdir(), "clipyk-tesseract");
    await mkdir(fallback, { recursive: true });
    return fallback;
  }
}

export async function ensureEngTraineddata(cachePath: string): Promise<void> {
  const dest = join(cachePath, "eng.traineddata");
  if (existsSync(dest)) return;
  if (process.env.CLIPYK_OCR_OFFLINE === "1") {
    throw new Error("OCR traineddata unavailable (CLIPYK_OCR_OFFLINE=1)");
  }
  const resp = await fetch(ENG_TRAINEDDATA_URL, {
    signal: AbortSignal.timeout(TRAINEDDATA_TIMEOUT_MS),
  });
  if (!resp.ok) {
    throw new Error(`Failed to fetch eng.traineddata (${resp.status})`);
  }
  const raw = gunzipSync(Buffer.from(await resp.arrayBuffer()));
  const tmpFile = `${dest}.${process.pid}.tmp`;
  await writeFile(tmpFile, raw);
  await rename(tmpFile, dest);
}

export async function createDefaultOcrWorker(opts: {
  traineddataDir?: string;
  langPath?: string;
}): Promise<OcrWorkerLike> {
  const cachePath = await resolveTraineddataDir(opts.traineddataDir);
  if (!opts.langPath) await ensureEngTraineddata(cachePath);
  const { createWorker, PSM } = await import("tesseract.js");

  const worker = await new Promise<OcrWorkerLike>((resolve, reject) => {
    let settled = false;
    const fail = (err: unknown) => {
      if (settled) return;
      settled = true;
      reject(err instanceof Error ? err : new Error(String(err)));
    };
    createWorker("eng", undefined, {
      cachePath,
      ...(opts.langPath ? { langPath: opts.langPath } : {}),
      errorHandler: (err) => fail(err),
    })
      .then((w) => {
        if (settled) {
          void w.terminate().catch(() => {});
          return;
        }
        settled = true;
        resolve(w);
      })
      .catch(fail);
  });

  await worker.setParameters?.({ tessedit_pageseg_mode: PSM.SPARSE_TEXT }).catch(() => {});
  return worker;
}
