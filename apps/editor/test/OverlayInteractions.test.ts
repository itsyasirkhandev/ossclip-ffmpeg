// @vitest-environment jsdom
import React, { act, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type { PlayerRef } from "@remotion/player";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  livePreviewMap,
  previewClockMappers,
  type KeptSpan,
  type OverrideDoc,
  type SceneCue,
  type Segment,
} from "@ossclip/core/browser";
import { Overlay } from "../src/Overlay";
import { useEdits } from "../src/useEdits";
import { onSaveEffect } from "../src/save";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("⌘S while a render is running — the real onSave wiring (PLAN 2026-08-04 fix wave, scoped re-review)", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  function SaveHarness({
    renderRunning,
    startDirty,
  }: {
    renderRunning: boolean;
    startDirty: boolean;
  }) {
    const edits = useEdits();
    const stageRef = useRef<HTMLDivElement>(null);
    const playerRef = useRef<PlayerRef>(null);
    const [error, setError] = useState<string | null>(null);
    const [saveBlockedNotice, setSaveBlockedNotice] = useState(false);
    // Seeds a real dirty doc through the actual reducer — never a hand-set
    // boolean standing in for `edits.dirty` — so this test exercises the
    // same `dirty` value App.tsx's `onSave` reads.
    React.useEffect(() => {
      if (startDirty) edits.patchProps("scene-0", { value: "1%" });
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    // Byte-identical to App.tsx's `onSave` — see that file's own comment
    // beside its call to `onSaveEffect`.
    const onSave = () => {
      onSaveEffect({
        dirty: edits.dirty,
        renderRunning,
        save: edits.save,
        onBlocked: () => setSaveBlockedNotice(true),
        onSaveError: (message) => setError(message),
      });
    };
    return React.createElement(
      React.Fragment,
      null,
      // Stand-ins for App.tsx's `error`/`saveBlockedNotice`-driven UI —
      // enough to assert on without mounting the whole app shell.
      React.createElement("div", { "data-testid": "error", "data-value": error ?? "" }),
      React.createElement("div", {
        "data-testid": "save-blocked-notice",
        "data-value": saveBlockedNotice ? "shown" : "hidden",
      }),
      React.createElement("div", { ref: stageRef, "data-testid": "stage" }),
      React.createElement(Overlay, {
        stageRef,
        selection: null,
        onSelect: vi.fn(),
        edits,
        onSave,
        settings: { width: 1080, height: 1920, fps: 30 },
        cues: [],
        onToggleHelp: vi.fn(),
        playerRef,
        onTransport: vi.fn(),
        onVideoPreview: vi.fn(),
        onGraphicPreview: vi.fn(),
        cue: null,
      }),
    );
  }

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    document.elementFromPoint = () => null;
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.unstubAllGlobals();
  });

  const cmdS = () =>
    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "s", metaKey: true, bubbles: true, cancelable: true }),
      );
    });

  it("blocks the PUT, shows the dismissible notice, and does NOT switch to the fatal error view", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    await act(async () => {
      root.render(React.createElement(SaveHarness, { renderRunning: true, startDirty: true }));
    });
    await cmdS();
    // (a) no PUT fires.
    expect(fetchSpy).not.toHaveBeenCalled();
    // (b) the fatal view's trigger (`error`) never got set.
    expect(container.querySelector('[data-testid="error"]')!.getAttribute("data-value")).toBe("");
    // (c) the dismissible notice DID show — the block was surfaced, just not fatally.
    expect(
      container.querySelector('[data-testid="save-blocked-notice"]')!.getAttribute("data-value"),
    ).toBe("shown");
  });

  it("does nothing on a CLEAN doc — a reflexive ⌘S with nothing to save is a no-op, not a lockout", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    await act(async () => {
      root.render(React.createElement(SaveHarness, { renderRunning: true, startDirty: false }));
    });
    await cmdS();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(container.querySelector('[data-testid="error"]')!.getAttribute("data-value")).toBe("");
    expect(
      container.querySelector('[data-testid="save-blocked-notice"]')!.getAttribute("data-value"),
    ).toBe("hidden");
  });

  it("saves normally through the same wiring once no render is running", async () => {
    const fetchSpy = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchSpy);
    await act(async () => {
      root.render(React.createElement(SaveHarness, { renderRunning: false, startDirty: true }));
    });
    // The dispatch AND the `save()` promise chain it kicks off (which ends
    // in a `dispatch({type:"saved"})` React update) must be in the SAME
    // `act` call — splitting them, as an earlier draft of this test did,
    // let the state update land after `act` had already returned and
    // warned about testing outside of `act`.
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "s", metaKey: true, bubbles: true, cancelable: true }),
      );
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(fetchSpy).toHaveBeenCalledWith(
      "/api/overrides",
      expect.objectContaining({ method: "PUT" }),
    );
    expect(container.querySelector('[data-testid="error"]')!.getAttribute("data-value")).toBe("");
    expect(
      container.querySelector('[data-testid="save-blocked-notice"]')!.getAttribute("data-value"),
    ).toBe("hidden");
  });
});

