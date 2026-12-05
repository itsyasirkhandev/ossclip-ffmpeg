// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { OverrideDocSchema, type SceneCue } from "@ossclip/core/browser";
import { editReducer, initialEditState, useEdits } from "../src/useEdits";

describe("cutWords — Remove captions + video (§59b revisited)", () => {
  const cutTwo = () =>
    editReducer(initialEditState(), {
      type: "cutWords",
      words: [
        { srcStart: 4, was: "hello" },
        { srcStart: 5.5, was: "world" },
      ],
      windows: [{ startSec: 1.0, endSec: 1.6 }],
    });

  it("writes the hides AND the cut in ONE commit — one undo reverts both together", () => {
    let s = cutTwo();
    expect(s.doc.captionWordsHidden).toEqual({
      w4000: { was: "hello" },
      w5500: { was: "world" },
    });
    expect(s.doc.cuts).toEqual([{ startSec: 1.0, endSec: 1.6 }]);
    expect(s.past).toHaveLength(1);
    s = editReducer(s, { type: "undo" });
    expect(s.doc.captionWordsHidden).toEqual({});
    expect(s.doc.cuts).toEqual([]);
  });

  it("a src-LESS dispatch writes no src key — the legacy marked-only shape (App's null-mapper fallback)", () => {
    const s = cutTwo();
    expect("src" in s.doc.cuts[0]!).toBe(false);
  });

  it("stores the src App resolved through the OLD clock, in the same one commit", () => {
    // The panel's window is old-clock, so App maps it with `oldToSourceSec`
    // — the reducer just records what arrives (cut-review rework).
    const s = editReducer(initialEditState(), {
      type: "cutWords",
      words: [{ srcStart: 4, was: "hello" }],
      windows: [{ startSec: 1.0, endSec: 1.6, src: { startSec: 4, endSec: 4.6 } }],
    });
    expect(s.doc.cuts).toEqual([
      { startSec: 1.0, endSec: 1.6, src: { startSec: 4, endSec: 4.6 } },
    ]);
    expect(s.doc.captionWordsHidden).toEqual({ w4000: { was: "hello" } });
    expect(s.past).toHaveLength(1);
  });

  it("a Delete-all dispatch writes every window and every hide in ONE commit — one undo takes it all back", () => {
    // "Delete all" is one gesture however many occurrences it spans: the
    // multi-window arm of the same action (2026-09-26).
    const s = editReducer(initialEditState(), {
      type: "cutWords",
      words: [
        { srcStart: 4, was: "hello" },
        { srcStart: 40, was: "hello" },
      ],
      windows: [
        { startSec: 1.0, endSec: 1.6 },
        { startSec: 12.0, endSec: 12.6 },
      ],
    });
    expect(s.doc.captionWordsHidden).toEqual({
      w4000: { was: "hello" },
      w40000: { was: "hello" },
    });
    expect(s.doc.cuts).toEqual([
      { startSec: 1.0, endSec: 1.6 },
      { startSec: 12.0, endSec: 12.6 },
    ]);
    expect(s.past).toHaveLength(1);
    expect(editReducer(s, { type: "undo" }).doc.cuts).toEqual([]);
  });

  it("a repeat of the same src range replaces its predecessor — the cutChunk dedupe arm, shared", () => {
    let s = editReducer(initialEditState(), {
      type: "cutWords",
      words: [{ srcStart: 4, was: "hello" }],
      windows: [{ startSec: 1.0, endSec: 1.6, src: { startSec: 4, endSec: 4.6 } }],
    });
    s = editReducer(s, {
      type: "cutWords",
      words: [{ srcStart: 4, was: "hello" }],
      windows: [{ startSec: 1.0, endSec: 1.6, src: { startSec: 4, endSec: 4.6 } }],
    });
    expect(s.doc.cuts).toHaveLength(1);
  });

  it("never touches a src-anchored sibling cut at the same window (the cutChunk rule)", () => {
    const withAppliedCut = editReducer(initialEditState(), { type: "load", doc: {
      theme: {}, scenes: {}, captions: {}, captionWordsHidden: {}, splits: [],
      cuts: [{ startSec: 1.0, endSec: 1.6, src: { startSec: 43.4, endSec: 44.0 } }],
    } });
    const s = editReducer(withAppliedCut, {
      type: "cutWords",
      words: [{ srcStart: 4, was: "hello" }],
      windows: [{ startSec: 1.0, endSec: 1.6 }],
    });
    expect(s.doc.cuts).toHaveLength(2);
    // The applied entry survives, byte-for-byte, same src...
    expect(s.doc.cuts).toContainEqual({
      startSec: 1.0, endSec: 1.6, src: { startSec: 43.4, endSec: 44.0 },
    });
    // ...plus a fresh, independent, src-less entry for the new decision.
    expect(s.doc.cuts).toContainEqual({ startSec: 1.0, endSec: 1.6 });
  });

  it("replaces a stale SRC-LESS entry at the exact window rather than stacking a duplicate", () => {
    let s = cutTwo();
    s = editReducer(s, {
      type: "cutWords",
      words: [{ srcStart: 4, was: "hello" }],
      windows: [{ startSec: 1.0, endSec: 1.6 }],
    });
    expect(s.doc.cuts).toEqual([{ startSec: 1.0, endSec: 1.6 }]);
  });

  it("an already-hidden key keeps its stored `was` — the hideCaptionWords guard", () => {
    const hidden = editReducer(initialEditState(), {
      type: "hideCaptionWords",
      words: [{ srcStart: 4, was: "hello" }],
    });
    const s = editReducer(hidden, {
      type: "cutWords",
      // The re-delete sees the LIVE text after a retype — the stored guard
      // must survive, like `captionEditWas` for retypes.
      words: [{ srcStart: 4, was: "hullo" }],
      windows: [{ startSec: 1.0, endSec: 1.6 }],
    });
    expect(s.doc.captionWordsHidden).toEqual({ w4000: { was: "hello" } });
  });
});

