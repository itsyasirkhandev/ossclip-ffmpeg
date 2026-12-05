import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { COVER_PROVENANCE_BASENAME, CoverProvenanceSchema, defaultTheme, type CoverProvenance } from "@ossclip/core";
import { describe, expect, it } from "vitest";
import {
  COVER_FRAME_BASENAME,
  buildCoverRender,
  coverDestination,
  coverExportNote,
  coverFrameSource,
  coverTextHold,
  parseCoverFlags,
  resolveCoverText,
} from "../src/cover";

/**
 * `buildCoverRender` is the ONE spelling of the renderCover arguments, shared
 * by produce, `ossclip cover` and the editor's regenerate endpoint. What this
 * file guards is the property that makes that sharing worth anything: the
 * same cover, described by produce's live values or by the provenance record
 * produce persisted, renders identically.
 */

/** Produce's live values at the call site: the pick, the resolved theme, the
 * output frame, the workdir and the destination. */
const produceInputs = {
  frameFileName: "cover-frame.png",
  text: "SIX MONTHS OF MAX, FREE",
  theme: defaultTheme,
  face: { centerXFrac: 0.5, centerYFrac: 0.38, sizeFrac: 0.22 },
  frame: { width: 1080, height: 1920 },
  publicDir: "/work/Foo-7b90ab7b",
  outPath: "/out/Foo.ossclip.cover.jpg",
  browserExecutable: "/Applications/Chrome.app/chrome",
};

/** The record produce writes for exactly that render — parsed, not hand-typed
 * as a literal, so a schema change breaks this test rather than sliding past. */
const provenance = CoverProvenanceSchema.parse({
  version: 1,
  text: produceInputs.text,
  textSource: "beatsheet",
  frame: {
    source: "source",
    timeSec: 12.4,
    face: produceInputs.face,
    hasFace: true,
    sharpness: 812.3,
    fileName: produceInputs.frameFileName,
    sourceVideo: "mezzanine.mp4",
    cropVf: "crop=1080:1440:0:120",
  },
  size: produceInputs.frame,
  out: produceInputs.outPath,
});

describe("buildCoverRender (the shared cover render step)", () => {
  it("gives identical arguments for produce's inputs and for the same values reloaded from provenance", () => {
    const fromProduce = buildCoverRender(produceInputs);
    // What a regeneration has: the record, plus theme/publicDir/browser from
    // render-props.json and the config — none of which the record carries,
    // because those belong to the run, not to the cover.
    const fromProvenance = buildCoverRender({
      frameFileName: provenance.frame.fileName,
      text: provenance.text,
      theme: defaultTheme,
      face: provenance.frame.face ?? undefined,
      frame: provenance.size,
      publicDir: produceInputs.publicDir,
      outPath: provenance.out,
      browserExecutable: produceInputs.browserExecutable,
    });
    expect(fromProvenance).toEqual(fromProduce);
    // Spelled out, because "equal to each other" would also pass if both were
    // wrong: this is the pair produce passes renderCover today.
    expect(fromProduce).toEqual({
      props: {
        frameFileName: "cover-frame.png",
        text: "SIX MONTHS OF MAX, FREE",
        theme: defaultTheme,
        // centerXFrac rides along even though the composition reads only
        // centerYFrac/sizeFrac — passed through, not narrowed.
        face: { centerXFrac: 0.5, centerYFrac: 0.38, sizeFrac: 0.22 },
        frame: { width: 1080, height: 1920 },
      },
      opts: {
        publicDir: "/work/Foo-7b90ab7b",
        outPath: "/out/Foo.ossclip.cover.jpg",
        browserExecutable: "/Applications/Chrome.app/chrome",
      },
    });
  });

  it("is pure: no mutation of its argument, and a fresh frame object each call", () => {
    const args = { ...produceInputs };
    const first = buildCoverRender(args);
    const second = buildCoverRender(args);
    expect(args).toEqual(produceInputs);
    expect(second).toEqual(first);
    // A shared `frame` object would let one caller's mutation reach another's
    // render — the seam is copied, not aliased.
    expect(second.props.frame).not.toBe(first.props.frame);
    expect(first.props.frame).not.toBe(args.frame);
  });

  it("an empty headline survives as empty — the §34 bare-frame cover", () => {
    // The composition treats "" as "the frame IS the cover"; a builder that
    // helpfully substituted a default would re-add the duplicate title.
    const plan = buildCoverRender({ ...produceInputs, text: "" });
    expect(plan.props.text).toBe("");
  });

  it("a frame with no face carries no face — the textless/no-detection path", () => {
    const plan = buildCoverRender({ ...produceInputs, face: undefined });
    expect(plan.props.face).toBeUndefined();
  });
});

