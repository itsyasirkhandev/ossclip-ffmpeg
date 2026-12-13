import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { COVER_PROVENANCE_BASENAME, CoverProvenanceSchema, defaultTheme } from "@ossclip/core";
import type { CoverProvenance } from "@ossclip/core";
import type { CoverCompProps } from "@ossclip/renderer";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import {
  COVER_FRAME_BASENAME,
  CoverRenderPropsSchema,
  coverBannerText,
  regenerateCover,
  type CoverSeams,
} from "../src/cover";

describe("coverBannerText", () => {
  const headline = "SIX MONTHS OF MAX, FREE";

  it("renders the headline when the source frame carries no title of its own", () => {
    for (const textSource of ["beatsheet", "user"] as const) {
      expect(coverBannerText({ text: headline, textSource, sourceTitled: false })).toEqual({
        text: headline,
      });
    }
  });

  // §34 unchanged for a GENERATED headline: two titles in one image is what
  // the rule is about, and this is the line produce has always printed.
  it("suppresses a generated headline against a titled frame, and says so", () => {
    const banner = coverBannerText({
      text: headline,
      textSource: "beatsheet",
      sourceTitled: true,
    });
    expect(banner.text).toBe("");
    expect(banner.note).toBe(
      "  ▸ source already has a title in this frame — shipping it without a banner",
    );
  });

  // The failure textSource: "user" exists to prevent: a headline typed via
  // `ossclip cover --text` silently erased by the next produce.
  it("keeps a user headline against a titled frame, and does not claim it shipped bare", () => {
    const banner = coverBannerText({ text: headline, textSource: "user", sourceTitled: true });
    expect(banner.text).toBe(headline);
    expect(banner.note).toContain("keeping your headline");
    expect(banner.note).toContain("--cover-text-reset");
    expect(banner.note).not.toContain("without a banner");
  });

  // Nothing to keep, so nothing to say about keeping it — the same reasoning
  // that stops coverTextHold holding an empty user text.
  it("treats a blank user headline as the suppression it already is", () => {
    expect(coverBannerText({ text: "  ", textSource: "user", sourceTitled: true })).toEqual({
      text: "",
      note: "  ▸ source already has a title in this frame — shipping it without a banner",
    });
  });
});

/** The provenance produce writes, as a plain object the tests reshape. */
function provenanceFixture(): CoverProvenance {
  return CoverProvenanceSchema.parse({
    version: 1,
    text: "SIX MONTHS OF MAX, FREE",
    textSource: "beatsheet",
    frame: {
      source: "source",
      timeSec: 12.4,
      face: { centerXFrac: 0.5, centerYFrac: 0.38, sizeFrac: 0.22 },
      hasFace: true,
      sharpness: 812.3,
      fileName: COVER_FRAME_BASENAME,
      sourceVideo: "mezzanine.mp4",
      cropVf: "crop=1080:1440:0:120",
    },
    size: { width: 1080, height: 1920 },
    out: "/out/Foo.ossclip.cover.jpg",
  });
}

/**
 * `regenerateCover` end to end on a real workdir, with every I/O seam
 * injected: no Remotion, no ffmpeg, no config read. The frame seams THROW by
 * default — that is how the text-only path proves it shells out to nothing,
 * which is the whole reason a headline change costs seconds.
 */
