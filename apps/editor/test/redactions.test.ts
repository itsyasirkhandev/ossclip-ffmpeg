// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  defaultTheme,
  type Redaction,
  type ResolvedRedaction,
  type SceneCue,
} from "@ossclip/core/browser";
import type { PlayerRef } from "@remotion/player";
import { Inspector } from "../src/Inspector";
import { Timeline } from "../src/Timeline";
import { editReducer, initialEditState, useEdits } from "../src/useEdits";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("useEdits redaction actions", () => {
  const sampleManual: Redaction = {
    id: "blur-1",
    srcStart: 2,
    srcEnd: 5,
    rect: { x: 0.2, y: 0.3, w: 0.4, h: 0.1 },
    style: "blur",
    source: "manual",
  };
  const sampleAuto: Redaction = {
    id: "auto-0",
    srcStart: 1,
    srcEnd: 4,
    rect: { x: 0.1, y: 0.2, w: 0.3, h: 0.05 },
    style: "blur",
    source: "auto",
  };

  it("adds, patches, and deletes manual redactions with undo/redo", () => {
    let s = editReducer(initialEditState(), {
      type: "addRedaction",
      redaction: sampleManual,
    });
    expect(s.doc.redactions).toEqual([sampleManual]);
    expect(s.dirty).toBe(true);

    s = editReducer(s, {
      type: "patchRedaction",
      id: "blur-1",
      patch: { style: "pixelate", label: "API Key", rect: { x: 0.9, y: 0.2, w: 0.3, h: 0.1 } },
    });
    expect(s.doc.redactions[0]!.style).toBe("pixelate");
    expect(s.doc.redactions[0]!.label).toBe("API Key");
    expect(s.doc.redactions[0]!.rect.x).toBe(0.7);

    // No-op patch does not push undo history
    const same = editReducer(s, {
      type: "patchRedaction",
      id: "blur-1",
      patch: { style: "pixelate" },
    });
    expect(same).toBe(s);

    s = editReducer(s, { type: "removeRedaction", id: "blur-1" });
    expect(s.doc.redactions).toEqual([]);
    expect(s.doc.hiddenRedactions).toBeUndefined();

    s = editReducer(s, { type: "undo" });
    expect(s.doc.redactions).toHaveLength(1);
    s = editReducer(s, { type: "redo" });
    expect(s.doc.redactions).toEqual([]);
  });

  it("promotes, resets, hides, and restores auto-detected redactions", () => {
    let s = editReducer(initialEditState(), {
      type: "patchRedaction",
      id: "auto-0",
      base: sampleAuto,
      patch: { style: "solid" },
    });
    expect(s.doc.redactions).toHaveLength(1);
    expect(s.doc.redactions[0]!.source).toBe("manual");
    expect(s.doc.redactions[0]!.style).toBe("solid");

    s = editReducer(s, { type: "resetRedaction", id: "auto-0" });
    expect(s.doc.redactions).toEqual([]);

    s = editReducer(s, { type: "removeRedaction", id: "auto-0", isAuto: true });
    expect(s.doc.hiddenRedactions).toEqual(["auto-0"]);

    s = editReducer(s, { type: "restoreRedaction", id: "auto-0" });
    expect(s.doc.hiddenRedactions).toBeUndefined();
  });
});

let cleanupMount: (() => void) | null = null;
afterEach(() => {
  cleanupMount?.();
  cleanupMount = null;
});