describe("parseCoverFlags", () => {
  it("defaults --from to final and leaves the rest unset", () => {
    expect(parseCoverFlags({})).toEqual({
      text: undefined,
      atSec: undefined,
      from: "final",
      outPath: undefined,
    });
  });

  it("takes the two --from spellings", () => {
    expect(parseCoverFlags({ from: "final" }).from).toBe("final");
    expect(parseCoverFlags({ from: "source" }).from).toBe("source");
  });

  // The --source-fit rule (program.ts): a typo that silently falls back is the
  // exact mistake the flag exists to prevent — here it would rebuild the cover
  // from the wrong video and say nothing.
  it("refuses a typo'd --from instead of falling back to final", () => {
    expect(() => parseCoverFlags({ from: "finall" })).toThrow(/--from wants "final" or "source"/);
    expect(() => parseCoverFlags({ from: "" })).toThrow(/--from/);
  });

  it("parses --at as a finite, non-negative number of seconds", () => {
    expect(parseCoverFlags({ at: "12.4" }).atSec).toBe(12.4);
    expect(parseCoverFlags({ at: "0" }).atSec).toBe(0);
  });

  it("refuses a negative, non-numeric or empty --at rather than seeking to zero", () => {
    expect(() => parseCoverFlags({ at: "-3" })).toThrow(/--at wants a timestamp/);
    expect(() => parseCoverFlags({ at: "abc" })).toThrow(/--at wants a timestamp/);
    expect(() => parseCoverFlags({ at: "" })).toThrow(/--at wants a timestamp/);
    expect(() => parseCoverFlags({ at: "Infinity" })).toThrow(/--at wants a timestamp/);
  });
});

/**
 * The wiring between the declared flags and the parser, against the REAL
 * program — the drift produce-argv-roundtrip.test.ts exists to catch, applied
 * to this command: renaming `--at` here without renaming the key
 * `parseCoverFlags` reads would leave every timestamp silently ignored.
 */
describe("the `cover` command's declared flags", () => {
  const parseArgv = async (argv: string[]): Promise<Record<string, unknown>> => {
    const { buildProgram } = await import("../src/program");
    const program = buildProgram();
    for (const cmd of [program, ...program.commands]) {
      cmd.exitOverride();
      cmd.configureOutput({ writeErr() {} });
    }
    const cover = program.commands.find((c) => c.name() === "cover");
    if (cover === undefined) throw new Error("the real program has no `cover` command");
    let captured: Record<string, unknown> = {};
    // Replaces the shipped action; every option declaration above it is real.
    cover.action((_workdir: string | undefined, opts: Record<string, unknown>) => {
      captured = opts;
    });
    await program.parseAsync(["node", "ossclip", ...argv]);
    return captured;
  };

  it("lands on the keys parseCoverFlags reads", async () => {
    const opts = await parseArgv([
      "cover", "--text", "A headline", "--at", "12.4", "--from", "source", "--out", "~/c.jpg",
    ]);
    expect(parseCoverFlags(opts)).toEqual({
      text: "A headline",
      atSec: 12.4,
      from: "source",
      outPath: "~/c.jpg",
    });
  });

  it("defaults --from to final, and a typo'd one still fails the parse", async () => {
    expect(parseCoverFlags(await parseArgv(["cover"])).from).toBe("final");
    // commander happily accepts any string for `--from <video>`; the refusal
    // is zod's, on the value the real declaration yields.
    const typo = await parseArgv(["cover", "--from", "finall"]);
    expect(() => parseCoverFlags(typo)).toThrow(/--from wants/);
  });
});

