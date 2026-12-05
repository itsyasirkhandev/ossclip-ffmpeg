import { describe, expect, it } from "vitest";
import { TimeMap } from "@ossclip/core/browser";
import {
  atFieldOnFromToggle,
  coverRegenerateBody,
  coverUnavailableMessage,
  frameSourceNote,
  headlinePreview,
  parseAtSeconds,
  playheadAtSeconds,
  snappedPlayheadNote,
  sourceFrameOption,
  type CoverProvenanceView,
} from "../src/coverPanelUtils";

describe("coverUnavailableMessage", () => {
  it("names the fix for the one reason that blocks the panel outright", () => {
    expect(coverUnavailableMessage("no-destination")).toContain("--out");
    expect(coverUnavailableMessage(undefined)).toContain("unavailable");
  });
});

describe("headlinePreview", () => {
  it("a headline inside the cap previews unchanged and is NOT reported as trimmed", () => {
    const { preview, trimmed } = headlinePreview("SIX MONTHS OF MAX, FREE");
    expect(preview).toBe("SIX MONTHS OF MAX, FREE");
    expect(trimmed).toBe(false);
  });

  it("double spaces are collapsed but never cry wolf as a trim (resolveCoverText's rule)", () => {
    const { preview, trimmed } = headlinePreview("  SHIP  IT  ");
    expect(preview).toBe("SHIP IT");
    expect(trimmed).toBe(false);
  });

  it("an over-long headline previews the §35 trim the render will actually use", () => {
    const { preview, trimmed } = headlinePreview(
      "THE ONE THING NOBODY TELLS YOU ABOUT THE FUTURE OF WORK",
    );
    expect(trimmed).toBe(true);
    expect(preview.split(" ").length).toBeLessThanOrEqual(9);
    // The trimming rules are core's, not restated here — this asserts the
    // panel shows what coverHeadline decided, right down to the §35 rule that
    // a cut may not end on a dangling word ("OF WORK" goes, "THE FUTURE"
    // stays because the cap fell there).
    expect(preview).toBe("THE ONE THING NOBODY TELLS YOU ABOUT THE FUTURE");
  });
});

describe("parseAtSeconds", () => {
  it("blank is 'no timestamp' — the cheap path, and NOT zero", () => {
    expect(parseAtSeconds("")).toEqual({ ok: true });
    expect(parseAtSeconds("   ")).toEqual({ ok: true });
    // Zero is a real, different answer: seek to the first frame.
    expect(parseAtSeconds("0")).toEqual({ ok: true, atSec: 0 });
  });

  it("parses a decimal timestamp", () => {
    expect(parseAtSeconds("12.4")).toEqual({ ok: true, atSec: 12.4 });
  });

  it("refuses a negative or non-numeric field rather than seeking to zero", () => {
    expect(parseAtSeconds("-3").ok).toBe(false);
    expect(parseAtSeconds("abc").ok).toBe(false);
  });
});

describe("frameSourceNote", () => {
  it("states the burned-in caveat for final and the cleanliness of source", () => {
    expect(frameSourceNote("final")).toContain("burned-in");
    expect(frameSourceNote("source")).toContain("clean");
  });
});

describe("sourceFrameOption", () => {
  const provenance = (sourceVideo: string | null): CoverProvenanceView => ({
    text: "SHIP IT",
    textSource: "beatsheet",
    frame: { source: "final", timeSec: 4.2, sourceVideo },
    size: { width: 1080, height: 1920 },
    out: "/tmp/clip.ossclip.cover.jpg",
  });

  it("a recorded take is a live option", () => {
    expect(sourceFrameOption(provenance("mezzanine.mp4"))).toEqual({ enabled: true });
  });

  it("a null sourceVideo is the file saying the take is unknown — no live option", () => {
    // The pre-feature case, and any project whose cover was only ever built
    // from the final render. The server refuses this request; the panel just
    // stops offering it.
    const opt = sourceFrameOption(provenance(null));
    expect(opt.enabled).toBe(false);
    expect(opt.note).toContain("no record of the original take");
    expect(opt.note).toContain("ossclip produce");
  });

  it("no provenance at all is the same answer", () => {
    expect(sourceFrameOption(null)).toEqual(sourceFrameOption(provenance(null)));
  });
});

describe("coverRegenerateBody", () => {
  it("carries text, timestamp and video — and NEVER a path", () => {
    const body = coverRegenerateBody({
      typed: "SHIP IT",
      persistedText: "OLD HEADLINE",
      atSec: 12.4,
      from: "final",
    });
    expect(body).toEqual({ text: "SHIP IT", atSec: 12.4, from: "final" });
    // The security stance, asserted on the client half too: no key here can
    // ever name a file for the server to write.
    for (const key of Object.keys(body)) {
      expect(["text", "atSec", "from"]).toContain(key);
    }
  });

  it("omits text when it still matches what is persisted — `ossclip cover --at` parity", () => {
    // Sending it back unchanged would flip textSource to "user" and pin the
    // generated headline against every future produce, for someone who only
    // wanted a different frame.
    expect(
      coverRegenerateBody({
        typed: "OLD HEADLINE",
        persistedText: "OLD HEADLINE",
        atSec: 3,
        from: "source",
      }),
    ).toEqual({ atSec: 3, from: "source" });
  });

  it("omits atSec when the field was blank — the no-ffmpeg path", () => {
    expect(
      coverRegenerateBody({ typed: "NEW", persistedText: null, from: "final" }),
    ).toEqual({ text: "NEW", from: "final" });
  });
});

