import { describe, expect, it } from "vite-plus/test";
import type {
  OverlayCue,
  Redaction,
  ResolvedRedaction,
  SceneCue,
  ZoomRegion,
} from "@ossclip/core/browser";
import {
  detectStageTargetAtPointOrBox,
  seedFromCurrentSelection,
  selectionSignature,
  type FeedbackTargetSource,
} from "../src/feedbackTarget";

function baseSource(): FeedbackTargetSource {
  return {
    selection: null,
    selectedCue: null,
    selectedZoomRegion: null,
    sfxMarker: null,
    overlayMarker: null,
    overlayCues: [],
    overlayMarkers: [],
    selectedRedaction: null,
    resolvedRedactions: [],
    sceneCues: [],
    zoomRegions: [],
    stageEl: null,
  };
}

describe("feedbackTarget", () => {
  it("seeds feedback target from a selected zoom region", () => {
    const zoom: ZoomRegion = {
      id: "z-1",
      startSec: 4,
      endSec: 7.5,
      scale: 1.6,
      x: 0.5,
      y: 0.4,
      speed: "quick",
      easing: "balanced",
    };
    const src: FeedbackTargetSource = { ...baseSource(), selectedZoomRegion: zoom };
    expect(selectionSignature(src)).toBe("zoom:z-1");

    const seed = seedFromCurrentSelection(src, 0);
    expect(seed).not.toBeNull();
    expect(seed!.timestampSec).toBe(4);
    expect(seed!.endTimestampSec).toBe(7.5);
    expect(seed!.target).toMatchObject({
      kind: "zoom",
      id: "z-1",
      label: "Zoom · 1.6x",
      startSec: 4,
      endSec: 7.5,
    });
  });

  it("seeds feedback target from a selected SFX marker", () => {
    const src: FeedbackTargetSource = {
      ...baseSource(),
      sfxMarker: {
        key: "sfx-1",
        kind: "planned",
        soundId: "whoosh-fast",
        word: 12,
        gain: 0.8,
        muted: false,
        atSec: 6.2,
        sceneId: "scene-2",
      },
    };
    expect(selectionSignature(src)).toBe("sfx:sfx-1");
    const seed = seedFromCurrentSelection(src, 0);
    expect(seed?.target).toMatchObject({
      kind: "sfx",
      id: "sfx-1",
      label: "SFX · whoosh-fast",
      startSec: 6.2,
    });
  });

  it("seeds feedback target from a selected logo/overlay marker", () => {
    const overlayCue: OverlayCue = {
      id: "ov-1",
      file: "library/gh.png",
      kind: "logo",
      look: "overlay",
      atSec: 8,
      endSec: 11,
      rect: { x: 0.7, y: 0.1, w: 0.2, h: 0.2 },
    };
    const src: FeedbackTargetSource = {
      ...baseSource(),
      overlayCues: [overlayCue],
      overlayMarker: {
        id: "ov-1",
        atSec: 8,
        endSec: 11,
        entryId: "gh",
        name: "GitHub",
        look: "overlay",
        removed: false,
        word: 18,
        file: "library/gh.png",
        added: false,
        placedByHand: false,
        sound: null,
        defaultSound: "pop",
      },
    };
    const seed = seedFromCurrentSelection(src, 0);
    expect(seed?.box).toEqual({ x: 0.7, y: 0.1, w: 0.2, h: 0.2 });
    expect(seed?.target).toMatchObject({
      kind: "overlay",
      id: "ov-1",
      label: "Logo · GitHub",
    });
  });

  it("seeds feedback target from a selected redaction using resolved output times", () => {
    const redaction: Redaction = {
      id: "red-1",
      srcStart: 20,
      srcEnd: 24,
      rect: { x: 0.1, y: 0.2, w: 0.3, h: 0.1 },
      style: "blur",
      label: "API key",
    };
    const resolved: ResolvedRedaction = {
      id: "red-1",
      outStart: 12,
      outEnd: 16,
      rect: redaction.rect,
      style: "blur",
    };
    const src: FeedbackTargetSource = {
      ...baseSource(),
      selectedRedaction: redaction,
      resolvedRedactions: [resolved],
    };
    const seed = seedFromCurrentSelection(src, 0);
    expect(seed?.timestampSec).toBe(12);
    expect(seed?.endTimestampSec).toBe(16);
    expect(seed?.target).toMatchObject({
      kind: "redaction",
      id: "red-1",
      label: "Blur · API key",
    });
  });

  it("detects overlapping overlay or active graphic on the stage at timestamp", () => {
    const cue = {
      id: "scene-3",
      kind: "graphic",
      component: "StatCard",
      startSec: 10,
      endSec: 15,
      layout: "split-left",
    } as unknown as SceneCue;
    const src: FeedbackTargetSource = {
      ...baseSource(),
      sceneCues: [cue],
    };
    const target = detectStageTargetAtPointOrBox(src, { x: 0.2, y: 0.2, w: 0.2, h: 0.2 }, 12);
    expect(target).toMatchObject({
      kind: "scene",
      id: "scene-3",
      label: "StatCard · scene-3",
    });
  });
});
