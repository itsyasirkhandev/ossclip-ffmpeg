// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { defaultTheme, LayoutSchema, type CaptionLine, type SceneCue } from "@ossclip/core/browser";
import { layoutSlots } from "@ossclip/renderer/composition";
import { Timeline } from "../src/Timeline";
import { pictureHidden } from "../src/timelineStyles";
import { Inspector } from "../src/Inspector";
import { TranscriptPanel } from "../src/TranscriptPanel";
import { useEdits } from "../src/useEdits";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("pictureHidden parity with renderer layoutSlots", () => {
  it("matches every layout whose video slot has opacity 0", () => {
    for (const layout of LayoutSchema.options) {
      const videoOpacity = layoutSlots(layout, undefined, [], { width: 1080, height: 1920 }).video
        .opacity;
      expect(pictureHidden(layout)).toBe(videoOpacity === 0);
    }
  });
});

describe("Timeline lanes, graphic blocks, take trim handles, and cut seam grips", () => {
  const cues: SceneCue[] = [
    { id: "take-1", kind: "plain", layout: "full-bleed", startSec: 0, endSec: 5 },
    {
      id: "scene-1",
      layout: "graphic-only",
      component: "StatCard",
      props: {},
      startSec: 5,
      endSec: 10,
    },
    { id: "take-2", kind: "plain", layout: "full-bleed", startSec: 10, endSec: 20 },
  ];
  const spans = [
    { srcIn: 0, srcOut: 10, outIn: 0, outOut: 10 },
    { srcIn: 12, srcOut: 22, outIn: 10, outOut: 20 },
  ];
  const Harness: React.FC = () => {
    const edits = useEdits();
    return React.createElement(Timeline, {
      cues,
      cuts: [{ startSec: 10, endSec: 12, src: { startSec: 10, endSec: 12 } }],
      spans,
      durationSec: 20,
      fps: 30,
      playerRef: { current: null },
      selection: null,
      onSelect: vi.fn(),
      edits,
      pinSourceSec: (s) => s,
    });
  };

  it("renders lane divider, footage strip, picture-hidden hatch, graphic accent/grips, take trims, and seam grips", async () => {
    await act(async () => {
      root.render(React.createElement(Harness));
    });
    expect(container.querySelector('[data-testid="timeline-lane-divider"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="timeline-footage"]')).not.toBeNull();
    const takeBlock = container.querySelector<HTMLElement>(
      '[data-testid="timeline-block-take-1"]',
    )!;
    const graphicBlock = container.querySelector<HTMLElement>(
      '[data-testid="timeline-block-scene-1"]',
    )!;
    expect(takeBlock.dataset.lane).toBe("footage");
    expect(graphicBlock.dataset.lane).toBe("graphics");
    expect(graphicBlock.textContent).toContain("scene-1");
    expect(graphicBlock.textContent).toContain("StatCard");
    expect(graphicBlock.querySelectorAll(".ossclip-grip").length).toBe(2);
    expect(
      container.querySelector('[data-testid="timeline-hatch-scene-1"]')?.textContent,
    ).toContain("audio only");
    expect(container.querySelector('[data-testid="take-trim-start-take-1"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="take-trim-end-take-1"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="timeline-cut-seam-start-0"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="timeline-cut-seam-end-0"]')).not.toBeNull();
  });
});

describe("Inspector Show graphics toggle", () => {
  const Harness: React.FC = () => {
    const edits = useEdits();
    return React.createElement(Inspector, {
      selection: null,
      cue: null,
      frame: { width: 1080, height: 1920 },
      allSceneIds: [],
      edits,
      onSelect: vi.fn(),
      resolvedTheme: defaultTheme,
      onVideoPreview: vi.fn(),
    });
  };

  it("toggles graphicsHidden and shows the hidden note when off", async () => {
    await act(async () => {
      root.render(React.createElement(Harness));
    });
    const toggle = container.querySelector<HTMLInputElement>(
      '[data-testid="graphics-visible-toggle"]',
    )!;
    expect(toggle.checked).toBe(true);
    expect(container.querySelector('[data-testid="graphics-hidden-note"]')).toBeNull();

    await act(async () => {
      toggle.click();
    });
    expect(toggle.checked).toBe(false);
    expect(container.querySelector('[data-testid="graphics-hidden-note"]')).not.toBeNull();

    await act(async () => {
      toggle.click();
    });
    expect(toggle.checked).toBe(true);
    expect(container.querySelector('[data-testid="graphics-hidden-note"]')).toBeNull();
  });
});

describe("TranscriptPanel backward shift-click selection", () => {
  const makeLine = (words: string[]): CaptionLine => ({
    start: 0,
    end: words.length,
    words: words.map((text, i) => ({ text, start: i, end: i + 0.9, srcStart: i, srcEnd: i + 0.9 })),
  });

  const Harness: React.FC = () => {
    const edits = useEdits();
    const lines = [makeLine(["a", "b", "c", "d", "e"])];
    return React.createElement(TranscriptPanel, {
      baseLines: lines,
      liveLines: lines,
      timingLines: lines,
      fps: 30,
      playerRef: { current: null },
      edits,
      onDeleteWords: vi.fn(),
      width: 360,
    });
  };

  it("extends backward from the anchor even when the browser leaves a native range", async () => {
    await act(async () => {
      root.render(React.createElement(Harness));
    });
    const word = (i: number) =>
      container.querySelector<HTMLElement>(`[data-testid="transcript-word-${i}"]`)!;
    const body = () => container.querySelector<HTMLElement>('[data-testid="transcript-body"]')!;

    await act(async () => {
      word(3).dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    const selection = document.getSelection()!;
    selection.removeAllRanges();
    selection.setBaseAndExtent(word(3).firstChild!, 0, word(1).firstChild!, 0);
    await act(async () => {
      body().dispatchEvent(
        new MouseEvent("mouseup", { bubbles: true, cancelable: true, detail: 1, shiftKey: true }),
      );
    });
    await act(async () => {
      word(1).dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true, shiftKey: true }),
      );
    });
    expect(
      container.querySelector('[data-testid="transcript-selection-menu"]')?.textContent,
    ).toContain("3 words");
    expect(document.getSelection()!.rangeCount).toBe(0);
  });
});
