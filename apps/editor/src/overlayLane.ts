import { resolveEditorAssetUrl } from "./appTypes";
import {
  applyOverlayOverrides,
  resolveOverlayCues,
  visibleSuggestions,
  type LogoSuggestion,
  type OverlayCue,
  type OverlayEntrySnapshot,
  type OverlayPlacement,
  type OverrideDoc,
  type TimeMap,
  type Word,
} from "@clipyk/core/browser";
import { sfxAudioUrl, type SfxLibrarySound } from "./sfxLane";
import type { SfxPlaybackMarker } from "./sfxPlayback";

export interface OverlayPlan {
  entries: OverlayEntrySnapshot[];
  placements: OverlayPlacement[];
  suggestions?: LogoSuggestion[];
}

export interface OverlayMarker {
  id: string;
  atSec: number;
  endSec: number;
  entryId: string;
  name: string;
  look: "overlay" | "card";
  removed: boolean;
  word: number;
  file: string;
  added: boolean;
  durationSec?: number;
  placedByHand: boolean;
  sound: string | null;
  defaultSound: string;
}

export type OverlayTrayRequest =
  | {
      mode: "add";
      word: number;
      name?: string;
      fromSuggestion?: string;
    }
  | { mode: "swap"; id: string };

export function overlayDefaultDurationSec(look: "overlay" | "card"): number {
  return look === "card" ? 2.0 : 1.5;
}

const DEFAULT_SOUND = "pop";

export function overlayMediaUrl(stagedFile: string): string {
  return resolveEditorAssetUrl(`/media/${stagedFile}`);
}

function stripRemovedFlags(layer: OverrideDoc["overlays"]): OverrideDoc["overlays"] {
  if (layer === undefined) return undefined;
  const edits = Object.fromEntries(
    Object.entries(layer.edits ?? {}).map(([k, e]) => {
      const { removed: _r, ...rest } = e;
      return [k, rest];
    }),
  );
  return { ...layer, edits };
}

function buildOverlayMarker(
  c: ReturnType<typeof resolveOverlayCues>["cues"][number],
  p: OverlayPlacement,
  entry: { name: string; sound?: string | null },
  removed: Set<string>,
  addedIds: Set<string>,
): OverlayMarker {
  const isAdded = addedIds.has(c.id);
  const sound =
    p.sound !== undefined ? p.sound : entry.sound !== undefined ? entry.sound : DEFAULT_SOUND;
  return {
    id: c.id,
    atSec: c.atSec,
    endSec: c.endSec,
    entryId: p.entryId,
    name: entry.name,
    look: c.look,
    removed: removed.has(c.id) && !isAdded,
    word: p.word,
    file: c.file,
    added: isAdded,
    ...(p.durationSec !== undefined ? { durationSec: p.durationSec } : {}),
    placedByHand: p.rect !== undefined,
    sound,
    defaultSound: entry.sound ?? DEFAULT_SOUND,
  };
}

function indexFirstPlacements(
  placements: readonly OverlayPlacement[],
): Map<string, OverlayPlacement> {
  const byId = new Map<string, OverlayPlacement>();
  for (const p of placements) {
    if (!byId.has(p.id)) byId.set(p.id, p);
  }
  return byId;
}

function resolveSingleOverlayMarker(
  c: ReturnType<typeof resolveOverlayCues>["cues"][number],
  byId: ReadonlyMap<string, OverlayPlacement>,
  entries: ReadonlyMap<string, { name: string; sound?: string | null }>,
  edits: NonNullable<OverrideDoc["overlays"]>["edits"],
  removed: Set<string>,
  addedIds: Set<string>,
): OverlayMarker | null {
  const p = byId.get(c.id);
  if (!p) return null;
  const entry = entries.get(p.entryId);
  if (!entry) return null;
  const marker = buildOverlayMarker(c, p, entry, removed, addedIds);
  if (marker.added && edits[marker.id]?.removed === true) return null;
  return marker;
}