/**
 * ⌘B under a LIVE cleanup veto (cut review step 4 follow-up, WRITE
 * direction): the playhead speaks the player's re-cut NEW clock, but
 * `splits[].at` speaks the LAST RENDER's output seconds. Mounted like the
 * ⌘S suite above — a real keydown at `window`, a real `useEdits` reducer —
 * with the REAL mappers (`livePreviewMap` + `previewClockMappers`, produce's
 * own functions) over the canonical one-vetoed-pause case: source 5..7
 * revived, old clock 8s, live clock 10s, so live t past the pause is old
 * t − 2 by hand.
 */
describe("⌘B split under a live cleanup veto — old-clock write, revived-material refusal (step 4 follow-up)", () => {
  const proposal: Segment[] = [
    { srcIn: 0, srcOut: 5, kind: "keep" },
    { srcIn: 5, srcOut: 7, kind: "remove", reason: "pause", confidence: 0.9 },
    { srcIn: 7, srcOut: 10, kind: "keep" },
  ];
  const oldSpans: KeptSpan[] = [
    { srcIn: 0, srcOut: 5, outIn: 0, outOut: 5 },
    { srcIn: 7, srcOut: 10, outIn: 5, outOut: 8 },
  ];
  const mappers = previewClockMappers(
    livePreviewMap(proposal, { reasons: { pause: false } }, [], oldSpans),
  );
  /** One take covering the whole live clock, so any mid-timeline playhead
   * clears the SPLIT_MIN_PIECE_SEC edge guard — that guard is not under
   * test here. */
  const take: SceneCue = {
    id: "take-0",
    kind: "plain",
    layout: "video-top",
    startSec: 0,
    endSec: 10,
  };
  const FPS = 30;

  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  function SplitHarness({
    playheadSec,
    withMappers,
    onClockRefused,
    onDocChange,
  }: {
    playheadSec: number;
    /** Omitted = the identity-default (no-veto) path — the regression anchor. */
    withMappers?: boolean;
    onClockRefused?: (message: string) => void;
    onDocChange?: (doc: OverrideDoc) => void;
  }) {
    const edits = useEdits();
    const stageRef = useRef<HTMLDivElement>(null);
    // The ⌘B handler only reads `getCurrentFrame()` — a tiny stub, the
    // Timeline tests' own posture, not a whole Remotion player.
    const playerRef = useRef<PlayerRef>({
      getCurrentFrame: () => Math.round(playheadSec * FPS),
    } as unknown as PlayerRef);
    React.useEffect(() => {
      onDocChange?.(edits.doc);
    });
    return React.createElement(
      React.Fragment,
      null,
      React.createElement("div", { ref: stageRef, "data-testid": "stage" }),
      React.createElement(Overlay, {
        stageRef,
        selection: null,
        onSelect: vi.fn(),
        edits,
        onSave: vi.fn(),
        settings: { width: 1080, height: 1920, fps: FPS },
        cues: [take],
        onToggleHelp: vi.fn(),
        playerRef,
        onTransport: vi.fn(),
        onVideoPreview: vi.fn(),
        onGraphicPreview: vi.fn(),
        cue: null,
        ...(withMappers
          ? {
              fromLive: mappers.fromLive,
              hasOldClockPreimage: mappers.hasOldClockPreimage,
              toSourceSec: mappers.toSourceSec,
            }
          : {}),
        onClockRefused,
      }),
    );
  }

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    document.elementFromPoint = () => null;
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  const cmdB = () =>
    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "b", metaKey: true, bubbles: true, cancelable: true }),
      );
    });

  it("no veto (identity defaults): the playhead second is stored bit-identically to before", async () => {
    let doc: OverrideDoc | undefined;
    await act(async () => {
      root.render(
        React.createElement(SplitHarness, { playheadSec: 4, onDocChange: (d) => (doc = d) }),
      );
    });
    await cmdB();
    expect(doc!.splits).toHaveLength(1);
    expect(doc!.splits[0]!.at).toBe(4);
  });

  it("live veto, playhead in kept material: stores the last render's own second — live 8 stores 6", async () => {
    const refused = vi.fn();
    let doc: OverrideDoc | undefined;
    await act(async () => {
      root.render(
        React.createElement(SplitHarness, {
          playheadSec: 8,
          withMappers: true,
          onClockRefused: refused,
          onDocChange: (d) => (doc = d),
        }),
      );
    });
    await cmdB();
    expect(doc!.splits).toHaveLength(1);
    expect(doc!.splits[0]!.at).toBe(6);
    expect(refused).not.toHaveBeenCalled();
  });

  it("live veto, playhead inside REVIVED material: writes a SRC-ONLY split — the old refusal retired (cut-review rework)", async () => {
    // Live 6 sits inside the revived 5..7 source stretch: no old-clock image
    // exists, so no `at` is invented — the split anchors on `src` alone
    // (SplitSchema's third shape) and `resolveSplitPoints` places it on
    // whatever clock renders next.
    const refused = vi.fn();
    let doc: OverrideDoc | undefined;
    await act(async () => {
      root.render(
        React.createElement(SplitHarness, {
          playheadSec: 6,
          withMappers: true,
          onClockRefused: refused,
          onDocChange: (d) => (doc = d),
        }),
      );
    });
    await cmdB();
    expect(refused).not.toHaveBeenCalled();
    expect(doc!.splits).toHaveLength(1);
    expect(doc!.splits[0]!.at).toBeUndefined();
    // newMap keeps all of source 0..10, so live 6 IS source 6.
    expect(doc!.splits[0]!.src).toBe(6);
  });

  it("⌘B with focus parked in a single-line input YIELDS and splits — the Inspector-field focus trap (field report 2026-08-26)", async () => {
    // The real-world dead-⌘B: adjust an Inspector number field, leave focus
    // there, press ⌘B — isTextEntry used to swallow it silently, forever,
    // until a click elsewhere. ⌘B never means anything to a single-line
    // field, so it yields (the §70 SPACE-on-a-slider rule) instead.
    let doc: OverrideDoc | undefined;
    await act(async () => {
      root.render(
        React.createElement(SplitHarness, { playheadSec: 4, onDocChange: (d) => (doc = d) }),
      );
    });
    const input = document.createElement("input");
    input.type = "text";
    input.setAttribute("inputmode", "decimal");
    document.body.appendChild(input);
    input.focus();
    expect(document.activeElement).toBe(input);
    await cmdB();
    expect(doc!.splits).toHaveLength(1);
    expect(doc!.splits[0]!.at).toBe(4);
    // Focus yielded — the next keystroke is the transport's, not the field's.
    expect(document.activeElement).not.toBe(input);
    input.remove();
  });

  it("⌘B in a TEXTAREA stays inert — prose keeps its bold muscle-memory harmless", async () => {
    let doc: OverrideDoc | undefined;
    await act(async () => {
      root.render(
        React.createElement(SplitHarness, { playheadSec: 4, onDocChange: (d) => (doc = d) }),
      );
    });
    const area = document.createElement("textarea");
    document.body.appendChild(area);
    area.focus();
    await cmdB();
    expect(doc!.splits).toEqual([]);
    area.remove();
  });
});

