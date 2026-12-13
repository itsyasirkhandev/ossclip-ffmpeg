// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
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

  it("stores the src App resolved through the OLD clock, in the same one commit", () => {
    // The panel's window is old-clock, so App maps it with `oldToSourceSec`
    // — the reducer just records what arrives (cut-review rework).
    const s = editReducer(initialEditState(), {
      type: "cutWords",
      words: [{ srcStart: 4, was: "hello" }],
      windows: [{ startSec: 1.0, endSec: 1.6, src: { startSec: 4, endSec: 4.6 } }],
    });
    expect(s.doc.cuts).toEqual([{ startSec: 1.0, endSec: 1.6, src: { startSec: 4, endSec: 4.6 } }]);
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

describe("cleanup veto actions (cut review step 3)", () => {
  it("setReasonEnabled(false) writes the category veto, and dirty/undo come free from commit()", () => {
    let s = editReducer(initialEditState(), {
      type: "setReasonEnabled",
      reason: "pause",
      enabled: false,
    });
    expect(s.doc.cleanup.reasons.pause).toBe(false);
    expect(s.dirty).toBe(true);
    expect(s.past).toHaveLength(1);
    s = editReducer(s, { type: "undo" });
    expect(s.doc.cleanup.reasons.pause).toBeUndefined();
  });

  it("setReasonEnabled(true) DELETES the key — never writes true (the captionsHidden rule)", () => {
    let s = editReducer(initialEditState(), {
      type: "setReasonEnabled",
      reason: "pause",
      enabled: false,
    });
    s = editReducer(s, { type: "setReasonEnabled", reason: "pause", enabled: true });
    expect("pause" in s.doc.cleanup.reasons).toBe(false);
  });

  it("toggleKept removes by OVERLAP, not endpoint equality — a re-produce can shift the boundary", () => {
    // The veto was stored against 12.4..13.1; the seam the user clicks after
    // a re-produce says 12.433..13.1. The click must still UN-veto.
    let s = editReducer(initialEditState(), { type: "toggleKept", srcIn: 12.4, srcOut: 13.1 });
    s = editReducer(s, { type: "toggleKept", srcIn: 12.433, srcOut: 13.1 });
    expect(s.doc.cleanup.kept).toEqual([]);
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
    let s = editReducer(before, {
      type: "rekeyCaptionKeys",
      mapping: [{ fromMs: 1000, toMs: 1420 }],
    });
    s = editReducer(s, { type: "undo" });
    expect(s.doc).toEqual(before.doc);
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
