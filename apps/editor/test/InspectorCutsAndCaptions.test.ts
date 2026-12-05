// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  defaultTheme,
  livePreviewMap,
  previewClockMappers,
  type KeptSpan,
  type OverrideDoc,
  type SceneCue,
  type Segment,
} from "@ossclip/core/browser";
import { Inspector } from "../src/Inspector";
import { useEdits } from "../src/useEdits";
import { graphicCue, Harness, takeCue } from "./inspectorTestHarness";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("Inspector — user cuts (PLAN 2026-08-04 Task 4c)", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it("offers Delete this chunk on a plain TAKE, not just a scene — the actual dogfooding ask", async () => {
    await act(async () => {
      root.render(
        React.createElement(Harness, {
          selection: { sceneId: "take-0", elementId: null },
          cue: takeCue,
        }),
      );
    });
    expect(container.querySelector('[data-testid="cut-chunk"]')).not.toBeNull();
    // A take has no "Delete scene" — that button only ever hides a graphic.
    expect(container.querySelector('[data-testid="delete-scene"]')).toBeNull();
  });

  it("offers Delete this chunk on a scene too, alongside (not instead of) Delete scene", async () => {
    await act(async () => {
      root.render(React.createElement(Harness, { selection: { sceneId: "scene-0", elementId: null } }));
    });
    expect(container.querySelector('[data-testid="cut-chunk"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="delete-scene"]')).not.toBeNull();
  });

  it("shows Restore instead of Delete this chunk once the cue's window has a matching cut", async () => {
    await act(async () => {
      root.render(
        React.createElement(Harness, {
          selection: { sceneId: "scene-0", elementId: null },
          initialCuts: [{ startSec: graphicCue.startSec, endSec: graphicCue.endSec }],
        }),
      );
    });
    expect(container.querySelector('[data-testid="restore-chunk"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="cut-chunk"]')).toBeNull();
    // The marked-for-removal view is exclusive, same as the hidden-scene
    // view above it — no editing controls should be reachable underneath.
    expect(container.querySelector('[data-testid="delete-scene"]')).toBeNull();
  });

  it("review finding 1: an ALREADY-APPLIED cut (src present) never triggers the marked-for-removal view, even on an exact window match", async () => {
    await act(async () => {
      root.render(
        React.createElement(Harness, {
          selection: { sceneId: "scene-0", elementId: null },
          initialCuts: [
            {
              startSec: graphicCue.startSec,
              endSec: graphicCue.endSec,
              src: { startSec: 43.4, endSec: 55.3 },
            },
          ],
        }),
      );
    });
    // The window matches exactly — a src-LESS cut here would show Restore
    // (proven by the sibling test below). With `src` present, the material
    // at this window is a HISTORICAL record only (schema comment on
    // `OverrideDocSchema.cuts`) — this scene is live content, so the normal
    // edit view (with "Delete this chunk") is what must show.
    expect(container.querySelector('[data-testid="cut-chunk"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="restore-chunk"]')).toBeNull();
  });

  it("a cut recorded at a DIFFERENT window than the selected cue does not trigger the Restore view", async () => {
    await act(async () => {
      root.render(
        React.createElement(Harness, {
          selection: { sceneId: "scene-0", elementId: null },
          initialCuts: [{ startSec: 100, endSec: 110 }],
        }),
      );
    });
    expect(container.querySelector('[data-testid="cut-chunk"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="restore-chunk"]')).toBeNull();
  });

  it("clicking Delete this chunk writes exactly the cue's own window, and Restore removes it again", async () => {
    await act(async () => {
      root.render(
        React.createElement(Harness, {
          selection: { sceneId: "take-0", elementId: null },
          cue: takeCue,
        }),
      );
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="cut-chunk"]')!.click();
    });
    expect(container.querySelector('[data-testid="restore-chunk"]')).not.toBeNull();
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="restore-chunk"]')!.click();
    });
    expect(container.querySelector('[data-testid="cut-chunk"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="restore-chunk"]')).toBeNull();
  });
});

