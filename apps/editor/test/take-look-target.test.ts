import { describe, expect, it } from "vite-plus/test";
import { TimeMap, type SceneCue } from "@ossclip/core/browser";
import {
  lookCoalesceKey,
  pieceAnchor,
  pieceSelection,
  revalidateSelection,
  selectedPiece,
  stagePressTarget,
  walkPiece,
  withVideoPreview,
} from "../src/takeLookTarget";
import type { Selection } from "../src/Overlay";

const keep = (...ranges: Array<[number, number]>): TimeMap =>
  new TimeMap(ranges.map(([srcIn, srcOut]) => ({ srcIn, srcOut, kind: "keep" as const })));
const plain = (id: string, startSec: number, endSec: number): SceneCue => ({
  id,
  kind: "plain",
  layout: "full-bleed",
  startSec,
  endSec,
});
const graphic = (id: string, startSec: number, endSec: number): SceneCue => ({
  id,
  layout: "video-top",
  component: "StatCard",
  props: { label: "X", value: "1" },
  startSec,
  endSec,
});

const CLOCK = keep([0, 30]);
const CUES: SceneCue[] = [
  plain("take-1", 0, 10),
  plain("take-kept-10000", 10, 12),
  plain("take-1", 12, 20),
  graphic("scene-2", 20, 25),
  plain("take-2", 25, 30),
];
const LEAD = CUES[0]!;
const TAIL = CUES[2]!;
const tailSel = (): Selection => ({
  sceneId: "take-1",
  elementId: null,
  pieceExtent: { srcIn: 12, srcOut: 20 },
});

describe("pieceAnchor", () => {
  it("is the hull of the source a plain piece plays, across a seam too", () => {
    expect(pieceAnchor(TAIL, CLOCK)).toEqual({ srcIn: 12, srcOut: 20 });
    expect(pieceAnchor(plain("take-1", 0, 7), keep([0, 2], [5, 30]))).toEqual({
      srcIn: 0,
      srcOut: 10,
    });
  });

  it("is null with no clock, for a graphic, and for a window that plays nothing", () => {
    expect(pieceAnchor(TAIL, null)).toBeNull();
    expect(pieceAnchor(CUES[3]!, CLOCK)).toBeNull();
    expect(pieceAnchor(plain("take-9", 40, 50), CLOCK)).toBeNull();
  });
});

describe("selectedPiece", () => {
  it("resolves the tail, not the lead that shares its id", () => {
    expect(selectedPiece(CUES, tailSel(), CLOCK)).toBe(TAIL);
  });

  it("after a live cut in front, the same extent still resolves the same piece", () => {
    const clock = keep([0, 2], [5, 30]);
    const cues = [
      plain("take-1", 0, 7),
      plain("take-kept-10000", 7, 9),
      plain("take-1", 9, 17),
      graphic("scene-2", 17, 22),
      plain("take-2", 22, 27),
    ];
    expect(selectedPiece(cues, tailSel(), clock)).toBe(cues[2]);
  });

  it("footage cut gives null, and revalidation clears the selection", () => {
    const clock = keep([0, 12], [20, 30]);
    const cues = [
      plain("take-1", 0, 10),
      plain("take-kept-10000", 10, 12),
      graphic("scene-2", 12, 17),
      plain("take-2", 17, 22),
    ];
    expect(selectedPiece(cues, tailSel(), clock)).toBeNull();
    expect(revalidateSelection(tailSel(), cues, clock)).toBeNull();
  });

  it("a tie goes to the earlier startSec", () => {
    const cues = [plain("take-3", 10, 15), plain("take-2", 5, 10)];
    const sel: Selection = { sceneId: "x", elementId: null, pieceExtent: { srcIn: 8, srcOut: 12 } };
    expect(selectedPiece(cues, sel, CLOCK)).toBe(cues[1]);
  });

  it("an overlap under 1 ms counts as none", () => {
    const sel: Selection = {
      sceneId: "take-1",
      elementId: null,
      pieceExtent: { srcIn: 19.9996, srcOut: 20.0004 },
    };
    expect(selectedPiece([TAIL], sel, CLOCK)).toBeNull();
  });

  it("is null with no extent or no clock", () => {
    expect(selectedPiece(CUES, { sceneId: "take-1", elementId: null }, CLOCK)).toBeNull();
    expect(selectedPiece(CUES, tailSel(), null)).toBeNull();
  });
});

