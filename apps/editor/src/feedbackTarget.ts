import type {
  OverlayCue,
  Redaction,
  ResolvedRedaction,
  SceneCue,
  ZoomRegion,
} from "@clipyk/core/browser";
import type { FeedbackBox, FeedbackTarget } from "./feedbackApi";
import { findEditableFrom, rectOf, sceneRectOf } from "./hitTest";
import type { OverlayMarker } from "./overlayLane";
import type { SfxMarker } from "./sfxLane";

export interface FeedbackDraftSeed {
  box: FeedbackBox;
  timestampSec: number;
  endTimestampSec?: number;
  target?: FeedbackTarget;
}

export interface FeedbackTargetSource {
  selection: { sceneId: string; elementId: string | null } | null;
  selectedCue: SceneCue | null;
  selectedZoomRegion: ZoomRegion | null;
  sfxMarker: SfxMarker | null;
  overlayMarker: OverlayMarker | null;
  overlayCues: readonly OverlayCue[];
  overlayMarkers?: readonly OverlayMarker[];
  selectedRedaction: Redaction | null;
  resolvedRedactions: readonly ResolvedRedaction[];
  sceneCues: readonly SceneCue[];
  zoomRegions: readonly ZoomRegion[];
  stageEl: HTMLElement | null;
  toLiveSec?: (srcSec: number) => number;
}

const DEFAULT_CENTER_BOX: FeedbackBox = { x: 0.35, y: 0.35, w: 0.3, h: 0.3 };

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function boxFromRect(
  rect: { x: number; y: number; w: number; h: number } | undefined,
): FeedbackBox {
  if (!rect || rect.w <= 0 || rect.h <= 0) return DEFAULT_CENTER_BOX;
  const x = clamp01(rect.x);
  const y = clamp01(rect.y);
  return {
    x,
    y,
    w: Math.max(0.04, Math.min(1 - x, rect.w)),
    h: Math.max(0.04, Math.min(1 - y, rect.h)),
  };
}

function boxFromDomRect(elRect: DOMRect | null, stageRect: DOMRect | null): FeedbackBox | null {
  if (!elRect || !stageRect || stageRect.width <= 0 || stageRect.height <= 0) return null;
  const x = clamp01((elRect.left - stageRect.left) / stageRect.width);
  const y = clamp01((elRect.top - stageRect.top) / stageRect.height);
  return {
    x,
    y,
    w: Math.max(0.04, Math.min(1 - x, elRect.width / stageRect.width)),
    h: Math.max(0.04, Math.min(1 - y, elRect.height / stageRect.height)),
  };
}

function boxesOverlap(a: FeedbackBox, b: FeedbackBox): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

function hitTestStageAtPoint(stageEl: HTMLElement, x: number, y: number) {
  if (typeof document === "undefined" || typeof document.elementsFromPoint !== "function")
    return null;
  for (const node of document.elementsFromPoint(x, y)) {
    if (!stageEl.contains(node) || node.closest('[data-testid="feedback-drag-layer"]')) continue;
    const hit = findEditableFrom(node);
    if (hit) return hit;
  }
  return null;
}

export function selectionSignature(
  src: Pick<
    FeedbackTargetSource,
    "selection" | "selectedZoomRegion" | "sfxMarker" | "overlayMarker" | "selectedRedaction"
  >,
): string {
  if (src.selectedZoomRegion) return `zoom:${src.selectedZoomRegion.id}`;
  if (src.sfxMarker) return `sfx:${src.sfxMarker.key}`;
  if (src.overlayMarker) return `overlay:${src.overlayMarker.id}`;
  if (src.selectedRedaction) return `redaction:${src.selectedRedaction.id}`;
  if (src.selection) return `scene:${src.selection.sceneId}:${src.selection.elementId ?? ""}`;
  return "none";
}

function seedFromZoom(z: ZoomRegion): FeedbackDraftSeed {
  const size = 0.28;
  const x = clamp01(z.x - size / 2);
  const y = clamp01(z.y - size / 2);
  return {
    timestampSec: Math.max(0, z.startSec),
    endTimestampSec: Math.max(z.startSec + 0.2, z.endSec),
    box: { x, y, w: Math.min(size, 1 - x), h: Math.min(size, 1 - y) },
    target: {
      kind: "zoom",
      id: z.id,
      label: `Zoom · ${z.scale.toFixed(1)}x`,
      startSec: z.startSec,
      endSec: z.endSec,
      details: { scale: z.scale, x: z.x, y: z.y, speed: z.speed, easing: z.easing },
    },
  };
}

