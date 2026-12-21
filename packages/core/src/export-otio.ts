export interface OtioRationalTime {
  OTIO_SCHEMA: "RationalTime.1";
  value: number;
  rate: number;
}

export interface OtioTimeRange {
  OTIO_SCHEMA: "TimeRange.1";
  start_time: OtioRationalTime;
  duration: OtioRationalTime;
}

export interface OtioMarker {
  OTIO_SCHEMA: "Marker.1";
  name: string;
  color: string;
  marked_range: OtioTimeRange;
  metadata?: Record<string, unknown>;
}

export interface OtioExternalReference {
  OTIO_SCHEMA: "ExternalReference.1";
  target_url: string;
  available_range?: OtioTimeRange;
}

export interface OtioClip {
  OTIO_SCHEMA: "Clip.1";
  name: string;
  media_reference: OtioExternalReference;
  source_range: OtioTimeRange;
  markers?: OtioMarker[];
  metadata?: Record<string, unknown>;
}

export interface OtioTrack {
  OTIO_SCHEMA: "Track.1";
  name: string;
  kind: "Video" | "Audio";
  children: OtioClip[];
  markers?: OtioMarker[];
}

export interface OtioTimelineDocument {
  OTIO_SCHEMA: "Timeline.1";
  name: string;
  global_start_time: OtioRationalTime;
  tracks: {
    OTIO_SCHEMA: "Stack.1";
    name: string;
    children: OtioTrack[];
  };
  metadata: {
    clipyk: {
      version: 1;
      fps: number;
      sourceUrl: string;
      sceneCues: OtioSceneCueInput[];
      screenFocus: OtioScreenFocusInput[];
    };
  };
}

export interface OtioSpanInput {
  srcIn: number;
  srcOut: number;
  outIn?: number;
  outOut?: number;
}

export interface OtioSceneCueInput {
  id: string;
  layout?: string;
  startSec: number;
  endSec: number;
}

export interface OtioScreenFocusInput {
  id: string;
  outStart: number;
  outEnd: number;
  rect?: { x: number; y: number; w: number; h: number };
}

export interface OtioExportInput {
  name: string;
  fps: number;
  sourceUrl: string;
  spans: readonly OtioSpanInput[];
  sceneCues?: readonly OtioSceneCueInput[];
  screenFocus?: readonly OtioScreenFocusInput[];
}

export interface OtioRoundTripData {
  name: string;
  fps: number;
  sourceUrl: string;
  spans: OtioSpanInput[];
  sceneCues: OtioSceneCueInput[];
  screenFocus: OtioScreenFocusInput[];
  markers: Array<{ name: string; startSec: number; durationSec: number; color: string }>;
}

function toRationalTime(sec: number, fps: number): OtioRationalTime {
  const safeFps = fps > 0 ? fps : 30;
  return {
    OTIO_SCHEMA: "RationalTime.1",
    value: Math.round(sec * safeFps),
    rate: safeFps,
  };
}

function fromRationalTime(rt: OtioRationalTime): number {
  const rate = rt.rate > 0 ? rt.rate : 30;
  return Number((rt.value / rate).toFixed(4));
}

function toTimeRange(startSec: number, durationSec: number, fps: number): OtioTimeRange {
  return {
    OTIO_SCHEMA: "TimeRange.1",
    start_time: toRationalTime(startSec, fps),
    duration: toRationalTime(Math.max(0, durationSec), fps),
  };
}

function buildClipFromSpan(
  span: OtioSpanInput,
  index: number,
  sourceUrl: string,
  fps: number,
): OtioClip {
  const duration = Math.max(0, span.srcOut - span.srcIn);
  return {
    OTIO_SCHEMA: "Clip.1",
    name: `take-${index + 1}`,
    media_reference: {
      OTIO_SCHEMA: "ExternalReference.1",
      target_url: sourceUrl,
    },
    source_range: toTimeRange(span.srcIn, duration, fps),
    metadata: { clipykSpanIndex: index },
  };
}

function buildSceneMarkers(sceneCues: readonly OtioSceneCueInput[], fps: number): OtioMarker[] {
  return sceneCues
    .filter((c) => c.layout !== "plain")
    .map((c) => ({
      OTIO_SCHEMA: "Marker.1" as const,
      name: c.id,
      color: "CYAN",
      marked_range: toTimeRange(c.startSec, Math.max(0, c.endSec - c.startSec), fps),
      metadata: { layout: c.layout ?? "overlay" },
    }));
}