describe("revalidateSelection", () => {
  it("returns the same selection when nothing moved", () => {
    const sel = tailSel();
    expect(revalidateSelection(sel, CUES, CLOCK)).toBe(sel);
  });

  it("follows the tail across a keep in front and its undo", () => {
    const before = keep([0, 2], [4, 30]);
    const beforeCues = [
      plain("take-1", 0, 8),
      plain("take-kept-10000", 8, 10),
      plain("take-1", 10, 18),
      graphic("scene-2", 18, 23),
      plain("take-2", 23, 28),
    ];
    const after = keep([0, 30]);
    const afterCues = [
      plain("take-1", 0, 2),
      plain("take-kept-2000", 2, 4),
      plain("take-1", 4, 10),
      plain("take-kept-10000", 10, 12),
      plain("take-1", 12, 20),
      graphic("scene-2", 20, 25),
      plain("take-2", 25, 30),
    ];
    let sel: Selection | null = tailSel();
    sel = revalidateSelection(sel, beforeCues, before);
    expect(selectedPiece(beforeCues, sel!, before)).toBe(beforeCues[2]);
    sel = revalidateSelection(sel!, afterCues, after);
    expect(selectedPiece(afterCues, sel!, after)).toBe(afterCues[4]);
    sel = revalidateSelection(sel!, beforeCues, before);
    expect(selectedPiece(beforeCues, sel!, before)).toBe(beforeCues[2]);
    expect(sel).toEqual(tailSel());
  });

  it("split follows the half holding more of the old extent", () => {
    const split = [
      ...CUES.slice(0, 2),
      plain("take-1", 12, 14),
      plain("take-1@14000", 14, 20),
      ...CUES.slice(3),
    ];
    const sel = revalidateSelection(tailSel(), split, CLOCK);
    expect(sel).toEqual({
      sceneId: "take-1@14000",
      elementId: null,
      pieceExtent: { srcIn: 14, srcOut: 20 },
    });
    const undone = revalidateSelection(sel!, CUES, CLOCK);
    expect(undone).toEqual(tailSel());
    expect(revalidateSelection(undone!, split, CLOCK)).toEqual(sel);
  });

  it("a legacy selection with no extent gets one by id", () => {
    expect(revalidateSelection({ sceneId: "take-1", elementId: null }, CUES, CLOCK)).toEqual({
      sceneId: "take-1",
      elementId: null,
      pieceExtent: { srcIn: 0, srcOut: 10 },
    });
  });

  it("leaves graphic, unknown, and clockless selections untouched", () => {
    for (const sel of [
      { sceneId: "scene-2", elementId: "title" },
      { sceneId: "scene-9", elementId: null },
    ] satisfies Selection[]) {
      expect(revalidateSelection(sel, CUES, CLOCK)).toBe(sel);
    }
    const legacy: Selection = { sceneId: "take-1", elementId: null };
    expect(revalidateSelection(legacy, CUES, null)).toBe(legacy);
  });
});

describe("walkPiece", () => {
  it("walks piece by piece without jumping back to the lead's index", () => {
    let sel: Selection | null = pieceSelection(LEAD, CLOCK);
    sel = walkPiece(CUES, sel, 1, CLOCK);
    expect(sel).toEqual({
      sceneId: "take-kept-10000",
      elementId: null,
      pieceExtent: { srcIn: 10, srcOut: 12 },
    });
    sel = walkPiece(CUES, sel!, 1, CLOCK);
    expect(sel).toEqual(tailSel());
    sel = walkPiece(CUES, sel!, 1, CLOCK);
    expect(sel).toEqual({ sceneId: "scene-2", elementId: null });
    expect(walkPiece(CUES, sel!, -1, CLOCK)).toEqual(tailSel());
  });

  it("returns null at either end or when an extent no longer resolves", () => {
    expect(walkPiece(CUES, pieceSelection(LEAD, CLOCK), -1, CLOCK)).toBeNull();
    expect(walkPiece(CUES, pieceSelection(CUES[4]!, CLOCK), 1, CLOCK)).toBeNull();
    const gone: Selection = {
      sceneId: "take-1",
      elementId: null,
      pieceExtent: { srcIn: 40, srcOut: 50 },
    };
    expect(walkPiece(CUES, gone, 1, CLOCK)).toBeNull();
  });
});

describe("stagePressTarget", () => {
  it("resolves the piece with the hit id at the playhead", () => {
    expect(stagePressTarget(CUES, "take-1", 15, CLOCK)).toEqual({ kind: "piece", piece: TAIL });
    expect(stagePressTarget(CUES, "take-1", 5, CLOCK)).toEqual({ kind: "piece", piece: LEAD });
  });

  it("picks the nearest piece when the playhead is just off", () => {
    expect(stagePressTarget(CUES, "take-1", 11.9, CLOCK)).toEqual({ kind: "piece", piece: TAIL });
    expect(stagePressTarget(CUES, "take-1", 10.1, CLOCK)).toEqual({ kind: "piece", piece: LEAD });
    expect(stagePressTarget(CUES, "take-1", 11, CLOCK)).toEqual({ kind: "piece", piece: LEAD });
  });

  it("is unresolved with no frame, no clock, or no footage", () => {
    expect(stagePressTarget(CUES, "take-1", null, CLOCK)).toEqual({ kind: "unresolved" });
    expect(stagePressTarget(CUES, "take-1", 15, null)).toEqual({ kind: "unresolved" });
    expect(stagePressTarget([plain("take-9", 40, 50)], "take-9", 45, CLOCK)).toEqual({
      kind: "unresolved",
    });
    expect(stagePressTarget(CUES, "take-7", 15, CLOCK)).toEqual({ kind: "unresolved" });
  });

  it("keeps id for graphics", () => {
    expect(stagePressTarget(CUES, "scene-2", 22, CLOCK)).toEqual({ kind: "id" });
    expect(stagePressTarget(CUES, "scene-2", null, null)).toEqual({ kind: "id" });
  });
});

describe("lookCoalesceKey and withVideoPreview", () => {
  it("keys per piece and per unit", () => {
    const ranges = [{ srcIn: 12, srcOut: 20 }];
    expect(lookCoalesceKey(ranges, "framing")).toBe("look:12:framing");
    expect(lookCoalesceKey(ranges, "pipPos")).toBe("look:12:pipPos");
  });

  it("applies look-mode video preview only to the resolved piece", () => {
    const out = withVideoPreview(
      CUES,
      { sceneId: "take-1", patch: { scale: 1.5 }, pieceExtent: { srcIn: 12, srcOut: 20 } },
      CLOCK,
    );
    expect(out[0]!.video).toBeUndefined();
    expect(out[2]!.video).toEqual({ scale: 1.5 });
  });
});