describe("pip bubble editing (R14 §52)", () => {
  it("patchPip merges field by field, like patchVideo", () => {
    let s = editReducer(initialEditState(), {
      type: "patchPip", sceneId: "scene-0", patch: { cornerRadius: 0.3 },
    });
    s = editReducer(s, { type: "patchPip", sceneId: "scene-0", patch: { y: 0.2 } });
    expect(s.doc.scenes["scene-0"]!.pip).toEqual({ cornerRadius: 0.3, y: 0.2 });
  });

  it("clearPip DELETES the key — a pip restating the defaults is still an override", () => {
    let s = editReducer(initialEditState(), {
      type: "patchPip", sceneId: "scene-0", patch: { cornerRadius: 1 },
    });
    s = editReducer(s, { type: "clearPip", sceneId: "scene-0" });
    expect("pip" in s.doc.scenes["scene-0"]!).toBe(false);
  });

  it("clearPip on a scene without one is a no-op", () => {
    const s = initialEditState();
    expect(editReducer(s, { type: "clearPip", sceneId: "scene-0" })).toBe(s);
  });

  it("a layout swap KEEPS the pip — it re-applies when the scene returns to pip-bubble", () => {
    // Unlike the graphic rect (whose geometry belongs to one layout's slot),
    // the pip override is scoped at RENDER time: other layouts ignore it, so
    // there is nothing stale for a swap to leave behind.
    let s = editReducer(initialEditState(), {
      type: "patchPip", sceneId: "scene-0", patch: { cornerRadius: 0.2 },
    });
    s = editReducer(s, { type: "patchLayout", sceneId: "scene-0", layout: "video-top" });
    expect(s.doc.scenes["scene-0"]!.pip).toEqual({ cornerRadius: 0.2 });
  });
});

describe("setCaptionsHidden (the global Captions toggle)", () => {
  it("hide writes captionsHidden: true as one undo-able commit", () => {
    const s = editReducer(initialEditState(), { type: "setCaptionsHidden", hidden: true });
    expect(s.doc.captionsHidden).toBe(true);
    expect(s.dirty).toBe(true);
    expect(s.past).toHaveLength(1);
  });

  it("show DELETES the key rather than writing false — the clearVideo rule", () => {
    let s = editReducer(initialEditState(), { type: "setCaptionsHidden", hidden: true });
    s = editReducer(s, { type: "setCaptionsHidden", hidden: false });
    expect("captionsHidden" in s.doc).toBe(false);
  });

  it("no-op guard both ways: re-committing the current state mints no undo step", () => {
    const fresh = initialEditState();
    // Already visible — "show" must return the SAME state object, not a
    // byte-identical copy that pushes a phantom undo entry.
    expect(editReducer(fresh, { type: "setCaptionsHidden", hidden: false })).toBe(fresh);
    const hidden = editReducer(fresh, { type: "setCaptionsHidden", hidden: true });
    expect(editReducer(hidden, { type: "setCaptionsHidden", hidden: true })).toBe(hidden);
  });

  it("undo/redo walk the toggle like any other edit", () => {
    let s = editReducer(initialEditState(), { type: "setCaptionsHidden", hidden: true });
    s = editReducer(s, { type: "undo" });
    expect(s.doc.captionsHidden).toBeUndefined();
    s = editReducer(s, { type: "redo" });
    expect(s.doc.captionsHidden).toBe(true);
  });
});