describe("resolveCoverText", () => {
  it("reports the trim instead of silently shipping a shortened headline", () => {
    const chosen = resolveCoverText({
      typed: "this headline has far too many words to survive on a cover image at all",
      persisted: null,
    });
    expect(chosen.textSource).toBe("user");
    expect(chosen.text.split(" ").length).toBeLessThanOrEqual(9);
    expect(chosen.notes.join("\n")).toContain(
      `trimmed to fit the 9-word cap: "${chosen.text}"`,
    );
  });

  // The line reported a word count it had not produced: `coverHeadline` cuts
  // to the cap and THEN pops trailing dangling words, so "trimmed to 9 words"
  // sat above an 8-word headline. The cap is named as a cap now.
  it("names the cap rather than claiming the output's length", () => {
    const chosen = resolveCoverText({
      typed: "Come and join the biggest hackathon in Karachi and build with us",
      persisted: null,
    });
    expect(chosen.text.split(" ").length).toBeLessThan(9);
    const note = chosen.notes.join("\n");
    expect(note).toContain(`trimmed to fit the 9-word cap: "${chosen.text}"`);
    // The false claim, in the exact shape it shipped in.
    expect(note).not.toContain("trimmed to 9 words");
    expect(chosen.notes).toHaveLength(1);
  });

  it("says nothing when the headline survived intact", () => {
    const chosen = resolveCoverText({ typed: "  Six  months of Max, free  ", persisted: null });
    // Whitespace collapsing is not a trim — reporting it would cry wolf on
    // every headline typed with a double space.
    expect(chosen.text).toBe("Six months of Max, free");
    expect(chosen.notes).toEqual([]);
  });

  it("reuses the persisted text VERBATIM, empty included, and keeps its source", () => {
    // The §34 case: produce persisted "" because the frame carried the
    // source's own title. Regenerating must not invent a banner.
    expect(resolveCoverText({ persisted: { text: "", textSource: "beatsheet" } })).toEqual({
      text: "",
      textSource: "beatsheet",
      notes: [],
    });
    expect(resolveCoverText({ persisted: { text: "MINE", textSource: "user" } })).toEqual({
      text: "MINE",
      textSource: "user",
      notes: [],
    });
  });

  // Decided (2026-08-19): `ossclip cover` cannot re-run the §34 suppression —
  // it needs sourceText.regions, which no workdir persists — so an explicit
  // --text is taken as explicit intent and always renders as a banner.
  it("an explicit --text overrides a §34-suppressed empty headline", () => {
    const chosen = resolveCoverText({
      typed: "A headline the user typed",
      persisted: { text: "", textSource: "beatsheet" },
    });
    expect(chosen).toEqual({
      text: "A headline the user typed",
      textSource: "user",
      notes: [],
    });
  });

  it("a workdir with no provenance and no --text says the cover ships bare", () => {
    const chosen = resolveCoverText({ persisted: null });
    expect(chosen.text).toBe("");
    expect(chosen.notes.join("\n")).toContain("no banner");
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

/**
 * `regenerateCover` end to end on a real workdir, with every I/O seam
 * injected: no Remotion, no ffmpeg, no config read. The frame seams THROW by
 * default — that is how the text-only path proves it shells out to nothing,
 * which is the whole reason a headline change costs seconds.
 */
describe("coverFrameSource", () => {
  const provenance = provenanceFixture();

  it("--from final reads the recorded out", () => {
    expect(
      coverFrameSource({
        from: "final",
        workdir: "/work",
        recordedOut: "/out/Foo.mp4",
        provenance,
        exists: (p) => p === "/out/Foo.mp4",
      }),
    ).toEqual({ path: "/out/Foo.mp4" });
  });

  it("--from final falls back to render-raw.mp4 when the out moved or never rendered", () => {
    const raw = join("/work", "render-raw.mp4");
    expect(
      coverFrameSource({
        from: "final",
        workdir: "/work",
        recordedOut: "/out/moved-away.mp4",
        provenance,
        exists: (p) => p === raw,
      }),
    ).toEqual({ path: raw });
    // …and with no recorded out at all — a --workdir run that never had one.
    expect(
      coverFrameSource({
        from: "final",
        workdir: "/work",
        recordedOut: null,
        provenance,
        exists: (p) => p === raw,
      }),
    ).toEqual({ path: raw });
  });

  it("--from final with neither video points at --from source", () => {
    expect(() =>
      coverFrameSource({
        from: "final",
        workdir: "/work",
        recordedOut: "/out/Foo.mp4",
        provenance,
        exists: () => false,
      }),
    ).toThrow(/--from source/);
  });

  // The cropVf is the reason provenance exists: re-picking from the source
  // without it frames two-thirds baked-in black bar.
  it("--from source resolves a workdir-relative video and carries the crop", () => {
    expect(
      coverFrameSource({
        from: "source",
        workdir: "/work",
        recordedOut: null,
        provenance,
        exists: () => true,
      }),
    ).toEqual({ path: join("/work", "mezzanine.mp4"), cropVf: "crop=1080:1440:0:120" });
  });

  it("--from source keeps an absolute recorded video absolute", () => {
    const abs = { ...provenance, frame: { ...provenance.frame, sourceVideo: "/takes/raw.mov" } };
    expect(
      coverFrameSource({
        from: "source",
        workdir: "/work",
        recordedOut: null,
        provenance: abs,
        exists: () => true,
      }).path,
    ).toBe("/takes/raw.mov");
  });

  it("--from source without provenance names the file it needs", () => {
    expect(() =>
      coverFrameSource({
        from: "source",
        workdir: "/work",
        recordedOut: "/out/Foo.mp4",
        provenance: null,
        exists: () => true,
      }),
    ).toThrow(new RegExp(COVER_PROVENANCE_BASENAME));
  });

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
  it("without a flag, both destinations are the same file: the last cover's, then <out>.cover.jpg", () => {
    expect(
      coverDestination({ provenanceOut: "/out/Foo.ossclip.cover.jpg", recordedOut: "/out/Foo.mp4" }),
    ).toEqual({
      render: "/out/Foo.ossclip.cover.jpg",
      canonical: "/out/Foo.ossclip.cover.jpg",
    });
    expect(coverDestination({ recordedOut: "/out/Foo.mp4" })).toEqual({
      render: "/out/Foo.cover.jpg",
      canonical: "/out/Foo.cover.jpg",
    });
  });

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

  it("with nothing to protect, the flag IS the canonical destination", () => {
    // No prior cover and no recorded out: the flag is the only place this
    // project's cover has ever lived, so recording it redirects nothing.
    expect(coverDestination({ flag: "covers/new.jpg", recordedOut: null, cwd: "/here" })).toEqual({
      render: resolve("/here", "covers/new.jpg"),
      canonical: resolve("/here", "covers/new.jpg"),
    });
  });

  it("refuses to guess when there is neither, and names the flag", () => {
    expect(() => coverDestination({ recordedOut: null })).toThrow(/--out/);
  });
});

/**
 * The other half of the same 2026-08-19 decision: keeping the canonical
 * destination put means a one-off run leaves the persisted text describing a
 * cover the project's own JPEG does not display — so the run has to SAY so.
 */
describe("coverExportNote", () => {
  it("names the project's own cover and the flagless re-run that updates it", () => {
    const note = coverExportNote({
      render: "/tmp/preview.jpg",
      canonical: "/out/Foo.ossclip.cover.jpg",
    });
    expect(note).toContain("/out/Foo.ossclip.cover.jpg");
    expect(note).toContain("no --out");
    // The one-off path is already on the ✓ line above it; repeating it here
    // would make a two-path line out of a one-line note.
    expect(note).not.toContain("/tmp/preview.jpg");
  });

  it("says nothing when the run wrote the project's own cover", () => {
    expect(
      coverExportNote({
        render: "/out/Foo.ossclip.cover.jpg",
        canonical: "/out/Foo.ossclip.cover.jpg",
      }),
    ).toBeNull();
  });
});

/**
 * Produce's side of the contract: `cover.json` is a user-owned file the way
 * overrides.json and thumbnail-concept-approved.json are, and produce's cover
 * block is a thin caller of this decision.
 */
describe("coverTextHold", () => {
  const generated = "THE FRESH BEAT SHEET HEADLINE";

  it("keeps a user headline and says how to opt back out", () => {
    const held = coverTextHold({
      generated,
      persisted: { text: "MINE, TYPED", textSource: "user" },
      reset: false,
    });
    expect(held.text).toBe("MINE, TYPED");
    expect(held.textSource).toBe("user");
    expect(held.message).toContain("MINE, TYPED");
    expect(held.message).toContain("--cover-text-reset");
    expect(held.message).toContain(COVER_PROVENANCE_BASENAME);
  });

  it("--cover-text-reset opts back into the generated one, and says so", () => {
    const held = coverTextHold({
      generated,
      persisted: { text: "MINE, TYPED", textSource: "user" },
      reset: true,
    });
    expect(held.text).toBe(generated);
    expect(held.textSource).toBe("beatsheet");
    expect(held.message).toContain("--cover-text-reset");
  });

  it("a beat-sheet headline is not user-owned — no hold, and no line printed", () => {
    for (const persisted of [
      null,
      { text: "LAST RUN'S", textSource: "beatsheet" as const },
    ]) {
      expect(coverTextHold({ generated, persisted, reset: false })).toEqual({
        text: generated,
        textSource: "beatsheet",
      });
    }
  });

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

  it("an empty generated text with nothing persisted stays a bare cover", () => {
    expect(coverTextHold({ generated: "", persisted: null, reset: false })).toEqual({
      text: "",
      textSource: "beatsheet",
    });
  });

  it("--cover-text-reset on an empty generated text goes bare, as asked", () => {
    const held = coverTextHold({
      generated: "",
      persisted: { text: "LAST RUN'S", textSource: "beatsheet" },
      reset: true,
    });
    expect(held.text).toBe("");
  });

  // produce persists the text it RENDERED, so a §34 run (the frame carried
  // the source's own title) writes text: "". Holding that would silently ban
  // the banner from every future run of this project.
  it("does not hold an empty user text", () => {
    expect(
      coverTextHold({ generated, persisted: { text: "  ", textSource: "user" }, reset: false }),
    ).toEqual({ text: generated, textSource: "beatsheet" });
  });
});

/**
 * §34's dedupe, and the one headline it must not eat. Produce's cover block
 * is a thin caller of this — it prints `note` verbatim and renders `text`.
 */
