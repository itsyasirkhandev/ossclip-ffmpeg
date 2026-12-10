import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SceneCue } from "@ossclip/core/browser";
import type { RawRenderProps } from "../src/appTypes";
import { buildBaseLiveProduction } from "../src/useAppLiveMemos";
import { setupOverlayDragListeners, type DragListenersCtx } from "../src/overlayPointerHandlers";
import type { ElementDragState } from "../src/overlayTypes";
import { emptyOverrideDoc } from "../src/useEdits";

const baseCue: SceneCue = {
  id: "scene-1",
  kind: "graphic",
  component: "TitleCard",
  startSec: 0,
  endSec: 4,
  layout: "graphic-only",
  props: { title: "Hello" },
  elements: {
    title: { dx: 10, dy: -5 },
    sub: { dx: 2, dy: 3 },
  },
};

const baseRenderProps: RawRenderProps = {
  settings: { width: 1080, height: 1920, fps: 30 },
  outputDurationSec: 4,
  videoFileName: "clip.mp4",
  sceneCues: [baseCue],
  captionLines: [],
};

describe("live elementPreview", () => {
  it("applies uncommitted dx/dy/scale onto the targeted cue element in buildBaseLiveProduction", () => {
    const prod = buildBaseLiveProduction({
      renderProps: baseRenderProps,
      doc: emptyOverrideDoc(),
      oldClockMap: null,
      videoPreview: null,
      graphicPreview: null,
      elementPreview: {
        sceneId: "scene-1",
        elementId: "title",
        patch: { dx: 42.5, dy: 18 },
      },
      appliedCaptionLines: [],
    });
    expect(prod.sceneCues[0]?.elements?.title).toEqual({ dx: 42.5, dy: 18 });
    expect(prod.sceneCues[0]?.elements?.sub).toEqual({ dx: 2, dy: 3 });
  });
});

describe("setupOverlayDragListeners element drag preview", () => {
  const listeners: Record<string, ((e: MouseEvent) => void)[]> = {};
  const origWindow = globalThis.window;
  const origRaf = globalThis.requestAnimationFrame;
  const origCancelRaf = globalThis.cancelAnimationFrame;

  beforeEach(() => {
    listeners.mousemove = [];
    listeners.mouseup = [];
    (globalThis as unknown as { window: unknown }).window = {
      addEventListener: (type: string, fn: (e: MouseEvent) => void) => {
        (listeners[type] ??= []).push(fn);
      },
      removeEventListener: (type: string, fn: (e: MouseEvent) => void) => {
        const arr = listeners[type];
        if (!arr) return;
        const idx = arr.indexOf(fn);
        if (idx >= 0) arr.splice(idx, 1);
      },
    };
    globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      cb(0);
      return 1;
    }) as typeof requestAnimationFrame;
    globalThis.cancelAnimationFrame = (() => {}) as typeof cancelAnimationFrame;
  });

  afterEach(() => {
    (globalThis as unknown as { window: unknown }).window = origWindow;
    globalThis.requestAnimationFrame = origRaf;
    globalThis.cancelAnimationFrame = origCancelRaf;
  });

  it("streams live element position via onElementPreview during drag and clears on mouseup", () => {
    const dragRef: { current: ElementDragState | null } = {
      current: {
        sceneId: "scene-1",
        elementId: "title",
        x: 100,
        y: 200,
        dx: 0,
        dy: 0,
        baseDx: 10,
        baseDy: -5,
      },
    };
    const onElementPreview = vi.fn();
    const setDragOffset = vi.fn();
    const setElDragging = vi.fn();
    const patchElement = vi.fn();

    const ctx: DragListenersCtx = {
      stageRef: { current: null },
      playerRef: { current: { getScale: () => 0.5 } as never },
      redactionDragRef: { current: null },
      redactionRafRef: { current: 0 },
      videoDragRef: { current: null },
      videoRafRef: { current: 0 },
      pipDragRef: { current: null },
      pipRafRef: { current: 0 },
      rectDragRef: { current: null },
      rectRafRef: { current: 0 },
      rectMoveAltKeyRef: { current: null },
      elResizeRef: { current: null },
      dragRef,
      elementRafRef: { current: 0 },
      selectionRef: { current: { sceneId: "scene-1", elementId: "title" } },
      setRectDragging: vi.fn(),
      setElDragging,
      setGuides: vi.fn(),
      setElResizeFactor: vi.fn(),
      setDragOffset,
      edits: {
        doc: {
          ...emptyOverrideDoc(),
          scenes: {
            "scene-1": { elements: { title: { dx: 10, dy: -5 } } },
          },
        },
        patchElement,
      } as never,
      settings: { width: 1080, height: 1920, fps: 30 },
      onVideoPreview: vi.fn(),
      onGraphicPreview: vi.fn(),
      onElementPreview,
      onRedactionPreview: vi.fn(),
      canvasBox: () => null,
      cues: [baseCue],
    };

    const cleanup = setupOverlayDragListeners(ctx);
    try {
      for (const fn of listeners.mousemove ?? []) {
        fn({ clientX: 120, clientY: 215, target: null } as unknown as MouseEvent);
      }
      // 20px / 0.5 = 40px -> baseDx 10 + 40 = 50; 15px / 0.5 = 30px -> baseDy -5 + 30 = 25
      expect(onElementPreview).toHaveBeenCalledWith({
        sceneId: "scene-1",
        elementId: "title",
        patch: { dx: 50, dy: 25 },
      });
      expect(setElDragging).toHaveBeenCalledWith(true);
      expect(setDragOffset).not.toHaveBeenCalled();

      for (const fn of listeners.mouseup ?? []) {
        fn({ clientX: 120, clientY: 215 } as unknown as MouseEvent);
      }
      expect(patchElement).toHaveBeenCalledWith("scene-1", "title", { dx: 50, dy: 25 });
      expect(onElementPreview).toHaveBeenLastCalledWith(null);
      expect(setElDragging).toHaveBeenLastCalledWith(false);
    } finally {
      cleanup();
    }
  });
});