describe("regenerateCover", () => {
  let dir: string;
  let rendered: Array<{ props: CoverCompProps; opts: Record<string, unknown> }>;
  let lines: string[];

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "ossclip-cover-"));
    rendered = [];
    lines = [];
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const seams = (over: Partial<CoverSeams> = {}): CoverSeams => ({
    renderCover: async (props, opts) => {
      rendered.push({ props, opts: opts as unknown as Record<string, unknown> });
    },
    grabFrame: async () => {
      throw new Error("ffmpeg must not run on this path");
    },
    pickFrame: async () => {
      throw new Error("a re-pick must not run on this path");
    },
    log: (l) => lines.push(l),
    ...over,
  });

  const writeWorkdir = (over: Record<string, unknown> = {}): void => {
    writeFileSync(
      join(dir, "render-props.json"),
      JSON.stringify({
        videoFileName: "clip.mp4",
        theme: { ...defaultTheme, accent: "#00FF00" },
        settings: { width: 1080, height: 1920, fps: 30 },
        ...over,
      }),
    );
  };

  const writeProvenance = (over: Partial<CoverProvenance> = {}): CoverProvenance => {
    const p = { ...provenanceFixture(), out: join(dir, "Foo.cover.jpg"), ...over };
    writeFileSync(join(dir, COVER_PROVENANCE_BASENAME), JSON.stringify(p));
    writeFileSync(join(dir, p.frame.fileName), "png-bytes");
    return p;
  };

  const readProvenance = (): CoverProvenance =>
    CoverProvenanceSchema.parse(
      JSON.parse(readFileSync(join(dir, COVER_PROVENANCE_BASENAME), "utf8")),
    );

  it("a text-only change re-uses the still on disk and runs no ffmpeg at all", async () => {
    writeWorkdir();
    const before = writeProvenance();
    const written = await regenerateCover(dir, { text: "A brand new headline" }, seams());

    expect(rendered).toHaveLength(1);
    expect(rendered[0]!.props).toEqual({
      frameFileName: COVER_FRAME_BASENAME,
      style: "banner",
      text: "A brand new headline",
      // The RESOLVED theme from render-props.json, not defaultTheme — an
      // editor theme change flows into a regenerated cover for free.
      theme: { ...defaultTheme, accent: "#00FF00" },
      face: before.frame.face,
      frame: { width: 1080, height: 1920 },
    });
    expect(rendered[0]!.opts).toEqual({
      publicDir: dir,
      outPath: before.out,
      browserExecutable: undefined,
    });
    // The frame record survives untouched, so the NEXT regeneration is cheap
    // too — and the text is now user-owned.
    expect(written.frame).toEqual(before.frame);
    expect(readProvenance()).toEqual({
      ...before,
      style: "banner",
      text: "A brand new headline",
      textSource: "user",
    });
    expect(lines.join("\n")).toContain("no frame extraction");
  });

  it("reports the trimmed headline rather than silently shipping it", async () => {
    writeWorkdir();
    writeProvenance();
    const written = await regenerateCover(
      dir,
      { text: "this headline has far too many words to survive on a cover image at all" },
      seams(),
    );
    expect(lines.join("\n")).toContain(`trimmed to fit the 9-word cap: "${written.text}"`);
    expect(rendered[0]!.props.text).toBe(written.text);
  });

  // 2026-08-19: `--out /tmp/preview.jpg` wrote the JPEG there AND persisted
  // /tmp/preview.jpg as the project's `out`, so every later flagless run — and
  // the editor's panel — followed the cover to /tmp. An export is not a move.
  it("--out is a one-off: the JPEG lands there, the persisted destination does not move", async () => {
    writeWorkdir();
    const before = writeProvenance();
    const target = join(dir, "elsewhere", "Custom.jpg");
    const written = await regenerateCover(dir, { outPath: target }, seams());
    expect(rendered[0]!.opts.outPath).toBe(target);
    expect(written.out).toBe(before.out);
    expect(readProvenance().out).toBe(before.out);
    // And it SAYS the project's own cover stayed as it was: the text this run
    // persisted now describes a headline that JPEG does not display.
    expect(lines.at(-1)).toBe(
      `▸ one-off --out: this project's own cover ${before.out} was NOT updated — ` +
        "re-run `ossclip cover` with no --out to write it there",
    );

    // And the run after it still writes the project's own cover — with no
    // divergence to report.
    lines.length = 0;
    await regenerateCover(dir, { text: "Back home" }, seams());
    expect(rendered[1]!.opts.outPath).toBe(before.out);
    expect(lines.join("\n")).not.toContain("one-off --out");
  });

  // §corr.3 — the path that fixes a cover produced before any of this
  // existed: the recorded out plus render-props.json are enough.
  it("with no cover.json, --from final resolves the recorded out and re-picks", async () => {
    writeWorkdir();
    const finalVideo = join(dir, "Foo.mp4");
    writeFileSync(finalVideo, "mp4-bytes");
    writeFileSync(
      join(dir, "command.json"),
      JSON.stringify({
        execPath: process.execPath,
        script: "ossclip",
        args: ["produce", "take.mp4"],
        cwd: dir,
        out: "Foo.mp4",
      }),
    );
    const picked: string[] = [];
    const grabbed: Array<{ videoPath: string; timeSec: number; framePath: string }> = [];
    const written = await regenerateCover(
      dir,
      { text: "Rescued headline" },
      seams({
        pickFrame: async (req) => {
          picked.push(req.videoPath);
          return { timeSec: 7.25 };
        },
        grabFrame: async (req) => {
          grabbed.push({
            videoPath: req.videoPath,
            timeSec: req.timeSec,
            framePath: req.framePath,
          });
          return {
            sharpness: 640,
            hasFace: true,
            face: { centerXFrac: 0.5, centerYFrac: 0.4, sizeFrac: 0.2 },
          };
        },
      }),
    );

    expect(picked).toEqual([finalVideo]);
    expect(grabbed).toEqual([
      { videoPath: finalVideo, timeSec: 7.25, framePath: join(dir, COVER_FRAME_BASENAME) },
    ]);
    // Said out loud: the re-picked frame is not necessarily the one the
    // current cover shows.
    expect(lines.join("\n")).toContain("re-picking a frame");
    expect(written.frame).toEqual({
      source: "final",
      timeSec: 7.25,
      face: { centerXFrac: 0.5, centerYFrac: 0.4, sizeFrac: 0.2 },
      hasFace: true,
      sharpness: 640,
      fileName: COVER_FRAME_BASENAME,
      // NULL, not "Foo.mp4": the frame came from the finished render, and
      // nothing on this workdir records which original take it was cut from.
      // Writing the final video's path here is what made `--from source`
      // return the finished render, captions burned in.
      sourceVideo: null,
      cropVf: null,
    });
    // <recorded out>.cover.jpg, since no previous cover named a destination.
    expect(written.out).toBe(join(dir, "Foo.cover.jpg"));
    expect(readProvenance()).toEqual(written);
  });

  it("--at extracts from the recorded source with the crop provenance kept", async () => {
    writeWorkdir();
    const before = writeProvenance();
    writeFileSync(join(dir, "mezzanine.mp4"), "mp4-bytes");
    const grabbed: Array<{ videoPath: string; cropVf?: string; timeSec: number }> = [];
    const written = await regenerateCover(
      dir,
      { atSec: 3.5, from: "source" },
      seams({
        grabFrame: async (req) => {
          grabbed.push({ videoPath: req.videoPath, cropVf: req.cropVf, timeSec: req.timeSec });
          return { sharpness: 12, hasFace: false };
        },
      }),
    );
    expect(grabbed).toEqual([
      { videoPath: join(dir, "mezzanine.mp4"), cropVf: before.frame.cropVf!, timeSec: 3.5 },
    ]);
    expect(written.frame.source).toBe("source");
    expect(written.frame.face).toBeNull();
    expect(written.frame.cropVf).toBe(before.frame.cropVf);
    expect(written.frame.sourceVideo).toBe(before.frame.sourceVideo);
    // No --text: the persisted headline rides along verbatim.
    expect(written.text).toBe(before.text);
    expect(written.textSource).toBe("beatsheet");
  });

  /**
   * THE regression test (2026-08-19). `sourceVideo` used to be written from
   * whichever video the frame had just been read from, so one `ossclip cover`
   * on its DEFAULT `--from final` overwrote produce's `mezzanine.mp4` with the
   * finished render's path. After that `--from source` re-cut the cover from
   * the finished video — burned-in captions, graphics and watermark — while
   * saying it was reading the clean source, and the only on-disk record of
   * where the take lives was gone for good. `frame.source` already says which
   * video the current still came from; these two mean the ORIGINAL TAKE.
   */
  it("--at --from final preserves the original take's sourceVideo and cropVf", async () => {
    writeWorkdir();
    const before = writeProvenance();
    const finalVideo = join(dir, "Foo.mp4");
    writeFileSync(finalVideo, "mp4-bytes");
    writeFileSync(
      join(dir, "command.json"),
      JSON.stringify({
        execPath: process.execPath,
        script: "ossclip",
        args: ["produce", "take.mp4"],
        cwd: dir,
        out: "Foo.mp4",
      }),
    );
    const grabbed: Array<{ videoPath: string; cropVf?: string }> = [];
    const written = await regenerateCover(
      dir,
      { atSec: 9 },
      seams({
        grabFrame: async (req) => {
          grabbed.push({ videoPath: req.videoPath, cropVf: req.cropVf });
          return { sharpness: 300, hasFace: false };
        },
      }),
    );
    // It really did read the FINAL video — and without the source's crop,
    // which is meaningless against an already-framed render.
    expect(grabbed).toEqual([{ videoPath: finalVideo, cropVf: undefined }]);
    expect(written.frame.source).toBe("final");
    expect(written.frame.sourceVideo).toBe("mezzanine.mp4");
    expect(written.frame.cropVf).toBe(before.frame.cropVf);
    expect(readProvenance().frame.sourceVideo).toBe("mezzanine.mp4");
  });

  it("a --from final rebuild with no provenance leaves --from source honest, not lying", async () => {
    writeWorkdir();
    const finalVideo = join(dir, "Foo.mp4");
    writeFileSync(finalVideo, "mp4-bytes");
    writeFileSync(
      join(dir, "command.json"),
      JSON.stringify({
        execPath: process.execPath,
        script: "ossclip",
        args: ["produce", "take.mp4"],
        cwd: dir,
        out: "Foo.mp4",
      }),
    );
    const written = await regenerateCover(
      dir,
      { atSec: 4, text: "Rescued headline" },
      seams({ grabFrame: async () => ({ sharpness: 120, hasFace: false }) }),
    );
    expect(written.frame.sourceVideo).toBeNull();

    // The next run asking for the source gets an error, NOT the final render
    // dressed up as the original take.
    await expect(regenerateCover(dir, { atSec: 4, from: "source" }, seams())).rejects.toThrow(
      /records no source video/,
    );
    expect(rendered).toHaveLength(1);
  });

  it("refuses when the recorded still is gone, naming the flag that fixes it", async () => {
    writeWorkdir();
    const p = writeProvenance();
    rmSync(join(dir, p.frame.fileName));
    await expect(regenerateCover(dir, {}, seams())).rejects.toThrow(/--at <seconds>/);
    expect(rendered).toHaveLength(0);
  });

  it("provenance is written only after the render succeeded", async () => {
    writeWorkdir();
    const before = writeProvenance();
    await expect(
      regenerateCover(
        dir,
        { text: "Never shipped" },
        seams({
          renderCover: async () => {
            throw new Error("chrome fell over");
          },
        }),
      ),
    ).rejects.toThrow(/chrome fell over/);
    // Still describing the cover that IS on disk.
    expect(readProvenance()).toEqual(before);
  });
});