function collectOverlayMarkers(
  cues: ReturnType<typeof resolveOverlayCues>["cues"],
  applied: ReturnType<typeof applyOverlayOverrides>,
  edits: NonNullable<OverrideDoc["overlays"]>["edits"],
  removed: Set<string>,
  addedIds: Set<string>,
): OverlayMarker[] {
  const byId = indexFirstPlacements(applied.placements);
  const entries = new Map(applied.entries.map((e) => [e.id, e]));
  const markers: OverlayMarker[] = [];
  for (const c of cues) {
    const marker = resolveSingleOverlayMarker(c, byId, entries, edits, removed, addedIds);
    if (marker) markers.push(marker);
  }
  return markers;
}

export function overlayLaneMarkers(
  plan: OverlayPlan | null,
  layer: OverrideDoc["overlays"],
  words: readonly Word[],
  map: TimeMap | null,
): OverlayMarker[] {
  if (map === null) return [];
  const edits = layer?.edits ?? {};
  const removed = new Set(Object.keys(edits).filter((k) => edits[k]?.removed === true));
  const applied = applyOverlayOverrides(plan ?? undefined, stripRemovedFlags(layer));
  const { cues } = resolveOverlayCues(applied, words, map, map.outputDuration);
  const addedIds = new Set((layer?.added ?? []).map((a) => a.id));
  return collectOverlayMarkers(cues, applied, edits, removed, addedIds);
}

export function overlayPreview(
  plan: OverlayPlan | null,
  layer: OverrideDoc["overlays"],
  words: readonly Word[],
  map: TimeMap | null,
  sounds: readonly SfxLibrarySound[],
): { cues: OverlayCue[]; sounds: SfxPlaybackMarker[] } {
  if (map === null) return { cues: [], sounds: [] };
  const library = new Map(sounds.map((s) => [s.id, s]));
  const idOfUrl = new Map<string, string>();
  const resolved = resolveOverlayCues(
    applyOverlayOverrides(plan ?? undefined, layer),
    words,
    map,
    map.outputDuration,
    {
      soundFile: (soundId) => {
        const s = library.get(soundId);
        if (s === undefined) return undefined;
        const url = sfxAudioUrl(soundId);
        idOfUrl.set(url, soundId);
        return {
          soundFile: url,
          gain: s.gain,
          ...(s.durationSec === undefined ? {} : { durationSec: s.durationSec }),
        };
      },
    },
  );
  return {
    cues: resolved.cues.map((c) => ({ ...c, file: overlayMediaUrl(c.file) })),
    sounds: resolved.soundCues.flatMap((c, i) => {
      const soundId = idOfUrl.get(c.soundFile);
      return soundId === undefined
        ? []
        : [
            {
              key: overlaySoundKey(c.overlayId ?? String(i)),
              atSec: c.atSec,
              soundId,
              gain: c.gain,
              muted: false,
            },
          ];
    }),
  };
}

export function overlaySoundKey(overlayId: string): string {
  return `overlay:${overlayId}`;
}

export function overlaySeekSec(m: { atSec: number; endSec: number }): number {
  return m.atSec + Math.min(0.4, Math.max(0, m.endSec - m.atSec) / 2);
}

export interface SuggestionChip {
  id: string;
  name: string;
  atSec: number;
  word: number;
  candidateCount: number;
  note?: string;
}

export function suggestionChips(
  suggestions: readonly LogoSuggestion[],
  layer: OverrideDoc["overlays"],
  words: readonly Word[],
  map: TimeMap | null,
): SuggestionChip[] {
  if (map === null) return [];
  const kept = (i: number): boolean => words[i] !== undefined && map.mapWord(words[i]) !== null;
  return visibleSuggestions(suggestions, layer, words, kept).flatMap((s) => {
    const at = map.mapWord(words[s.atWord]!);
    if (at === null) return [];
    return [
      {
        id: s.id,
        name: s.name,
        atSec: at.start,
        word: s.atWord,
        candidateCount: s.candidates.length,
        ...(s.note !== undefined ? { note: s.note } : {}),
      },
    ];
  });
}

export function logoCandidateUrl(suggestion: string, n: number): string {
  return `/api/logo-candidates/file?suggestion=${encodeURIComponent(suggestion)}&n=${n}`;
}
