import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExecResult } from "../src/exec";

const runMock = vi.fn<
  (bin: string, args: string[], opts?: Record<string, unknown>) => Promise<ExecResult>
>();

vi.mock("../src/exec", () => ({
  run: (...args: Parameters<typeof runMock>) => runMock(...args),
}));

import {
  DEFAULT_MATCH_PAD_FRAC,
  RedactionSchema,
  buildSelectFrameExpr,
  detectRedactions,
  matchSecretTokens,
  mergeDetectionFrames,
  parseShowinfoPtsTimes,
  parseTesseractWords,
  resolveRedactions,
  selectChangedFrameIndices,
  type OcrWorkerLike,
  type TesseractPageLike,
} from "../src/index";

/** Build a minimal 24-byte PNG header with exact IHDR width/height. */
function makePngHeader(width: number, height: number): Buffer {
  const buf = Buffer.alloc(24);
  buf[0] = 0x89;
  buf[1] = 0x50;
  buf[2] = 0x4e;
  buf[3] = 0x47;
  buf[4] = 0x0d;
  buf[5] = 0x0a;
  buf[6] = 0x1a;
  buf[7] = 0x0a;
  buf.writeUInt32BE(13, 8);
  buf.write("IHDR", 12, "ascii");
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  return buf;
}

/** Extract the `-y <pattern>` directory from ffmpeg args and populate PNG frames. */
function stubFfmpegFrames(
  framePayloads: Buffer[],
  onSpawn?: (tmpDir: string) => void,
) {
  runMock.mockImplementation(async (_bin, args) => {
    const yIdx = args.indexOf("-y");
    const pattern = yIdx >= 0 ? args[yIdx + 1]! : args[args.length - 1]!;
    const outDir = dirname(pattern);
    onSpawn?.(outDir);
    for (let i = 0; i < framePayloads.length; i++) {
      const name = `frame-${String(i + 1).padStart(6, "0")}.png`;
      writeFileSync(join(outDir, name), framePayloads[i]!);
    }
    return { stdout: "", stderr: "" };
  });
}