describe("setColorGrade (the global Color section)", () => {
  it("stores an object, an explicit false, and DELETES the key on undefined — three states, not two", () => {
    let s = editReducer(initialEditState(), {
      type: "setColorGrade", value: { preset: "punchy", intensity: 0.5 },
    });
    expect(s.doc.colorGrade).toEqual({ preset: "punchy", intensity: 0.5 });
    expect(s.dirty).toBe(true);
    s = editReducer(s, { type: "setColorGrade", value: false });
    expect(s.doc.colorGrade).toBe(false);
    // `undefined` is "inherit", a DIFFERENT decision from `false` (produce's
    // override layer falls through vs switches off) — so the key must go,
    // not flip.
    s = editReducer(s, { type: "setColorGrade", value: undefined });
    expect("colorGrade" in s.doc).toBe(false);
  });

  it("no-op guards: re-committing the current state mints no undo step", () => {
    const fresh = initialEditState();
    expect(editReducer(fresh, { type: "setColorGrade", value: undefined })).toBe(fresh);
    const graded = editReducer(fresh, { type: "setColorGrade", value: { preset: "mono" } });
    expect(editReducer(graded, { type: "setColorGrade", value: { preset: "mono" } })).toBe(graded);
  });

  it("slider commits under one coalesce key collapse into one undo step (B5)", () => {
    let s = editReducer(initialEditState(), {
      type: "setColorGrade", value: { preset: "mono", intensity: 0.4 }, coalesce: "colorGrade:intensity",
    });
    s = editReducer(s, {
      type: "setColorGrade", value: { preset: "mono", intensity: 0.6 }, coalesce: "colorGrade:intensity",
    });
    expect(s.past).toHaveLength(1);
    s = editReducer(s, { type: "undo" });
    expect("colorGrade" in s.doc).toBe(false);
  });

  it("round-trips the overrides schema — what the editor writes, produce parses", () => {
    const s = editReducer(initialEditState(), {
      type: "setColorGrade", value: { lut: "kodak.cube", exposure: 0.5 },
    });
    expect(OverrideDocSchema.safeParse(s.doc).success).toBe(true);
    const off = editReducer(s, { type: "setColorGrade", value: false });
    expect(OverrideDocSchema.safeParse(off.doc).success).toBe(true);
  });
});