function buildFocusMarkers(focusCues: readonly OtioScreenFocusInput[], fps: number): OtioMarker[] {
  return focusCues.map((c) => ({
    OTIO_SCHEMA: "Marker.1" as const,
    name: `focus:${c.id}`,
    color: "YELLOW",
    marked_range: toTimeRange(c.outStart, Math.max(0, c.outEnd - c.outStart), fps),
    metadata: c.rect ? { rect: c.rect } : undefined,
  }));
}

export function buildOtioTimeline(input: OtioExportInput): OtioTimelineDocument {
  const fps = input.fps > 0 ? input.fps : 30;
  const videoClips = input.spans.map((s, i) => buildClipFromSpan(s, i, input.sourceUrl, fps));
  const audioClips = input.spans.map((s, i) => buildClipFromSpan(s, i, input.sourceUrl, fps));
  const sceneCues = [...(input.sceneCues ?? [])];
  const screenFocus = [...(input.screenFocus ?? [])];
  const markers = [...buildSceneMarkers(sceneCues, fps), ...buildFocusMarkers(screenFocus, fps)];

  return {
    OTIO_SCHEMA: "Timeline.1",
    name: input.name,
    global_start_time: toRationalTime(0, fps),
    tracks: {
      OTIO_SCHEMA: "Stack.1",
      name: "tracks",
      children: [
        { OTIO_SCHEMA: "Track.1", name: "Video 1", kind: "Video", children: videoClips, markers },
        { OTIO_SCHEMA: "Track.1", name: "Audio 1", kind: "Audio", children: audioClips },
      ],
    },
    metadata: {
      clipyk: {
        version: 1,
        fps,
        sourceUrl: input.sourceUrl,
        sceneCues,
        screenFocus,
      },
    },
  };
}

export function serializeOtioTimeline(input: OtioExportInput): string {
  return `${JSON.stringify(buildOtioTimeline(input), null, 2)}\n`;
}

function reconstructSpans(videoTrack: OtioTrack | undefined): OtioSpanInput[] {
  if (!videoTrack) return [];
  const spans: OtioSpanInput[] = [];
  let cursor = 0;
  for (const clip of videoTrack.children) {
    const srcIn = fromRationalTime(clip.source_range.start_time);
    const dur = fromRationalTime(clip.source_range.duration);
    spans.push({
      srcIn,
      srcOut: Number((srcIn + dur).toFixed(4)),
      outIn: Number(cursor.toFixed(4)),
      outOut: Number((cursor + dur).toFixed(4)),
    });
    cursor += dur;
  }
  return spans;
}

function parseOtioMarkers(videoTrack: OtioTrack | undefined): OtioRoundTripData["markers"] {
  const raw = videoTrack?.markers ?? [];
  return raw.map((m) => ({
    name: m.name,
    startSec: fromRationalTime(m.marked_range.start_time),
    durationSec: fromRationalTime(m.marked_range.duration),
    color: m.color,
  }));
}

function resolveFallbackSourceUrl(videoTrack: OtioTrack | undefined): string {
  const firstClip = videoTrack?.children[0];
  return firstClip ? firstClip.media_reference.target_url : "";
}

function resolveOtioMeta(doc: OtioTimelineDocument, videoTrack: OtioTrack | undefined) {
  const meta = doc.metadata ? doc.metadata.clipyk : undefined;
  if (meta) {
    return {
      fps: meta.fps,
      sourceUrl: meta.sourceUrl,
      sceneCues: meta.sceneCues,
      screenFocus: meta.screenFocus,
    };
  }
  const fallbackFps = doc.global_start_time ? doc.global_start_time.rate : 30;
  return {
    fps: fallbackFps,
    sourceUrl: resolveFallbackSourceUrl(videoTrack),
    sceneCues: [] as OtioSceneCueInput[],
    screenFocus: [] as OtioScreenFocusInput[],
  };
}

export function parseOtioTimeline(jsonText: string): OtioRoundTripData {
  const doc = JSON.parse(jsonText) as OtioTimelineDocument;
  if (doc.OTIO_SCHEMA !== "Timeline.1") {
    throw new Error(`Unsupported OTIO schema: ${String(doc.OTIO_SCHEMA)}`);
  }
  const videoTrack = doc.tracks.children.find((t) => t.kind === "Video");
  const meta = resolveOtioMeta(doc, videoTrack);
  return {
    name: doc.name,
    fps: meta.fps,
    sourceUrl: meta.sourceUrl,
    spans: reconstructSpans(videoTrack),
    sceneCues: meta.sceneCues,
    screenFocus: meta.screenFocus,
    markers: parseOtioMarkers(videoTrack),
  };
}
