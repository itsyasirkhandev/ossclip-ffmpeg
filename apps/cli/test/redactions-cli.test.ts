import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { loadConfig, type OcrWorkerLike, type Redaction } from "@ossclip/core";
import {
  compileRedactPattern,
  formatRedactionStatus,
  mergeRedactions,
  produce,
  redactStyleFlag,
} from "../src/produce";
import { recordedProduceArgs } from "../src/replay-argv";

const { ffmpegPath: ffmpegBin, ffprobePath: ffprobeBin } = loadConfig();

const hasFfmpeg = (() => {
  try {
    execFileSync(ffmpegBin, ["-version"], { stdio: "ignore" });
    execFileSync(ffprobeBin, ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

const parseProduceFlags = async (argv: string[]): Promise<Record<string, unknown>> => {
  const { buildProgram } = await import("../src/program");
  const program = buildProgram();
  for (const cmd of [program, ...program.commands]) {
    cmd.exitOverride();
    cmd.configureOutput({ writeErr() {} });
  }
  let captured: Record<string, unknown> = {};
  const produceCmd = program.commands.find((c) => c.name() === "produce");
  if (!produceCmd) throw new Error("missing produce command");
  produceCmd.action((input: string | undefined, opts: Record<string, unknown>) => {
    captured = { input, ...opts };
  });
  await program.parseAsync(["node", "ossclip", ...argv]);
  return captured;
};

describe("redaction CLI flags", () => {
  it("auto-redact is OFF by default with style blur; --redact enables it and --no-redact disables it", async () => {
    const bare = await parseProduceFlags(["produce", "./take.mp4"]);
    expect(bare.redact).toBeUndefined();
    expect(bare.redactStyle).toBe("blur");
    expect(bare.redactText).toBeUndefined();
    expect(bare.redactPattern).toBeUndefined();

    const on = await parseProduceFlags(["produce", "./take.mp4", "--redact"]);
    expect(on.redact).toBe(true);

    const off = await parseProduceFlags(["produce", "./take.mp4", "--no-redact"]);
    expect(off.redact).toBe(false);
  });

  it("parses valid --redact-style values and rejects typos without coercing", async () => {
    expect((await parseProduceFlags(["produce", "./take.mp4", "--redact-style", "pixelate"])).redactStyle).toBe(
      "pixelate",
    );
    expect((await parseProduceFlags(["produce", "./take.mp4", "--redact-style", "solid"])).redactStyle).toBe(
      "solid",
    );
    await expect(
      parseProduceFlags(["produce", "./take.mp4", "--redact-style", "blr"]),
    ).rejects.toThrow(/--redact-style wants one of blur, pixelate, solid/);
  });

  it("collects repeatable --redact-text values without splitting commas", async () => {
    const opts = await parseProduceFlags([
      "produce",
      "./take.mp4",
      "--redact-text",
      "secret,with,commas",
      "--redact-text",
      "another_secret",
    ]);
    expect(opts.redactText).toEqual(["secret,with,commas", "another_secret"]);
  });

  it("collects repeatable --redact-pattern regexes and rejects invalid patterns clearly", async () => {
    const opts = await parseProduceFlags([
      "produce",
      "./take.mp4",
      "--redact-pattern",
      "tok_[0-9]+",
      "--redact-pattern",
      "KEY=([A-Z0-9]+)",
    ]);
    expect(opts.redactPattern).toEqual(["tok_[0-9]+", "KEY=([A-Z0-9]+)"]);

    await expect(
      parseProduceFlags(["produce", "./take.mp4", "--redact-pattern", "[unclosed"]),
    ).rejects.toThrow(/--redact-pattern invalid regex/);
  });

  it("preserves redaction flags through recordedProduceArgs", () => {
    const typed = [
      "produce",
      "./take.mp4",
      "--no-redact",
      "--redact-style",
      "solid",
      "--redact-text",
      "a,b",
      "--redact-pattern",
      "tok_[0-9]+",
    ];
    const original = process.argv;
    process.argv = ["node", "ossclip", ...typed];
    try {
      expect(recordedProduceArgs({})).toEqual(typed);
    } finally {
      process.argv = original;
    }
  });
});

describe("redaction pure helpers", () => {
  it("redactStyleFlag trims valid values and throws on unknown style", () => {
    expect(redactStyleFlag(" blur ")).toBe("blur");
    expect(redactStyleFlag("pixelate")).toBe("pixelate");
    expect(redactStyleFlag("solid")).toBe("solid");
    expect(() => redactStyleFlag("mosaic")).toThrow(/--redact-style/);
  });

  it("compileRedactPattern validates and compiles regex strings", () => {
    const re = compileRedactPattern("MY_TOK_[0-9]{4}");
    expect(re.test("MY_TOK_1234")).toBe(true);
    expect(() => compileRedactPattern("")).toThrow(/non-empty/);
    expect(() => compileRedactPattern("(")).toThrow(/--redact-pattern invalid regex/);
  });

  it("mergeRedactions lets manual overrides replace matching auto ids and keeps distinct entries", () => {
    const auto: Redaction[] = [
      {
        id: "redact-auto-0",
        srcStart: 0,
        srcEnd: 2,
        rect: { x: 0.1, y: 0.1, w: 0.2, h: 0.05 },
        style: "blur",
        source: "auto",
      },
      {
        id: "redact-auto-1",
        srcStart: 3,
        srcEnd: 5,
        rect: { x: 0.2, y: 0.3, w: 0.2, h: 0.05 },
        style: "blur",
        source: "auto",
      },
    ];
    const manual: Redaction[] = [
      {
        id: "redact-auto-0",
        srcStart: 0,
        srcEnd: 2,
        rect: { x: 0.1, y: 0.1, w: 0.25, h: 0.06 },
        style: "solid",
        source: "manual",
      },
      {
        id: "manual-1",
        srcStart: 4,
        srcEnd: 6,
        rect: { x: 0.5, y: 0.5, w: 0.1, h: 0.05 },
        style: "pixelate",
        source: "manual",
      },
    ];
    const merged = mergeRedactions(auto, manual);
    expect(merged.map((r) => r.id)).toEqual(["redact-auto-1", "redact-auto-0", "manual-1"]);
    expect(merged.find((r) => r.id === "redact-auto-0")?.style).toBe("solid");
  });

  it("formatRedactionStatus covers off, none found, cut away, manual, and active styles", () => {
    expect(formatRedactionStatus({ enabled: false, autoCount: 0, resolved: [] })).toBe(
      "▸ redactions: off (--redact to scan)",
    );
    expect(formatRedactionStatus({ enabled: true, autoCount: 0, resolved: [] })).toBe(
      "▸ redactions: none found",
    );
    expect(formatRedactionStatus({ enabled: true, autoCount: 2, resolved: [] })).toBe(
      "▸ redactions: 2 detected in cut footage, 0 in output",
    );
    const sample = {
      id: "r1",
      outStart: 0,
      outEnd: 1,
      rect: { x: 0.1, y: 0.1, w: 0.2, h: 0.05 },
      style: "blur" as const,
    };
    expect(formatRedactionStatus({ enabled: true, autoCount: 1, resolved: [sample] })).toBe(
      "▸ redactions: 1 region(s) blurred (blur)",
    );
    expect(
      formatRedactionStatus({
        enabled: true,
        autoCount: 1,
        resolved: [{ ...sample, style: "pixelate" }],
      }),
    ).toBe("▸ redactions: 1 region(s) pixelated (pixelate)");
    expect(formatRedactionStatus({ enabled: false, autoCount: 0, resolved: [sample] })).toBe(
      "▸ redactions: 1 manual region(s) (blur)",
    );
  });
});

describe.skipIf(!hasFfmpeg)("produce() redaction wiring end to end", () => {
  let dir: string;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "ossclip-redactions-cli-"));
    // 4-second video with silence at 1.2..2.2s so TimeMap removes a slice and
    // we verify source->output TimeMap projection on resolved redactions.
    execFileSync(ffmpegBin, [
      "-v", "error",
      "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=30:duration=4",
      "-f", "lavfi", "-i", "sine=frequency=440:duration=1.2",
      "-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono:d=1.2",
      "-f", "lavfi", "-i", "sine=frequency=440:duration=1.6",
      "-filter_complex", "[1:a][2:a][3:a]concat=n=3:v=0:a=1[a]",
      "-map", "0:v", "-map", "[a]",
      "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac",
      "-shortest", "-y", join(dir, "take.mp4"),
    ]);
    writeFileSync(
      join(dir, "transcript.json"),
      JSON.stringify({
        language: "en",
        words: [
          { text: "hello", start: 0.2, end: 0.8 },
          { text: "world", start: 2.6, end: 3.4 },
        ],
      }),
    );
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const makeWorker = (words: Array<{ text: string; x0: number; y0: number; x1: number; y1: number }>): (() => Promise<OcrWorkerLike>) => {
    return async () => ({
      recognize: async () => ({
        data: {
          blocks: [
            {
              paragraphs: [
                {
                  lines: [
                    {
                      words: words.map((w) => ({
                        text: w.text,
                        confidence: 95,
                        bbox: { x0: w.x0, y0: w.y0, x1: w.x1, y1: w.y1 },
                      })),
                    },
                  ],
                },
              ],
            },
          ],
        },
      }),
      terminate: async () => {},
    });
  };

  it(
    "auto-detects secrets when --redact is enabled, writes production.redactions, and resolves TimeMap props",
    async () => {
      const logs: string[] = [];
      const spy = vi
        .spyOn(console, "log")
        .mockImplementation((...args: unknown[]) => void logs.push(args.join(" ")));
      try {
        const result = await produce(join(dir, "take.mp4"), {
          cleanup: "standard",
          render: false,
          mezzanine: false,
          redact: true,
          transcript: join(dir, "transcript.json"),
          workdir: join(dir, "work-auto"),
          createOcrWorker: makeWorker([
            { text: "sk-proj-1234567890abcdefghij", x0: 64, y0: 72, x1: 320, y1: 96 },
          ]),
        });
        const production = JSON.parse(
          readFileSync(join(result.workdir, "production.json"), "utf8"),
        ) as { redactions?: Redaction[] };
        const props = JSON.parse(
          readFileSync(join(result.workdir, "render-props.json"), "utf8"),
        ) as { redactions?: Array<{ id: string; outStart: number; outEnd: number; style: string }> };

        expect(production.redactions?.length).toBeGreaterThan(0);
        expect(production.redactions![0]!.style).toBe("blur");
        expect(props.redactions?.length).toBeGreaterThan(0);
        expect(props.redactions![0]!.style).toBe("blur");
        expect(logs.some((l) => l.includes("▸ redactions:") && l.includes("blurred (blur)"))).toBe(
          true,
        );
      } finally {
        spy.mockRestore();
      }
    },
    120_000,
  );

  it(
    "supports custom --redact-text (with commas), --redact-pattern, and --redact-style pixelate",
    async () => {
      const spy = vi.spyOn(console, "log").mockImplementation(() => {});
      try {
        const result = await produce(join(dir, "take.mp4"), {
          cleanup: "standard",
          render: false,
          mezzanine: false,
          transcript: join(dir, "transcript.json"),
          workdir: join(dir, "work-custom"),
          redact: true,
          redactStyle: "pixelate",
          redactText: ["super,secret"],
          redactPattern: ["MYTOK_[A-Z0-9]{6}"],
          createOcrWorker: makeWorker([
            { text: "super,secret", x0: 40, y0: 40, x1: 200, y1: 64 },
            { text: "MYTOK_ABC123", x0: 40, y0: 120, x1: 240, y1: 144 },
          ]),
        });
        const props = JSON.parse(
          readFileSync(join(result.workdir, "render-props.json"), "utf8"),
        ) as { redactions?: Array<{ style: string }> };
        expect(props.redactions?.length).toBeGreaterThanOrEqual(2);
        expect(props.redactions!.every((r) => r.style === "pixelate")).toBe(true);
      } finally {
        spy.mockRestore();
      }
    },
    120_000,
  );

  it(
    "omits redactions from render-props.json and production.json when 0 secrets are found or OCR degrades offline",
    async () => {
      const logs: string[] = [];
      const spy = vi
        .spyOn(console, "log")
        .mockImplementation((...args: unknown[]) => void logs.push(args.join(" ")));
      try {
        const clean = await produce(join(dir, "take.mp4"), {
          cleanup: "standard",
          render: false,
          mezzanine: false,
          redact: true,
          transcript: join(dir, "transcript.json"),
          workdir: join(dir, "work-clean"),
          createOcrWorker: makeWorker([{ text: "hello", x0: 20, y0: 20, x1: 100, y1: 40 }]),
        });
        const cleanProd = JSON.parse(
          readFileSync(join(clean.workdir, "production.json"), "utf8"),
        ) as Record<string, unknown>;
        const cleanProps = JSON.parse(
          readFileSync(join(clean.workdir, "render-props.json"), "utf8"),
        ) as Record<string, unknown>;
        expect("redactions" in cleanProd).toBe(false);
        expect("redactions" in cleanProps).toBe(false);
        expect(logs).toContain("▸ redactions: none found");

        // Also prove OCR worker initialization failure degrades gracefully without failing produce().
        logs.length = 0;
        const degraded = await produce(join(dir, "take.mp4"), {
          cleanup: "standard",
          render: false,
          mezzanine: false,
          redact: true,
          transcript: join(dir, "transcript.json"),
          workdir: join(dir, "work-degraded"),
          createOcrWorker: async () => {
            throw new Error("missing eng.traineddata");
          },
        });
        const degProps = JSON.parse(
          readFileSync(join(degraded.workdir, "render-props.json"), "utf8"),
        ) as Record<string, unknown>;
        expect("redactions" in degProps).toBe(false);
        expect(logs.some((l) => l.includes("⚠ redactions:") && l.includes("missing eng.traineddata"))).toBe(
          true,
        );
        expect(logs).toContain("▸ redactions: none found");
      } finally {
        spy.mockRestore();
      }
    },
    120_000,
  );

  it(
    "skips OCR by default (and under --no-redact) while still resolving manual overrideDoc.redactions",
    async () => {
      const workRoot = join(dir, "work-manual-override");
      const workerSpy = vi.fn(makeWorker([]));
      const logs: string[] = [];
      const spy = vi
        .spyOn(console, "log")
        .mockImplementation((...args: unknown[]) => void logs.push(args.join(" ")));
      try {
        // First run omits `redact` (default OFF) and creates the derived workdir;
        // second run reads overrides.json from that exact workdir.
        const first = await produce(join(dir, "take.mp4"), {
          cleanup: "standard",
          render: false,
          mezzanine: false,
          transcript: join(dir, "transcript.json"),
          workdir: workRoot,
          createOcrWorker: workerSpy,
        });
        expect(workerSpy).not.toHaveBeenCalled();
        expect(logs).toContain("▸ redactions: off (--redact to scan)");

        writeFileSync(
          join(first.workdir, "overrides.json"),
          JSON.stringify({
            version: 1,
            scenes: {},
            theme: {},
            captions: {},
            cuts: [],
            splits: [],
            redactions: [
              {
                id: "manual-1",
                srcStart: 0.1,
                srcEnd: 3.5,
                rect: { x: 0.15, y: 0.2, w: 0.3, h: 0.08 },
                style: "solid",
                source: "manual",
              },
            ],
          }),
        );

        logs.length = 0;
        const result = await produce(join(dir, "take.mp4"), {
          cleanup: "standard",
          render: false,
          mezzanine: false,
          transcript: join(dir, "transcript.json"),
          workdir: workRoot,
          redact: false,
          createOcrWorker: workerSpy,
        });
        expect(workerSpy).not.toHaveBeenCalled();
        const production = JSON.parse(
          readFileSync(join(result.workdir, "production.json"), "utf8"),
        ) as Record<string, unknown>;
        const props = JSON.parse(
          readFileSync(join(result.workdir, "render-props.json"), "utf8"),
        ) as { redactions?: Array<{ id: string; style: string; outStart: number; outEnd: number }> };
        expect("redactions" in production).toBe(false);
        expect(props.redactions?.length).toBeGreaterThan(0);
        expect(props.redactions![0]!.id).toBe("manual-1");
        expect(props.redactions![0]!.style).toBe("solid");
        expect(logs.some((l) => l.includes("manual region(s) (solid)"))).toBe(true);
      } finally {
        spy.mockRestore();
      }
    },
    120_000,
  );
});