describe("cleanup veto actions (cut review step 3)", () => {
  it("setReasonEnabled(false) writes the category veto, and dirty/undo come free from commit()", () => {
    let s = editReducer(initialEditState(), {
      type: "setReasonEnabled", reason: "pause", enabled: false,
    });
    expect(s.doc.cleanup.reasons.pause).toBe(false);
    expect(s.dirty).toBe(true);
    expect(s.past).toHaveLength(1);
    s = editReducer(s, { type: "undo" });
    expect(s.doc.cleanup.reasons.pause).toBeUndefined();
  });

  it("setReasonEnabled(true) DELETES the key — never writes true (the captionsHidden rule)", () => {
    let s = editReducer(initialEditState(), {
      type: "setReasonEnabled", reason: "pause", enabled: false,
    });
    s = editReducer(s, { type: "setReasonEnabled", reason: "pause", enabled: true });
    expect("pause" in s.doc.cleanup.reasons).toBe(false);
  });

  it("re-enabling swallows a tolerated on-disk true instead of preserving dead weight", () => {
    const loaded = OverrideDocSchema.parse({ cleanup: { reasons: { retake: true } } });
    let s = editReducer(initialEditState(), { type: "load", doc: loaded });
    s = editReducer(s, { type: "setReasonEnabled", reason: "retake", enabled: true });
    expect("retake" in s.doc.cleanup.reasons).toBe(false);
    expect(s.dirty).toBe(true);
  });

  it("no-op guards both ways — an unchanged document mints no undo step", () => {
    const base = initialEditState();
    // Already enabled (key absent): re-enabling is the SAME state object.
    expect(editReducer(base, { type: "setReasonEnabled", reason: "pause", enabled: true })).toBe(base);
    const disabled = editReducer(base, {
      type: "setReasonEnabled", reason: "pause", enabled: false,
    });
    expect(
      editReducer(disabled, { type: "setReasonEnabled", reason: "pause", enabled: false }),
    ).toBe(disabled);
  });

  it("toggleKept adds an individual veto, and toggling again removes the entry (never a false-ish value)", () => {
    let s = editReducer(initialEditState(), { type: "toggleKept", srcIn: 12.4, srcOut: 13.1 });
    expect(s.doc.cleanup.kept).toEqual([{ srcIn: 12.4, srcOut: 13.1 }]);
    expect(s.past).toHaveLength(1);
    s = editReducer(s, { type: "toggleKept", srcIn: 12.4, srcOut: 13.1 });
    expect(s.doc.cleanup.kept).toEqual([]);
  });

  it("toggleKept removes by OVERLAP, not endpoint equality — a re-produce can shift the boundary", () => {
    // The veto was stored against 12.4..13.1; the seam the user clicks after
    // a re-produce says 12.433..13.1. The click must still UN-veto.
    let s = editReducer(initialEditState(), { type: "toggleKept", srcIn: 12.4, srcOut: 13.1 });
    s = editReducer(s, { type: "toggleKept", srcIn: 12.433, srcOut: 13.1 });
    expect(s.doc.cleanup.kept).toEqual([]);
  });

  it("a degenerate span is refused — an entry that can never overlap anything is dead weight", () => {
    const base = initialEditState();
    expect(editReducer(base, { type: "toggleKept", srcIn: 5, srcOut: 5 })).toBe(base);
  });
});

// Same mount conventions as cover-panel.test.ts: real createRoot, mocked
// fetch, no module mocking.
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("save() stamps scene anchors from the synced live cues (handoff-edit-anchoring)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const anchoredCue = (id: string, anchor: { startWord: number; endWord: number }): SceneCue => ({
    id,
    layout: "video-top",
    component: "StatCard",
    props: { label: "CODE CHURN", value: "861%", inverted: false },
    startSec: 0,
    endSec: 5,
    anchor,
  });

  it("PUTs a body whose scene entry carries the synced cue's anchor — and leaves the in-memory doc unstamped", async () => {
    const fetchSpy = vi.fn(async () => ({ ok: true }) as Response);
    vi.stubGlobal("fetch", fetchSpy);
    let api!: ReturnType<typeof useEdits>;
    const Harness = (): null => {
      api = useEdits();
      return null;
    };
    const root = createRoot(document.createElement("div"));
    act(() => {
      root.render(React.createElement(Harness));
    });
    // An edit mints the scene-0 entry; syncCues feeds the live cue list the
    // way App's effect does.
    act(() => api.patchProps("scene-0", { value: "999%" }));
    act(() => api.syncCues([anchoredCue("scene-0", { startWord: 4, endWord: 9 })]));
    await act(async () => {
      await api.save();
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/overrides");
    expect(init.method).toBe("PUT");
    // Parsed back through the same schema the server's PUT handler runs, so
    // this asserts the anchor SURVIVES the round-trip, not just that some
    // bytes were sent. The user's own edit rides along unharmed.
    const body = OverrideDocSchema.parse(JSON.parse(init.body as string));
    expect(body.scenes["scene-0"]!.anchor).toEqual({ startWord: 4, endWord: 9 });
    expect(body.scenes["scene-0"]!.props).toEqual({ value: "999%" });
    // The in-memory doc deliberately stays UNstamped (a `load` dispatch would
    // clear undo history; the stamp is recomputed on every save) — but the
    // save still marked the state clean.
    expect(api.doc.scenes["scene-0"]!.anchor).toBeUndefined();
    expect(api.dirty).toBe(false);
    act(() => root.unmount());
  });
});

