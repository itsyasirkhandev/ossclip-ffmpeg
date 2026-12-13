import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { CoverProvenanceSchema, type CoverProvenance } from "@ossclip/core";
import { describe, expect, it } from "vite-plus/test";
import {
  COVER_FRAME_BASENAME,
  coverDestination,
  coverFrameSource,
  coverTextHold,
  parseCoverFlags,
} from "../src/cover";

describe("parseCoverFlags", () => {
  // The --source-fit rule (program.ts): a typo that silently falls back is the
  // exact mistake the flag exists to prevent — here it would rebuild the cover
  // from the wrong video and say nothing.
  it("refuses a typo'd --from instead of falling back to final", () => {
    expect(() => parseCoverFlags({ from: "finall" })).toThrow(/--from wants "final" or "source"/);
    expect(() => parseCoverFlags({ from: "" })).toThrow(/--from/);
  });

  it("refuses a negative, non-numeric or empty --at rather than seeking to zero", () => {
    expect(() => parseCoverFlags({ at: "-3" })).toThrow(/--at wants a timestamp/);
    expect(() => parseCoverFlags({ at: "abc" })).toThrow(/--at wants a timestamp/);
    expect(() => parseCoverFlags({ at: "" })).toThrow(/--at wants a timestamp/);
    expect(() => parseCoverFlags({ at: "Infinity" })).toThrow(/--at wants a timestamp/);
  });
});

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

describe("coverFrameSource", () => {
  const provenance = provenanceFixture();

  // The honest answer to "which original take was this cut from?" when
  // nothing recorded one. The alternative that shipped once was reading the
  // FINISHED render and calling it the source.
  it("--from source refuses a provenance whose source video is null, rather than reading the final", () => {
    const unknown = { ...provenance, frame: { ...provenance.frame, sourceVideo: null } };
    expect(() =>
      coverFrameSource({
        from: "source",
        workdir: "/work",
        recordedOut: "/out/Foo.mp4",
        provenance: unknown,
        exists: () => true,
      }),
    ).toThrow(/records no source video/);
  });
});

describe("coverDestination", () => {
  // The 2026-08-19 bug in one assertion: a one-off export must not repoint
  // where this project's cover lives, or every later flagless run — and the
  // editor's panel — follows it to /tmp.
  it("a flag moves only THIS run's write; the canonical destination is untouched", () => {
    expect(
      coverDestination({
        flag: "~/previews/one-off.jpg",
        provenanceOut: "/out/Foo.ossclip.cover.jpg",
        recordedOut: "/out/Foo.mp4",
        cwd: "/here",
      }),
    ).toEqual({
      render: join(homedir(), "previews/one-off.jpg"),
      canonical: "/out/Foo.ossclip.cover.jpg",
    });
    // With no prior cover the recorded out still names the canonical one.
    // Expected via resolve, exactly what coverDestination does with the
    // flag: on win32 a root-relative cwd takes the process's drive
    // (`C:\here\…`), so a POSIX literal would only match on POSIX.
    expect(
      coverDestination({ flag: "covers/new.jpg", recordedOut: "/out/Foo.mp4", cwd: "/here" }),
    ).toEqual({ render: resolve("/here", "covers/new.jpg"), canonical: "/out/Foo.cover.jpg" });
  });
});

describe("coverTextHold", () => {
  // The replay-render gap (field report 2026-08-31): a run WITHOUT --produce
  // generates no headline at all, and letting the empty string beat the
  // persisted beatsheet text silently downgraded a banner cover to a bare
  // frame on every render-from-the-editor.
  it("an empty generated text falls back to the persisted headline, any source", () => {
    const held = coverTextHold({
      generated: "",
      persisted: { text: "LAST RUN'S", textSource: "beatsheet" },
      reset: false,
    });
    expect(held.text).toBe("LAST RUN'S");
    expect(held.textSource).toBe("beatsheet");
    expect(held.message).toContain("LAST RUN'S");
  });
});