function mountInspector(opts: {
  autoRedactions?: Redaction[];
  initialRedactions?: Redaction[];
  initialHidden?: string[];
  initialSelected?: string | null;
}) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const onAddBlur = vi.fn();

  const Harness: React.FC = () => {
    const edits = useEdits();
    const [selectedId, setSelectedId] = React.useState<string | null>(opts.initialSelected ?? null);
    React.useEffect(() => {
      if (opts.initialRedactions || opts.initialHidden) {
        edits.load({
          theme: {},
          scenes: {},
          captions: {},
          captionWordsHidden: {},
          captionRangeEdits: [],
          captionLineTiming: {},
          captionLineWindows: {},
          splits: [],
          cuts: [],
          redactions: opts.initialRedactions ?? [],
          ...(opts.initialHidden ? { hiddenRedactions: opts.initialHidden } : {}),
          cleanup: { reasons: {}, kept: [], dismissed: [] },
        });
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    const autoList = opts.autoRedactions ?? [];
    const hiddenSet = new Set(edits.doc.hiddenRedactions ?? []);
    const overridden = new Set(edits.doc.redactions.map((r) => r.id));
    const active = [
      ...autoList.filter((r) => !hiddenSet.has(r.id) && !overridden.has(r.id)),
      ...edits.doc.redactions.filter((r) => !hiddenSet.has(r.id)),
    ];
    const resolved: ResolvedRedaction[] = active.map((r) => ({
      id: r.id,
      outStart: r.srcStart,
      outEnd: r.srcEnd,
      rect: r.rect,
      style: r.style,
    }));
    const selectedRedaction = active.find((r) => r.id === selectedId) ?? null;
    const hiddenAuto = autoList.filter((r) => hiddenSet.has(r.id));
    return React.createElement(Inspector, {
      selection: null,
      cue: null,
      frame: { width: 1080, height: 1920 },
      allSceneIds: [],
      edits,
      onSelect: () => {},
      resolvedTheme: defaultTheme,
      onVideoPreview: () => {},
      redactions: active,
      resolvedRedactions: resolved,
      selectedRedaction,
      redactionSelection: selectedId,
      onSelectRedaction: setSelectedId,
      autoRedactionIds: new Set(autoList.map((r) => r.id)),
      manualRedactionIds: overridden,
      hiddenAutoRedactions: hiddenAuto,
      onAddBlur,
      playheadSec: () => 2,
    });
  };

  act(() => {
    root.render(React.createElement(Harness));
  });
  cleanupMount = () => {
    act(() => root.unmount());
    container.remove();
  };
  return { container, onAddBlur };
}

describe("Inspector blur controls", () => {
  it("renders Add blur button, active list, and restores hidden auto redactions", () => {
    const auto: Redaction = {
      id: "auto-0",
      srcStart: 1,
      srcEnd: 4,
      rect: { x: 0.1, y: 0.2, w: 0.3, h: 0.05 },
      style: "blur",
      source: "auto",
    };
    const { container, onAddBlur } = mountInspector({
      autoRedactions: [auto],
      initialHidden: ["auto-0"],
    });

    const addBtn = container.querySelector<HTMLButtonElement>('[data-testid="add-blur-button"]');
    expect(addBtn).not.toBeNull();
    act(() => {
      addBtn!.click();
    });
    expect(onAddBlur).toHaveBeenCalledTimes(1);

    const restoreBtn = container.querySelector<HTMLButtonElement>(
      '[data-testid="restore-redaction-auto-0"]',
    );
    expect(restoreBtn).not.toBeNull();
    act(() => {
      restoreBtn!.click();
    });
    expect(container.querySelector('[data-testid="redaction-item-auto-0"]')).not.toBeNull();
  });

  it("edits style, label, and deletes a selected redaction", () => {
    const manual: Redaction = {
      id: "blur-1",
      srcStart: 1,
      srcEnd: 5,
      rect: { x: 0.2, y: 0.3, w: 0.4, h: 0.1 },
      style: "blur",
      source: "manual",
    };
    const { container } = mountInspector({
      initialRedactions: [manual],
      initialSelected: "blur-1",
    });

    const styleSelect = container.querySelector<HTMLSelectElement>(
      '[data-testid="redaction-style"]',
    );
    expect(styleSelect?.value).toBe("blur");
    act(() => {
      styleSelect!.value = "solid";
      styleSelect!.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(styleSelect!.value).toBe("solid");

    const delBtn = container.querySelector<HTMLButtonElement>('[data-testid="blur-delete"]');
    expect(delBtn).not.toBeNull();
    act(() => {
      delBtn!.click();
    });
    expect(container.querySelector('[data-testid="redaction-inspector"]')).toBeNull();
  });
});

describe("Timeline blur lane", () => {
  it("renders blur lane blocks and selects on mousedown", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const onSelectRedaction = vi.fn();
    const playerRef = {
      current: {
        getCurrentFrame: () => 0,
        addEventListener: () => {},
        removeEventListener: () => {},
      } as unknown as PlayerRef,
    };
    const cues: SceneCue[] = [
      { id: "take-0", kind: "plain", layout: "video-top", startSec: 0, endSec: 10 },
    ];
    const redactions: Redaction[] = [
      {
        id: "blur-1",
        srcStart: 2,
        srcEnd: 6,
        rect: { x: 0.25, y: 0.4, w: 0.5, h: 0.1 },
        style: "blur",
        source: "manual",
      },
    ];
    const resolved: ResolvedRedaction[] = [
      {
        id: "blur-1",
        outStart: 2,
        outEnd: 6,
        rect: { x: 0.25, y: 0.4, w: 0.5, h: 0.1 },
        style: "blur",
      },
    ];

    const Harness: React.FC = () => {
      const edits = useEdits();
      return React.createElement(Timeline, {
        cues,
        durationSec: 10,
        fps: 30,
        playerRef,
        selection: null,
        onSelect: () => {},
        edits,
        redactions,
        resolvedRedactions: resolved,
        redactionSelected: null,
        onSelectRedaction,
      });
    };

    act(() => {
      root.render(React.createElement(Harness));
    });
    cleanupMount = () => {
      act(() => root.unmount());
      container.remove();
    };

    const lane = container.querySelector('[data-testid="blur-lane"]');
    expect(lane).not.toBeNull();
    const block = container.querySelector<HTMLElement>('[data-testid="blur-block-blur-1"]');
    expect(block).not.toBeNull();
    expect(block!.style.left).toBe("20%");
    expect(block!.style.width).toBe("40%");

    act(() => {
      block!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    });
    expect(onSelectRedaction).toHaveBeenCalledWith("blur-1");
  });
});