/**
 * A take with no face must still be able to regenerate its cover (§154).
 *
 * `produce` writes `face: null` when the detector found nobody — that is a
 * measurement, not an absence, and core's own schema says so
 * (`schema.ts`: "null = no face found", `.nullable().optional()`). The cover's
 * copy of the shape only had `.optional()`, which accepts a MISSING key and
 * rejects an explicit null, so every screen recording and voiceover-over-slides
 * project hit:
 *
 *   render-props.json in … is not valid:
 *   { "path": ["face"], "message": "Invalid input: expected object, received null" }
 *
 * Reported from the published 0.1.29 on a terminal-recording project, where
 * "no face" is the normal case rather than an edge one. The cover panel could
 * not regenerate at all.
 */
describe("CoverRenderPropsSchema tolerates a faceless take", () => {
  const base = {
    videoFileName: "in.mp4",
    spans: [],
    captionLines: [],
    sceneCues: [],
    settings: { width: 1080, height: 1920 },
    outputDurationSec: 10,
  };

  it("accepts face: null — the shape produce actually writes when nobody is on camera", () => {
    expect(CoverRenderPropsSchema.safeParse({ ...base, face: null }).success).toBe(true);
  });

  it("still accepts a measured face, and an absent key", () => {
    expect(CoverRenderPropsSchema.safeParse({ ...base, face: { subject: "face" } }).success).toBe(
      true,
    );
    expect(CoverRenderPropsSchema.safeParse(base).success).toBe(true);
  });

  it("null survives parsing as null, so `face?.subject` stays undefined downstream", () => {
    const parsed = CoverRenderPropsSchema.parse({ ...base, face: null });
    expect(parsed.face ?? undefined).toBeUndefined();
  });
});
