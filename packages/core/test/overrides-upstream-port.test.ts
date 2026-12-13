import { describe, expect, it } from "vite-plus/test";
import { CleanupLevelSchema, ProbeSchema, ProductionSchema } from "../src/schema";
import {
  OverrideDocSchema,
  applyOverrides,
  doubleCutNotes,
  effectiveOverride,
  emptyOverrideDoc,
  isLookPieceKey,
  isPlainTakeKey,
  ownFramingSplitIds,
  parkedOverrideBaseKey,
  parkedOverrideKey,
  pass1SplitPoints,
  plainTakeOrdinal,
  remapSceneOverrides,
  splitCuesWithLanding,
  splitThenDropHidden,
  survivingLandings,
} from "../src/overrides";
import { mapFromKeptSpans } from "../src/timemap";
import type { SceneCue } from "../src/scene-schema";

describe("schema additions (a19e9d4, 6e41251, 9fcdff9)", () => {
  it("accepts tight cleanup level, Probe.audioSampleRate, and Production.captionWords", () => {
    expect(CleanupLevelSchema.parse("tight")).toBe("tight");
    const probe = ProbeSchema.parse({
      duration: 10,
      width: 1080,
      height: 1920,
      fps: 30,
      hasAudio: true,
      audioSampleRate: 48000,
    });
    expect(probe.audioSampleRate).toBe(48000);

    const prod = ProductionSchema.parse({
      version: 1,
      source: { path: "in.mp4", probe },
      cleanup: "tight",
      captionWords: [{ text: "Claude", start: 0.5, end: 0.9 }],
      render: { width: 1080, height: 1920, fps: 30 },
    });
    expect(prod.captionWords?.[0]?.text).toBe("Claude");
  });
});

describe("OverrideDocSchema graphicsHidden, addedScenes, takeLooks, Split.ownFraming", () => {
  it("parses graphicsHidden as optional without default", () => {
    expect(emptyOverrideDoc().graphicsHidden).toBeUndefined();
    expect(OverrideDocSchema.parse({ graphicsHidden: true }).graphicsHidden).toBe(true);
  });

  it("parses Split.ownFraming and keeps legacy bare-number splits undefined", () => {
    const doc = OverrideDocSchema.parse({
      splits: [1.5, { at: 3, src: 3, id: "3000", ownFraming: true }],
    });
    expect(doc.splits[0]?.ownFraming).toBeUndefined();
    expect(doc.splits[1]?.ownFraming).toBe(true);
    expect([...ownFramingSplitIds(doc.splits)]).toEqual(["3000"]);
  });

  it("parses plainTakeOrdinal, isPlainTakeKey, isLookPieceKey, and parkedOverrideKey", () => {
    expect(plainTakeOrdinal("take-2-1@3000")).toEqual({ n: 2, k: 1 });
    expect(plainTakeOrdinal("take-0")).toEqual({ n: 0, k: 0 });
    expect(plainTakeOrdinal("take-kept-1000")).toBeNull();
    expect(isPlainTakeKey("take-1@s1")).toBe(true);
    expect(isLookPieceKey("take-kept-1000@s1")).toBe(true);
    expect(isLookPieceKey(parkedOverrideKey("take-1"))).toBe(false);
    expect(parkedOverrideBaseKey(parkedOverrideKey("scene-1"))).toBe("scene-1");
  });
});

describe("ownFraming on split take halves", () => {
  it("stops inheriting root video/pip on flagged plain take halves and drops carried framing", () => {
    const doc = OverrideDocSchema.parse({
      splits: [{ at: 4, src: 4, id: "4000", ownFraming: true }],
      scenes: {
        "take-0": { video: { scale: 1.5, dy: 0.1 } },
      },
    });
    const own = ownFramingSplitIds(doc.splits);
    expect(effectiveOverride(doc.scenes, "take-0@4000", own)?.video).toBeUndefined();

    const cues: SceneCue[] = [
      { id: "take-0", kind: "plain", layout: "full-bleed", startSec: 0, endSec: 4 },
      {
        id: "take-0@4000",
        kind: "plain",
        layout: "full-bleed",
        startSec: 4,
        endSec: 8,
        video: { scale: 1.5 },
      },
    ];
    const applied = applyOverrides(cues, doc);
    expect(applied.cues[0]?.video).toEqual({ scale: 1.5, dy: 0.1 });
    expect(applied.cues[1]?.video).toBeUndefined();
  });
});

describe("remapSceneOverrides added-graphic guard (d5042cc)", () => {
  it("never moves an added graphic's edits or re-keys a planned edit onto an added cue", () => {
    const doc = OverrideDocSchema.parse({
      scenes: {
        "added-1": { anchor: { startWord: 0, endWord: 5 }, layout: "video-top" },
        "scene-0": { anchor: { startWord: 0, endWord: 5 }, layout: "graphic-only" },
      },
    });
    const cues: SceneCue[] = [
      {
        id: "added-1",
        layout: "video-top",
        startSec: 0,
        endSec: 3,
        anchor: { startWord: 0, endWord: 5 },
      },
      {
        id: "scene-0",
        layout: "video-top",
        startSec: 4,
        endSec: 7,
        anchor: { startWord: 20, endWord: 25 },
      },
    ];
    const res = remapSceneOverrides(doc, cues);
    expect(res.doc.scenes["added-1"]?.layout).toBe("video-top");
    expect(res.doc.scenes["scene-0#orphaned"]?.layout).toBe("graphic-only");
  });
});

describe("pass1SplitPoints, splitCuesWithLanding, survivingLandings, doubleCutNotes", () => {
  it("filters inert splits in pass1SplitPoints and tracks landings + double-cut notes", () => {
    const map = mapFromKeptSpans([
      { srcIn: 0, srcOut: 5, outIn: 0, outOut: 5 },
      { srcIn: 10, srcOut: 15, outIn: 5, outOut: 10 },
    ]);
    const doc = OverrideDocSchema.parse({
      splits: [
        { at: 2, src: 2, id: "live" },
        { at: 4, src: 7, id: "inert" },
        { at: 2.5, src: 12, id: "drifted" },
      ],
    });
    expect(pass1SplitPoints(doc.splits, map).map((p) => p.id)).toEqual(["live", "drifted"]);

    const graphicCues: SceneCue[] = [
      { id: "scene-0", layout: "graphic-only", startSec: 0, endSec: 5 },
    ];
    const split = splitThenDropHidden(graphicCues, doc, pass1SplitPoints(doc.splits, map));
    expect(split.landed.get("drifted")).toBe("scene-0");
    expect(split.landedHost.get("drifted")).toBe("scene-0@live");

    const survived = survivingLandings(split.landedHost, split.cues);
    expect(survived.has("drifted")).toBe(true);

    const pass2Input: SceneCue[] = [
      ...split.cues,
      { id: "take-0", kind: "plain", layout: "full-bleed", startSec: 5, endSec: 10 },
    ];
    const notes = doubleCutNotes(doc.splits, survived, split.landedHost, pass2Input, map);
    expect(notes).toEqual(["split drifted cuts only scene-0 now (it used to cut take-0 too)"]);
    expect(splitCuesWithLanding(graphicCues, [{ at: 2, id: "live" }]).landed.get("live")).toBe(
      "scene-0",
    );
  });
});