describe("cleanup dismissals (cut-review rework, 2026-08-26)", () => {
  it("dismissRemoval stores the range and subsumes any overlapping veto", () => {
    let s = editReducer(initialEditState(), { type: "toggleKept", srcIn: 5, srcOut: 7 });
    expect(s.doc.cleanup.kept).toEqual([{ srcIn: 5, srcOut: 7 }]);
    s = editReducer(s, { type: "dismissRemoval", srcIn: 5.1, srcOut: 6.9 });
    // One state per range: the veto goes, the dismissal stands.
    expect(s.doc.cleanup.kept).toEqual([]);
    expect(s.doc.cleanup.dismissed).toEqual([{ srcIn: 5.1, srcOut: 6.9 }]);
  });

  it("a second overlapping dismissal is a no-op; a degenerate span is refused", () => {
    let s = editReducer(initialEditState(), { type: "dismissRemoval", srcIn: 5, srcOut: 7 });
    expect(editReducer(s, { type: "dismissRemoval", srcIn: 6, srcOut: 6.5 })).toBe(s);
    expect(editReducer(s, { type: "dismissRemoval", srcIn: 9, srcOut: 9 })).toBe(s);
  });

  it("restoreDismissed removes by overlap and no-ops when nothing matches", () => {
    let s = editReducer(initialEditState(), { type: "dismissRemoval", srcIn: 5, srcOut: 7 });
    expect(editReducer(s, { type: "restoreDismissed", srcIn: 20, srcOut: 21 })).toBe(s);
    s = editReducer(s, { type: "restoreDismissed", srcIn: 5.5, srcOut: 6 });
    expect(s.doc.cleanup.dismissed).toEqual([]);
  });

  it("dismissals undo like any other edit", () => {
    let s = editReducer(initialEditState(), { type: "dismissRemoval", srcIn: 5, srcOut: 7 });
    s = editReducer(s, { type: "undo" });
    expect(s.doc.cleanup.dismissed).toEqual([]);
  });
});

describe("rekeyCaptionKeys — caption anchors after a range re-transcription (Phase A)", () => {
  /** A doc holding one of each source-keyed caption record, all on w1000. */
  const seeded = () => ({
    ...initialEditState(),
    doc: OverrideDocSchema.parse({
      captions: { w1000: { text: "JSON", was: "Jason" } },
      captionWordsHidden: { w1000: { was: "um" } },
      captionLineTiming: { w1000: { lead: -0.2, tail: 0.4 } },
      captionRangeEdits: [{ fromKey: "w1000", toKey: "w2000", text: "new", was: "old" }],
    }),
  });

  it("moves every record type onto the corrected stamps in ONE commit", () => {
    const s = editReducer(seeded(), {
      type: "rekeyCaptionKeys",
      mapping: [
        { fromMs: 1000, toMs: 1420 },
        { fromMs: 2000, toMs: 2380 },
      ],
    });
    expect(s.doc.captions).toEqual({ w1420: { text: "JSON", was: "Jason" } });
    expect(s.doc.captionWordsHidden).toEqual({ w1420: { was: "um" } });
    expect(s.doc.captionLineTiming).toEqual({ w1420: { lead: -0.2, tail: 0.4 } });
    expect(s.doc.captionRangeEdits[0]).toMatchObject({ fromKey: "w1420", toKey: "w2380" });
    // ONE undo step, not four — the keep that triggered the re-decode and
    // the re-key it caused come back together.
    expect(s.past).toHaveLength(1);
  });

  it("undo puts every anchor back where the user's edit was made", () => {
    const before = seeded();
    let s = editReducer(before, { type: "rekeyCaptionKeys", mapping: [{ fromMs: 1000, toMs: 1420 }] });
    s = editReducer(s, { type: "undo" });
    expect(s.doc).toEqual(before.doc);
  });

  it("an empty mapping is a no-op — never a ⌘Z that appears to do nothing", () => {
    const before = seeded();
    expect(editReducer(before, { type: "rekeyCaptionKeys", mapping: [] })).toBe(before);
  });

  it("parks a collided entry and warns rather than overwriting the other", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const s = editReducer(
      {
        ...initialEditState(),
        doc: OverrideDocSchema.parse({
          captions: { w1000: { text: "a", was: "a" }, w1200: { text: "b", was: "b" } },
        }),
      },
      {
        type: "rekeyCaptionKeys",
        mapping: [
          { fromMs: 1000, toMs: 1500 },
          { fromMs: 1200, toMs: 1500 },
        ],
      },
    );
    expect(s.doc.captions).toEqual({
      w1500: { text: "a", was: "a" },
      w1200: { text: "b", was: "b" },
    });
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