describe("Overlay rAF rect tracking — avoids idle 60fps re-renders", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    document.elementFromPoint = () => null;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it("skips state updates when a selected redaction box rect is unchanged across frames", async () => {
    const rafCallbacks: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      rafCallbacks.push(cb);
      return rafCallbacks.length;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});

    let currentRect = new DOMRect(10, 20, 100, 40);
    const onOverlayRender = vi.fn();

    function RedactionHarness() {
      const edits = useEdits();
      const stageRef = useRef<HTMLDivElement>(null);
      const playerRef = useRef<PlayerRef>({ getCurrentFrame: () => 0 } as unknown as PlayerRef);
      return React.createElement(
        React.Fragment,
        null,
        React.createElement(
          "div",
          { ref: stageRef, "data-testid": "stage" },
          React.createElement("div", {
            "data-redaction-id": "redact-0",
            ref: (el: HTMLDivElement | null) => {
              if (el) el.getBoundingClientRect = () => new DOMRect(
                currentRect.x,
                currentRect.y,
                currentRect.width,
                currentRect.height,
              );
            },
          }),
        ),
        React.createElement(
          React.Profiler,
          { id: "overlay", onRender: onOverlayRender },
          React.createElement(Overlay, {
            stageRef,
            selection: null,
            onSelect: vi.fn(),
            edits,
            onSave: vi.fn(),
            settings: { width: 1920, height: 1080, fps: 30 },
            cues: [],
            onToggleHelp: vi.fn(),
            playerRef,
            onTransport: vi.fn(),
            onVideoPreview: vi.fn(),
            onGraphicPreview: vi.fn(),
            cue: null,
            redactionSelection: "redact-0",
          }),
        ),
      );
    }

    await act(async () => {
      root.render(React.createElement(RedactionHarness));
    });
    expect(onOverlayRender).toHaveBeenCalledTimes(1);

    // First rAF measures the box and triggers one update to display it.
    await act(async () => {
      rafCallbacks.shift()?.(16);
    });
    const afterFirstFrame = onOverlayRender.mock.calls.length;
    expect(afterFirstFrame).toBeGreaterThanOrEqual(2);

    // Subsequent frames with identical geometry must not re-render Overlay.
    await act(async () => {
      rafCallbacks.shift()?.(32);
      rafCallbacks.shift()?.(48);
    });
    expect(onOverlayRender).toHaveBeenCalledTimes(afterFirstFrame);

    // Once the box actually moves, Overlay updates on the next frame.
    currentRect = new DOMRect(25, 30, 100, 40);
    await act(async () => {
      rafCallbacks.shift()?.(64);
    });
    expect(onOverlayRender).toHaveBeenCalledTimes(afterFirstFrame + 1);
  });
});