/**
 * "Delete this chunk" under a LIVE cleanup veto (cut review step 4
 * follow-up, WRITE direction; reworked 2026-08-26): the cue window speaks
 * the player's re-cut NEW clock, while a `cuts[]` entry's own seconds speak
 * the LAST RENDER's and its `src` speaks SOURCE time — so the button
 * DUAL-WRITES, the ⌘B posture. The mappers are the real ones —
 * `livePreviewMap` + `previewClockMappers`, produce's own functions — over
 * the canonical one-vetoed-pause case (source 5..7 revived; old clock 8s,
 * live clock 10s), so every expected number is hand-mappable: live t past
 * the pause is old t − 2, and live t IS source t (the re-kept cutlist keeps
 * all of 0..10). The last two tests pin the OTHER flow — `toSourceSec` null,
 * where the refusal and the shrink warning survive unchanged.
 */
describe("Inspector — Delete this chunk anchors to source under a live veto (cut-review rework)", () => {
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
  /** A take at a LIVE-clock window — what App's retimed cues hand Inspector. */
  const liveTake = (startSec: number, endSec: number): SceneCue => ({
    id: "take-0",
    kind: "plain",
    layout: "video-top",
    startSec,
    endSec,
  });

  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  const mount = async (
    cue: SceneCue,
    onClockRefused: (m: string) => void,
    capture: { doc?: OverrideDoc },
    /** Explicit so each test says which of the two flows it is pinning: the
     * dual-write (a mapper present) or the no-mapper fallback (null). */
    toSourceSec: ((sec: number) => number) | null = mappers.toSourceSec,
  ) => {
    await act(async () => {
      root.render(
        React.createElement(Harness, {
          selection: { sceneId: "take-0", elementId: null },
          cue,
          fromLive: mappers.fromLive,
          hasOldClockPreimage: mappers.hasOldClockPreimage,
          toSourceSec,
          onClockRefused,
          onDocChange: (doc) => {
            capture.doc = doc;
          },
        }),
      );
    });
  };

  const clickCut = async () => {
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="cut-chunk"]')!.click();
    });
  };

  it("a window in kept material DUAL-writes: the last render's own seconds plus the source anchor — live 8..9 stores 6..7 + src 8..9", async () => {
    const refused = vi.fn();
    const capture: { doc?: OverrideDoc } = {};
    await mount(liveTake(8, 9), refused, capture);
    await clickCut();
    // The live clock keeps all of 0..10, so live seconds ARE source seconds
    // here — while the old-clock record sits the revived 2s earlier.
    expect(capture.doc!.cuts).toEqual([
      { startSec: 6, endSec: 7, src: { startSec: 8, endSec: 9 } },
    ]);
    expect(refused).not.toHaveBeenCalled();
  });

  it("a window entirely inside REVIVED material writes a src cut with a CLAMPED record — the field report's own gesture, no longer refused", async () => {
    const refused = vi.fn();
    const capture: { doc?: OverrideDoc } = {};
    await mount(liveTake(5.5, 6.5), refused, capture);
    await clickCut();
    // No old-clock extent at all (both ends clamp to the seam at old 5), so
    // the record is degenerate-but-honest — it is never authoritative once
    // `src` is present (the schema comment) — and the source anchor is exact.
    expect(capture.doc!.cuts).toEqual([
      { startSec: 5, endSec: 5, src: { startSec: 5.5, endSec: 6.5 } },
    ]);
    expect(refused).not.toHaveBeenCalled();
  });

  it("a window straddling a revived edge anchors EXACTLY — live 4..6 stores src 4..6, no shrink, no warning", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const refused = vi.fn();
    const capture: { doc?: OverrideDoc } = {};
    await mount(liveTake(4, 6), refused, capture);
    await clickCut();
    // The record still shrinks to what the old clock can express (4..5), but
    // nothing is LOST any more: `src` carries the whole window, so the shrink
    // warning would be a lie.
    expect(capture.doc!.cuts).toEqual([
      { startSec: 4, endSec: 5, src: { startSec: 4, endSec: 6 } },
    ]);
    expect(refused).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  it("NO source mapper: the pre-rework flow verbatim — a window with no old-clock extent is refused out loud and writes nothing", async () => {
    const refused = vi.fn();
    const capture: { doc?: OverrideDoc } = {};
    await mount(liveTake(5.5, 6.5), refused, capture, null);
    await clickCut();
    expect(refused).toHaveBeenCalledWith(expect.stringContaining("isn't in the last render yet"));
    expect(capture.doc!.cuts).toEqual([]);
  });

  it("NO source mapper: a shrunk window still proceeds src-less and says so on the console — live 4..6 stores 4..5", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const refused = vi.fn();
    const capture: { doc?: OverrideDoc } = {};
    await mount(liveTake(4, 6), refused, capture, null);
    await clickCut();
    expect(capture.doc!.cuts).toEqual([{ startSec: 4, endSec: 5 }]);
    expect(refused).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("ossclip cut preview: cut"));
  });
});