function seedFromSfx(s: SfxMarker): FeedbackDraftSeed {
  return {
    timestampSec: Math.max(0, s.atSec),
    endTimestampSec: Math.max(0.5, s.atSec + 1.5),
    box: { x: 0.32, y: 0.72, w: 0.36, h: 0.18 },
    target: {
      kind: "sfx",
      id: s.key,
      label: `SFX · ${s.soundId}`,
      startSec: s.atSec,
      details: {
        soundId: s.soundId,
        kind: s.kind,
        word: s.word,
        gain: s.gain,
        muted: s.muted,
        ...(s.sceneId ? { sceneId: s.sceneId } : {}),
      },
    },
  };
}

function seedFromOverlay(o: OverlayMarker, overlayCues: readonly OverlayCue[]): FeedbackDraftSeed {
  const cue = overlayCues.find((c) => c.id === o.id);
  return {
    timestampSec: Math.max(0, o.atSec),
    endTimestampSec: Math.max(o.atSec + 0.2, o.endSec),
    box: boxFromRect(cue?.rect),
    target: {
      kind: "overlay",
      id: o.id,
      label: `Logo · ${o.name}`,
      startSec: o.atSec,
      endSec: o.endSec,
      details: {
        entryId: o.entryId,
        name: o.name,
        look: o.look,
        word: o.word,
        sound: o.sound,
        ...(cue?.rect ? { rect: cue.rect } : {}),
      },
    },
  };
}

function seedFromRedaction(
  r: Redaction,
  src: Pick<FeedbackTargetSource, "resolvedRedactions" | "toLiveSec">,
  fallbackTimeSec: number,
): FeedbackDraftSeed {
  const resolved = src.resolvedRedactions.find((rr) => rr.id === r.id);
  const startSec = resolved?.outStart ?? src.toLiveSec?.(r.srcStart) ?? fallbackTimeSec;
  const endSec = resolved?.outEnd ?? src.toLiveSec?.(r.srcEnd) ?? startSec + 2;
  return {
    timestampSec: Math.max(0, startSec),
    endTimestampSec: Math.max(startSec + 0.2, endSec),
    box: boxFromRect(r.rect),
    target: {
      kind: "redaction",
      id: r.id,
      label: `Blur · ${r.label ?? r.style}`,
      startSec,
      endSec,
      details: {
        style: r.style,
        label: r.label,
        rect: r.rect,
        srcStart: r.srcStart,
        srcEnd: r.srcEnd,
      },
    },
  };
}

function seedSceneBox(
  cue: SceneCue,
  elementId: string | null,
  stageEl: HTMLElement | null,
): FeedbackBox {
  const stageRect = stageEl?.getBoundingClientRect() ?? null;
  if (elementId && stageEl) {
    const elBox = boxFromDomRect(rectOf(stageEl, cue.id, elementId), stageRect);
    if (elBox) return elBox;
  }
  if (!elementId && stageEl) {
    const domSceneBox = boxFromDomRect(sceneRectOf(stageEl, cue.id), stageRect);
    if (domSceneBox) return domSceneBox;
  }
  return cue.graphicRect ? boxFromRect(cue.graphicRect) : DEFAULT_CENTER_BOX;
}

function seedFromScene(
  cue: SceneCue,
  elementId: string | null,
  stageEl: HTMLElement | null,
): FeedbackDraftSeed {
  const baseLabel = cue.kind !== "plain" ? (cue.component ?? "Graphic") : "Scene";
  return {
    timestampSec: Math.max(0, cue.startSec),
    endTimestampSec: Math.max(cue.startSec + 0.2, cue.endSec),
    box: seedSceneBox(cue, elementId, stageEl),
    target: {
      kind: elementId ? "element" : "scene",
      id: cue.id,
      ...(elementId ? { subId: elementId } : {}),
      label: elementId ? `${baseLabel} · ${elementId}` : `${baseLabel} · ${cue.id}`,
      startSec: cue.startSec,
      endSec: cue.endSec,
      details: {
        kind: cue.kind,
        component: cue.component,
        layout: cue.layout,
        ...(elementId ? { elementId } : {}),
      },
    },
  };
}