/** Two kept spans with a removal between them (source 0–10s and 20–30s →
 * output 0–20s), so past 10s the two clocks genuinely disagree — a fixture
 * whose conversion happened to be the identity would prove nothing. */
const CUTLIST: Segment[] = [
  { kind: "keep", srcIn: 0, srcOut: 10 },
  { kind: "remove", srcIn: 10, srcOut: 20, reason: "pause", confidence: 0.9 },
  { kind: "keep", srcIn: 20, srcOut: 30 },
];

describe("playheadAtSeconds", () => {
  it("passes through untouched for the finished video", () => {
    expect(playheadAtSeconds({ playheadOutSec: 15, from: "final", cutlist: CUTLIST })).toEqual({
      atSec: 15,
      note: null,
    });
  });

  it("maps output → source for the original take, and says so", () => {
    const r = playheadAtSeconds({ playheadOutSec: 15, from: "source", cutlist: CUTLIST });
    // 15s of output = 5s into the second kept span = 25s of source.
    expect(r.atSec).toBe(25);
    expect(r.note).toMatch(/15\.0.*finished.*25\.0.*original take/i);
  });

  it("empty cutlist: source playhead refuses to pretend — passes through with a warning", () => {
    // toSource on zero spans degenerates to 0, which would silently discard
    // the playhead; passing the number through with a note keeps the user in
    // charge of whether it is close enough.
    const r = playheadAtSeconds({ playheadOutSec: 15, from: "source", cutlist: [] });
    expect(r.atSec).toBe(15);
    expect(r.note).toMatch(/couldn't convert/i);
  });
});

describe("snappedPlayheadNote", () => {
  it("quotes the snapped second and states the limit as fundamental, not as a bug", () => {
    const note = snappedPlayheadNote(5);
    expect(note).toContain("5.00s");
    expect(note).toMatch(/isn't in the rendered video yet/i);
    // The honest half: no amount of clicking gets that frame, because the mp4
    // does not contain it (§156's live-cut case). A render does.
    expect(note).toMatch(/until the next render/i);
    expect(note).toMatch(/original take/i);
  });
});

describe("atFieldOnFromToggle", () => {
  it("toggle final → source re-expresses the field", () => {
    expect(
      atFieldOnFromToggle({ atRaw: "15", prevFrom: "final", nextFrom: "source", cutlist: CUTLIST }),
    ).toMatchObject({ atRaw: "25.00" });
  });

  it("toggle source → final clamps a cut-out instant to the nearest kept edge and says so", () => {
    const r = atFieldOnFromToggle({
      atRaw: "15",
      prevFrom: "source",
      nextFrom: "final",
      cutlist: CUTLIST,
    });
    // Source 15s sits inside the removed 10–20s: the exact lookup misses and
    // toOutputClamped snaps to the kept edge at output 10s.
    expect(r!.atRaw).toBe("10.00");
    expect(r!.note).toMatch(/cut/i);
  });

  it("a kept instant converts exactly, with no cut warning", () => {
    const r = atFieldOnFromToggle({
      atRaw: "25",
      prevFrom: "source",
      nextFrom: "final",
      cutlist: CUTLIST,
    });
    expect(r!.atRaw).toBe("15.00");
    expect(r!.note).not.toMatch(/cut/i);
  });

  it("blank or invalid field: toggle leaves it alone", () => {
    expect(
      atFieldOnFromToggle({ atRaw: "", prevFrom: "final", nextFrom: "source", cutlist: CUTLIST }),
    ).toBeNull();
    expect(
      atFieldOnFromToggle({ atRaw: "abc", prevFrom: "final", nextFrom: "source", cutlist: CUTLIST }),
    ).toBeNull();
  });

  it("no clock change leaves the field alone", () => {
    expect(
      atFieldOnFromToggle({ atRaw: "15", prevFrom: "final", nextFrom: "final", cutlist: CUTLIST }),
    ).toBeNull();
  });

  it("empty cutlist: keeps the number and says it couldn't convert", () => {
    // Same refusal as playheadAtSeconds': rewriting to toSource's degenerate 0
    // would destroy the field; the note owns up that the seconds may now sit
    // on the wrong clock.
    const r = atFieldOnFromToggle({ atRaw: "15", prevFrom: "final", nextFrom: "source", cutlist: [] });
    expect(r!.atRaw).toBe("15");
    expect(r!.note).toMatch(/couldn't convert/i);
  });
});