/**
 * The no-selection (theme/global) view plus the doc-global Captions toggle.
 * Its own harness rather than `Harness` above: that one's `selection` prop
 * is typed non-null because every earlier suite selects something, and the
 * captions toggle lives precisely where nothing is selected. `initialDoc`
 * preloads doc-global state (`captionsHidden`) the same mount-once way
 * `initialCuts`/`initialScenes` do.
 */
function GlobalHarness({
  selection = null,
  cue = null,
  captionsHiddenByFlag,
  initialDoc,
  onDocChange,
}: {
  selection?: { sceneId: string; elementId: string | null } | null;
  cue?: SceneCue | null;
  captionsHiddenByFlag?: boolean;
  initialDoc?: Partial<OverrideDoc>;
  onDocChange?: (doc: OverrideDoc) => void;
}) {
  const edits = useEdits();
  React.useEffect(() => {
    if (initialDoc) {
      edits.load({ theme: {}, scenes: {}, captions: {}, splits: [], cuts: [], ...initialDoc });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  React.useEffect(() => {
    onDocChange?.(edits.doc);
  });
  return React.createElement(Inspector, {
    selection,
    cue,
    frame: { width: 1080, height: 1920 },
    allSceneIds: ["scene-0"],
    edits,
    onSelect: () => {},
    resolvedTheme: defaultTheme,
    onVideoPreview: vi.fn(),
    captionsHiddenByFlag,
  });
}

describe("Inspector — the global Captions toggle (no-selection view)", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it("renders checked (checked = visible) on a doc that never touched captions", async () => {
    await act(async () => {
      root.render(React.createElement(GlobalHarness, {}));
    });
    const box = container.querySelector<HTMLInputElement>('[data-testid="captions-visible-toggle"]')!;
    expect(box).not.toBeNull();
    expect(box.checked).toBe(true);
  });

  it("unchecking writes captionsHidden: true; re-checking DELETES the key", async () => {
    let doc: OverrideDoc | undefined;
    await act(async () => {
      root.render(
        React.createElement(GlobalHarness, {
          onDocChange: (d) => {
            doc = d;
          },
        }),
      );
    });
    const box = container.querySelector<HTMLInputElement>('[data-testid="captions-visible-toggle"]')!;
    await act(async () => {
      box.click();
    });
    expect(doc?.captionsHidden).toBe(true);
    expect(box.checked).toBe(false);
    await act(async () => {
      box.click();
    });
    // Deleted, not written false — the clearVideo/restoreScene rule the
    // reducer enforces; the toggle must round-trip back to a clean doc.
    expect(doc && "captionsHidden" in doc).toBe(false);
    expect(box.checked).toBe(true);
  });

  it("reflects a doc loaded with captions already hidden — unchecked on mount", async () => {
    await act(async () => {
      root.render(React.createElement(GlobalHarness, { initialDoc: { captionsHidden: true } }));
    });
    const box = container.querySelector<HTMLInputElement>('[data-testid="captions-visible-toggle"]')!;
    expect(box.checked).toBe(false);
  });

  it("names --no-captions when the last produce pinned the flag — the toggle is disabled and theme is hidden", async () => {
    await act(async () => {
      root.render(React.createElement(GlobalHarness, { captionsHiddenByFlag: true }));
    });
    expect(container.querySelector('[data-testid="captions-flag-note"]')).not.toBeNull();
    const box = container.querySelector<HTMLInputElement>('[data-testid="captions-visible-toggle"]')!;
    expect(box.checked).toBe(false);
    expect(box.disabled).toBe(true);
    // Theme section is hidden under the flag
    expect(container.querySelector('[data-testid="theme-fontDisplay"]')).toBeNull();
    expect(container.querySelector('[data-testid="theme-accent"]')).toBeNull();
  });

  it("under the flag, the switch is disabled and off even if a doc-hidden entry exists", async () => {
    await act(async () => {
      root.render(
        React.createElement(GlobalHarness, {
          captionsHiddenByFlag: true,
          initialDoc: { captionsHidden: true },
        }),
      );
    });
    const box = container.querySelector<HTMLInputElement>('[data-testid="captions-visible-toggle"]')!;
    expect(box.checked).toBe(false);
    expect(box.disabled).toBe(true);
    expect(container.querySelector('[data-testid="captions-flag-note"]')).not.toBeNull();
  });

  it("when captions are turned off via switch, theme settings are hidden until turned on again", async () => {
    let doc: OverrideDoc | undefined;
    await act(async () => {
      root.render(
        React.createElement(GlobalHarness, {
          onDocChange: (d) => {
            doc = d;
          },
        }),
      );
    });
    // Initially enabled: theme is visible
    expect(container.querySelector('[data-testid="theme-fontDisplay"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="theme-accent"]')).not.toBeNull();

    const box = container.querySelector<HTMLInputElement>('[data-testid="captions-visible-toggle"]')!;
    // Toggle captions off
    await act(async () => {
      box.click();
    });
    expect(doc?.captionsHidden).toBe(true);
    expect(box.checked).toBe(false);
    // Theme section is hidden when switch is off
    expect(container.querySelector('[data-testid="theme-fontDisplay"]')).toBeNull();
    expect(container.querySelector('[data-testid="theme-accent"]')).toBeNull();

    // Toggle captions back on
    await act(async () => {
      box.click();
    });
    expect(doc && "captionsHidden" in doc).toBe(false);
    expect(box.checked).toBe(true);
    // Theme section is restored
    expect(container.querySelector('[data-testid="theme-fontDisplay"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="theme-accent"]')).not.toBeNull();
  });

  it("no flag note on an ordinary workdir", async () => {
    await act(async () => {
      root.render(React.createElement(GlobalHarness, {}));
    });
    expect(container.querySelector('[data-testid="captions-flag-note"]')).toBeNull();
  });
});

describe("Inspector — per-scene caption controls under a global hide", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it("under a global hide (switch off), the entire scene caption section is hidden until enabled", async () => {
    await act(async () => {
      root.render(
        React.createElement(GlobalHarness, {
          selection: { sceneId: "scene-0", elementId: null },
          cue: graphicCue,
          initialDoc: { captionsHidden: true },
        }),
      );
    });
    expect(container.querySelector('[data-testid="captions-hidden-hint"]')).toBeNull();
    expect(container.querySelector('[data-testid="caption-y-slider"]')).toBeNull();
    expect(container.querySelector('[data-testid="caption-scale-slider"]')).toBeNull();
    expect(container.querySelector('[data-testid="caption-y-all"]')).toBeNull();
  });

  it("when captions are visible, the scene caption controls are rendered", async () => {
    await act(async () => {
      root.render(
        React.createElement(GlobalHarness, {
          selection: { sceneId: "scene-0", elementId: null },
          cue: graphicCue,
        }),
      );
    });
    expect(container.querySelector('[data-testid="captions-hidden-hint"]')).toBeNull();
    expect(container.querySelector('[data-testid="caption-y-slider"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="caption-scale-slider"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="caption-y-all"]')).not.toBeNull();
  });

  it("under --no-captions flag, the entire scene caption section is hidden", async () => {
    await act(async () => {
      root.render(
        React.createElement(GlobalHarness, {
          selection: { sceneId: "scene-0", elementId: null },
          cue: graphicCue,
          captionsHiddenByFlag: true,
        }),
      );
    });
    expect(container.querySelector('[data-testid="captions-hidden-hint"]')).toBeNull();
    expect(container.querySelector('[data-testid="caption-y-slider"]')).toBeNull();
    expect(container.querySelector('[data-testid="caption-scale-slider"]')).toBeNull();
    expect(container.querySelector('[data-testid="caption-y-all"]')).toBeNull();
  });
});