export function seedFromCurrentSelection(
  src: FeedbackTargetSource,
  fallbackTimeSec: number,
): FeedbackDraftSeed | null {
  if (src.selectedZoomRegion) return seedFromZoom(src.selectedZoomRegion);
  if (src.sfxMarker) return seedFromSfx(src.sfxMarker);
  if (src.overlayMarker) return seedFromOverlay(src.overlayMarker, src.overlayCues);
  if (src.selectedRedaction) return seedFromRedaction(src.selectedRedaction, src, fallbackTimeSec);
  if (src.selection && src.selectedCue)
    return seedFromScene(src.selectedCue, src.selection.elementId, src.stageEl);
  return null;
}

function detectDomElementTarget(
  src: FeedbackTargetSource,
  clientPt?: { x: number; y: number },
): FeedbackTarget | undefined {
  if (!src.stageEl || !clientPt) return undefined;
  const hit = hitTestStageAtPoint(src.stageEl, clientPt.x, clientPt.y);
  if (!hit) return undefined;
  const cue = src.sceneCues.find((c) => c.id === hit.sceneId);
  return {
    kind: "element",
    id: hit.sceneId,
    subId: hit.elementId,
    label: `${cue?.component ?? "Graphic"} · ${hit.elementId}`,
    ...(cue ? { startSec: cue.startSec, endSec: cue.endSec } : {}),
    details: { component: cue?.component, layout: cue?.layout, elementId: hit.elementId },
  };
}

function detectOverlayTarget(
  src: FeedbackTargetSource,
  box: FeedbackBox,
  timeSec: number,
): FeedbackTarget | undefined {
  const active = src.overlayCues.find(
    (c) => timeSec >= c.atSec && timeSec <= c.endSec && boxesOverlap(box, boxFromRect(c.rect)),
  );
  if (!active) return undefined;
  const marker = src.overlayMarkers?.find((m) => m.id === active.id);
  return {
    kind: "overlay",
    id: active.id,
    label: `Logo · ${marker?.name ?? active.kind}`,
    startSec: active.atSec,
    endSec: active.endSec,
    details: {
      ...(marker ? { entryId: marker.entryId, name: marker.name } : {}),
      kind: active.kind,
      look: active.look,
    },
  };
}

function detectRedactionTarget(
  src: FeedbackTargetSource,
  box: FeedbackBox,
  timeSec: number,
): FeedbackTarget | undefined {
  const active = src.resolvedRedactions.find(
    (r) => timeSec >= r.outStart && timeSec <= r.outEnd && boxesOverlap(box, boxFromRect(r.rect)),
  );
  if (!active) return undefined;
  return {
    kind: "redaction",
    id: active.id,
    label: `Blur · ${active.style}`,
    startSec: active.outStart,
    endSec: active.outEnd,
    details: { style: active.style },
  };
}

function detectGraphicOrZoomTarget(
  src: FeedbackTargetSource,
  timeSec: number,
): FeedbackTarget | undefined {
  const graphic = src.sceneCues.find(
    (c) => c.kind !== "plain" && timeSec >= c.startSec && timeSec <= c.endSec,
  );
  if (graphic) {
    return {
      kind: "scene",
      id: graphic.id,
      label: `${graphic.component ?? "Graphic"} · ${graphic.id}`,
      startSec: graphic.startSec,
      endSec: graphic.endSec,
      details: { component: graphic.component, layout: graphic.layout },
    };
  }
  const zoom = src.zoomRegions.find((z) => timeSec >= z.startSec && timeSec <= z.endSec);
  if (!zoom) return undefined;
  return {
    kind: "zoom",
    id: zoom.id,
    label: `Zoom · ${zoom.scale.toFixed(1)}x`,
    startSec: zoom.startSec,
    endSec: zoom.endSec,
    details: { scale: zoom.scale, x: zoom.x, y: zoom.y },
  };
}

export function detectStageTargetAtPointOrBox(
  src: FeedbackTargetSource,
  box: FeedbackBox,
  timeSec: number,
  clientPt?: { x: number; y: number },
): FeedbackTarget | undefined {
  return (
    detectDomElementTarget(src, clientPt) ??
    detectOverlayTarget(src, box, timeSec) ??
    detectRedactionTarget(src, box, timeSec) ??
    detectGraphicOrZoomTarget(src, timeSec)
  );
}