describe("parseTesseractWords", () => {
  it("extracts and normalizes word boxes from Tesseract blocks while filtering noise", () => {
    const page: TesseractPageLike = {
      blocks: [
        {
          paragraphs: [
            {
              lines: [
                {
                  words: [
                    {
                      text: "Bearer",
                      confidence: 95,
                      bbox: { x0: 100, y0: 200, x1: 220, y1: 230 },
                    },
                    {
                      text: "sk-proj-1234567890abcdefghij",
                      confidence: 91,
                      bbox: { x0: 240, y0: 200, x1: 960, y1: 230 },
                    },
                    {
                      text: "   ",
                      confidence: 80,
                      bbox: { x0: 0, y0: 0, x1: 10, y1: 10 },
                    },
                    {
                      text: "zero-area",
                      confidence: 80,
                      bbox: { x0: 50, y0: 50, x1: 50, y1: 60 },
                    },
                    {
                      text: "low-conf",
                      confidence: 20,
                      bbox: { x0: 10, y0: 10, x1: 50, y1: 30 },
                    },
                  ],
                },
                {
                  words: [
                    {
                      text: "clamped",
                      confidence: 88,
                      bbox: { x0: -20, y0: 980, x1: 2000, y1: 1120 },
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };

    const words = parseTesseractWords(page, 1920, 1080, { minConfidence: 50 });
    expect(words).toHaveLength(3);
    expect(words[0]).toEqual({
      text: "Bearer",
      x: 100 / 1920,
      y: 200 / 1080,
      w: 120 / 1920,
      h: 30 / 1080,
      conf: 95,
      lineId: "0:0:0",
    });
    expect(words[1]).toEqual({
      text: "sk-proj-1234567890abcdefghij",
      x: 240 / 1920,
      y: 200 / 1080,
      w: 720 / 1920,
      h: 30 / 1080,
      conf: 91,
      lineId: "0:0:0",
    });
    expect(words[2]).toEqual({
      text: "clamped",
      x: 0,
      y: 980 / 1080,
      w: 1,
      h: 100 / 1080,
      conf: 88,
      lineId: "0:0:1",
    });
  });

  it("extracts word boxes from Tesseract TSV output and ignores non-word rows", () => {
    const tsv = [
      "level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext",
      "1\t1\t0\t0\t0\t0\t0\t0\t1000\t500\t-1\t",
      "4\t1\t1\t1\t1\t0\t50\t100\t400\t20\t-1\t",
      "5\t1\t1\t1\t1\t1\t50\t100\t120\t20\t96.5\tOPENAI_API_KEY=sk-proj-secretvalue12345678",
      "5\t1\t1\t1\t2\t1\t50\t140\t80\t20\t-1\tignored-marker",
      "5\t1\t1\t1\t2\t2\t140\t140\t100\t20\t84\tpublic_label",
    ].join("\r\n");

    const words = parseTesseractWords({ blocks: null, tsv }, 1000, 500);
    expect(words).toEqual([
      {
        text: "OPENAI_API_KEY=sk-proj-secretvalue12345678",
        x: 0.05,
        y: 0.2,
        w: 0.12,
        h: 0.04,
        conf: 96.5,
        lineId: "1:1:1:1",
      },
      {
        text: "public_label",
        x: 0.14,
        y: 0.28,
        w: 0.1,
        h: 0.04,
        conf: 84,
        lineId: "1:1:1:2",
      },
    ]);
  });

  it("returns [] for invalid dimensions or empty OCR payloads", () => {
    expect(parseTesseractWords({ blocks: [], tsv: null }, 0, 1080)).toEqual([]);
    expect(parseTesseractWords("", 1920, 1080)).toEqual([]);
    expect(parseTesseractWords({ blocks: null, tsv: null }, 1920, 1080)).toEqual([]);
  });
});

describe("detectRedactions", () => {
  let workDir: string;

  beforeEach(() => {
    workDir = mkdtempSync(join(tmpdir(), "ossclip-redact-test-"));
    runMock.mockReset();
  });

  afterEach(() => {
    rmSync(workDir, { recursive: true, force: true });
  });

  it("re-exports core redaction contract helpers from @ossclip/core index", () => {
    expect(typeof detectRedactions).toBe("function");
    expect(typeof parseTesseractWords).toBe("function");
    expect(typeof matchSecretTokens).toBe("function");
    expect(typeof mergeDetectionFrames).toBe("function");
    expect(typeof resolveRedactions).toBe("function");
    expect(RedactionSchema).toBeDefined();
  });

  it("detects default secrets across consecutive frames, reads PNG dimensions, and cleans up temp dir", async () => {
    let observedTmpDir = "";
    const png1280 = makePngHeader(1280, 720);
    stubFfmpegFrames([png1280, png1280, png1280], (dir) => {
      observedTmpDir = dir;
    });

    const pagesByCall: TesseractPageLike[] = [
      // Frame 0 (t=0): API key on line
      {
        blocks: [
          {
            paragraphs: [
              {
                lines: [
                  {
                    words: [
                      {
                        text: "ANTHROPIC_API_KEY=sk-ant-api03-1234567890abcdef",
                        confidence: 94,
                        bbox: { x0: 128, y0: 144, x1: 640, y1: 180 },
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
      // Frame 1 (t=1): same secret slightly shifted
      {
        blocks: [
          {
            paragraphs: [
              {
                lines: [
                  {
                    words: [
                      {
                        text: "ANTHROPIC_API_KEY=sk-ant-api03-1234567890abcdef",
                        confidence: 92,
                        bbox: { x0: 130, y0: 144, x1: 642, y1: 180 },
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
      // Frame 2 (t=2): no secrets
      {
        blocks: [
          {
            paragraphs: [
              {
                lines: [
                  {
                    words: [
                      {
                        text: "Hello",
                        confidence: 95,
                        bbox: { x0: 100, y0: 100, x1: 200, y1: 130 },
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    ];

    let callIdx = 0;
    const terminate = vi.fn(async () => ({}));
    const recognize = vi.fn(async () => ({
      data: pagesByCall[callIdx++]!,
    }));

    const result = await detectRedactions(
      { ffmpegPath: "ffmpeg" },
      "/fake/video.mp4",
      { width: 1920, height: 1080, duration: 3 },
      {
        cacheDir: workDir,
        style: "pixelate",
        createOcrWorker: async () => ({ recognize, terminate }),
      },
    );

    expect(result.cached).toBe(false);
    expect(result.framesSampled).toBe(3);
    expect(result.warning).toBeUndefined();
    expect(result.redactions).toHaveLength(1);

    const r = result.redactions[0]!;
    expect(r.style).toBe("pixelate");
    expect(r.source).toBe("auto");
    expect(r.srcStart).toBe(0);
    expect(r.srcEnd).toBeCloseTo(1.25, 5);
    // Only the VALUE portion after `ANTHROPIC_API_KEY=` should be targeted,
    // normalized against the actual PNG IHDR dimensions (1280x720).
    expect(r.rect.x).toBeGreaterThan(128 / 1280);
    expect(r.rect.y).toBeCloseTo(144 / 720 - DEFAULT_MATCH_PAD_FRAC, 3);
    expect(terminate).toHaveBeenCalledTimes(1);
    expect(observedTmpDir).not.toBe("");
    expect(existsSync(observedTmpDir)).toBe(false);
  });

  it("matches custom --redact-text and --redact-pattern values", async () => {
    stubFfmpegFrames([makePngHeader(1000, 500)]);
    const worker: OcrWorkerLike = {
      recognize: async () => ({
        data: {
          blocks: [
            {
              paragraphs: [
                {
                  lines: [
                    {
                      words: [
                        {
                          text: "acme,secret-42",
                          confidence: 90,
                          bbox: { x0: 100, y0: 100, x1: 300, y1: 120 },
                        },
                        {
                          text: "CORP-9876",
                          confidence: 90,
                          bbox: { x0: 400, y0: 100, x1: 550, y1: 120 },
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
      }),
      terminate: async () => ({}),
    };

    const result = await detectRedactions(
      { ffmpegPath: "ffmpeg" },
      "/fake/video.mp4",
      { width: 1000, height: 500, duration: 1 },
      {
        texts: ["acme,secret-42"],
        patterns: [/\bCORP-\d{4}\b/],
        createOcrWorker: async () => worker,
      },
    );

    expect(result.redactions).toHaveLength(2);
    expect(result.redactions[0]!.rect.x).toBeCloseTo(0.1 - DEFAULT_MATCH_PAD_FRAC, 5);
    expect(result.redactions[1]!.rect.x).toBeCloseTo(0.4 - DEFAULT_MATCH_PAD_FRAC, 5);
  });

  it("caches OCR observations and handles cache hit, option-change re-match, and cache miss", async () => {
    stubFfmpegFrames([makePngHeader(1000, 500)]);
    const createOcrWorker = vi.fn(async (): Promise<OcrWorkerLike> => ({
      recognize: async () => ({
        data: {
          blocks: [
            {
              paragraphs: [
                {
                  lines: [
                    {
                      words: [
                        {
                          text: "sk-proj-1234567890abcdefghij",
                          confidence: 95,
                          bbox: { x0: 100, y0: 100, x1: 400, y1: 120 },
                        },
                        {
                          text: "my-custom-literal",
                          confidence: 95,
                          bbox: { x0: 100, y0: 200, x1: 350, y1: 220 },
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
      }),
      terminate: async () => ({}),
    }));

    // 1. Cold run populates redactions.json
    const first = await detectRedactions(
      { ffmpegPath: "ffmpeg" },
      "/fake/video.mp4",
      { width: 1000, height: 500, duration: 1 },
      { cacheDir: workDir, createOcrWorker },
    );
    expect(first.cached).toBe(false);
    expect(first.redactions).toHaveLength(1);
    expect(runMock).toHaveBeenCalledTimes(1);
    expect(createOcrWorker).toHaveBeenCalledTimes(1);
    expect(existsSync(join(workDir, "redactions.json"))).toBe(true);

    // 2. Identical options -> instant cache hit, neither ffmpeg nor OCR runs
    const second = await detectRedactions(
      { ffmpegPath: "ffmpeg" },
      "/fake/video.mp4",
      { width: 1000, height: 500, duration: 1 },
      { cacheDir: workDir, createOcrWorker },
    );
    expect(second.cached).toBe(true);
    expect(second.redactions).toEqual(first.redactions);
    expect(runMock).toHaveBeenCalledTimes(1);
    expect(createOcrWorker).toHaveBeenCalledTimes(1);

    // 3. Changing --redact-text / style re-matches from cached raw OCR observations
    const third = await detectRedactions(
      { ffmpegPath: "ffmpeg" },
      "/fake/video.mp4",
      { width: 1000, height: 500, duration: 1 },
      {
        cacheDir: workDir,
        texts: ["my-custom-literal"],
        style: "solid",
        createOcrWorker,
      },
    );
    expect(third.cached).toBe(true);
    expect(third.redactions).toHaveLength(2);
    expect(third.redactions.every((r) => r.style === "solid")).toBe(true);
    expect(runMock).toHaveBeenCalledTimes(1);
    expect(createOcrWorker).toHaveBeenCalledTimes(1);

    // 4. Changing cacheTag invalidates frame cache and re-runs ffmpeg + OCR
    const fourth = await detectRedactions(
      { ffmpegPath: "ffmpeg" },
      "/fake/video.mp4",
      { width: 1000, height: 500, duration: 1 },
      { cacheDir: workDir, cacheTag: "re-baked", createOcrWorker },
    );
    expect(fourth.cached).toBe(false);
    expect(runMock).toHaveBeenCalledTimes(2);
    expect(createOcrWorker).toHaveBeenCalledTimes(2);

    // 5. Stale CACHE_VERSION or corrupt JSON triggers fresh OCR
    const parsed = JSON.parse(readFileSync(join(workDir, "redactions.json"), "utf8")) as Record<
      string,
      unknown
    >;
    writeFileSync(join(workDir, "redactions.json"), JSON.stringify({ ...parsed, version: 999 }));
    const fifth = await detectRedactions(
      { ffmpegPath: "ffmpeg" },
      "/fake/video.mp4",
      { width: 1000, height: 500, duration: 1 },
      { cacheDir: workDir, cacheTag: "re-baked", createOcrWorker },
    );
    expect(fifth.cached).toBe(false);
    expect(runMock).toHaveBeenCalledTimes(3);
    expect(createOcrWorker).toHaveBeenCalledTimes(3);
  });

  it("degrades gracefully when ffmpeg fails, OCR init fails, or recognize throws", async () => {
    // 1. ffmpeg failure -> empty redactions + warning, no cache written
    runMock.mockRejectedValueOnce(new Error("ffmpeg exited 1"));
    const ffmpegFail = await detectRedactions(
      { ffmpegPath: "ffmpeg" },
      "/fake/missing.mp4",
      { width: 1920, height: 1080, duration: 5 },
      { cacheDir: workDir },
    );
    expect(ffmpegFail.redactions).toEqual([]);
    expect(ffmpegFail.framesSampled).toBe(0);
    expect(ffmpegFail.warning).toContain("ffmpeg exited 1");
    expect(existsSync(join(workDir, "redactions.json"))).toBe(false);

    // 2. OCR worker initialization failure (e.g. offline/missing traineddata)
    let tmpDirOnWorkerFail = "";
    stubFfmpegFrames([makePngHeader(1000, 500)], (dir) => {
      tmpDirOnWorkerFail = dir;
    });
    const initFail = await detectRedactions(
      { ffmpegPath: "ffmpeg" },
      "/fake/video.mp4",
      { width: 1000, height: 500, duration: 1 },
      {
        cacheDir: workDir,
        createOcrWorker: async () => {
          throw new Error("traineddata missing");
        },
      },
    );
    expect(initFail.redactions).toEqual([]);
    expect(initFail.framesSampled).toBe(1);
    expect(initFail.warning).toContain("traineddata missing");
    expect(existsSync(tmpDirOnWorkerFail)).toBe(false);
    expect(existsSync(join(workDir, "redactions.json"))).toBe(false);

    // 3. worker.recognize failure on all frames -> terminates worker, no cache written
    stubFfmpegFrames([makePngHeader(1000, 500)]);
    const terminate = vi.fn(async () => ({}));
    const recFail = await detectRedactions(
      { ffmpegPath: "ffmpeg" },
      "/fake/video.mp4",
      { width: 1000, height: 500, duration: 1 },
      {
        cacheDir: workDir,
        createOcrWorker: async () => ({
          recognize: async () => {
            throw new Error("wasm crash");
          },
          terminate,
        }),
      },
    );
    expect(recFail.redactions).toEqual([]);
    expect(recFail.warning).toContain("wasm crash");
    expect(terminate).toHaveBeenCalledTimes(1);
    expect(existsSync(join(workDir, "redactions.json"))).toBe(false);

    // 4. Zero-duration probe short-circuits cleanly
    const zeroProbe = await detectRedactions(
      { ffmpegPath: "ffmpeg" },
      "/fake/video.mp4",
      { width: 1920, height: 1080, duration: 0 },
    );
    expect(zeroProbe).toEqual({ redactions: [], framesSampled: 0, cached: false });
  });

  it("picks visual-change keyframes via whole-frame and 8x6 tile diff and holds spans across static frames", async () => {
    const w = 320;
    const h = 180;
    const frameBytes = w * h;
    const f0 = Buffer.alloc(frameBytes, 20);
    const f1 = Buffer.alloc(frameBytes, 20); // identical static frame -> skipped
    const f2 = Buffer.alloc(frameBytes, 20);
    // Localized token swap inside one tile (whole-frame MAD ~0.7 < 0.8, tile MAD ~34 >= 4.0)
    for (let y = 60; y < 70; y++) {
      for (let x = 100; x < 160; x++) f2[y * w + x] = 220;
    }
    const f3 = Buffer.from(f2); // static after change -> skipped
    const f4 = Buffer.alloc(frameBytes, 20); // secret gone -> picked

    const raw = Buffer.concat([f0, f1, f2, f3, f4]);
    const times = [0, 0.25, 0.5, 0.75, 1.0];
    expect(selectChangedFrameIndices(raw, w, h, times)).toEqual([0, 2, 4]);

    const showinfoStderr = times
      .map((t, idx) => `[Parsed_showinfo_3 @ 0x1] n:${idx} pts:${idx * 100} pts_time:${t}`)
      .join("\n");
    expect(parseShowinfoPtsTimes(showinfoStderr)).toEqual(times);

    const png1280 = makePngHeader(1280, 720);
    runMock.mockImplementation(async (_bin, args) => {
      const yIdx = args.indexOf("-y");
      const target = args[yIdx + 1]!;
      if (target.endsWith("diff.gray")) {
        writeFileSync(target, raw);
        return { stdout: "", stderr: showinfoStderr };
      }
      const outDir = dirname(target);
      for (let i = 0; i < 3; i++) {
        writeFileSync(join(outDir, `frame-${String(i + 1).padStart(6, "0")}.png`), png1280);
      }
      return { stdout: "", stderr: "" };
    });

    const pages: TesseractPageLike[] = [
      { blocks: [] },
      {
        blocks: [
          {
            paragraphs: [
              {
                lines: [
                  {
                    words: [
                      {
                        text: "zdG9zHuUbd27EeV20UImrOPkIQRXKNCzQ",
                        confidence: 35,
                        bbox: { x0: 400, y0: 300, x1: 800, y1: 325 },
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
      { blocks: [] },
    ];
    let idx = 0;
    const result = await detectRedactions(
      { ffmpegPath: "ffmpeg" },
      "/fake/video.mp4",
      { width: 1280, height: 720, duration: 1.5 },
      {
        cacheDir: workDir,
        createOcrWorker: async () => ({
          recognize: async () => ({ data: pages[idx++]! }),
          terminate: async () => ({}),
        }),
      },
    );

    expect(result.framesSampled).toBe(3);
    expect(result.redactions).toHaveLength(1);
    expect(result.redactions[0]!.srcStart).toBeCloseTo(0.43, 5);
    expect(result.redactions[0]!.srcEnd).toBeCloseTo(1.0, 5);
  });

  it("buildSelectFrameExpr balances large index lists to stay within FFmpeg recursion depth", () => {
    expect(buildSelectFrameExpr([])).toBe("0");
    expect(buildSelectFrameExpr([7])).toBe("eq(n,7)");
    expect(buildSelectFrameExpr([0, 10, 25])).toBe("(eq(n,0)+(eq(n,10)+eq(n,25)))");

    const many = Array.from({ length: 120 }, (_, i) => i * 10);
    const expr = buildSelectFrameExpr(many);
    let depth = 0;
    let maxDepth = 0;
    for (const ch of expr) {
      if (ch === "(") {
        depth++;
        if (depth > maxDepth) maxDepth = depth;
      } else if (ch === ")") {
        depth--;
      }
    }
    expect(depth).toBe(0);
    // Depth <= ceil(log2(120)) + 1 (the inner eq(n,X) parens) — well under FFmpeg's ~100 limit.
    expect(maxDepth).toBeLessThan(15);
    expect(expr).toContain("eq(n,0)");
    expect(expr).toContain("eq(n,1190)");
  });
});
