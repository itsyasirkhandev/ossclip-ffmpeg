import { resolveEditorAssetUrl } from "./appTypes";
import { sfxPlacementKey, type OverrideDoc, type TimeMap, type Word } from "@clipyk/core/browser";

export interface SfxPlanPlacement {
  soundId: string;
  word: number;
  sceneId?: string;
  gain?: number;
  rationale?: string;
}

export interface SfxPlan {
  level: string;
  placements: SfxPlanPlacement[];
}

export interface SfxLibrarySound {
  id: string;
  whenToUse: string;
  tags: string[];
  gain: number;
  durationSec?: number;
  packName: string;
}

export interface SfxWordAnchor {
  word: number;
  atSec: number;
}

export interface SfxMarker {
  key: string;
  kind: "planned" | "added";
  soundId: string;
  word: number;
  gain: number;
  muted: boolean;
  atSec: number;
  sceneId?: string;
  planned?: { soundId: string; word: number; gain?: number };
}

export function sfxAudioUrl(soundId: string): string {
  return resolveEditorAssetUrl(`/api/sfx/audio?id=${encodeURIComponent(soundId)}`);
}

export function sfxWordAnchors(words: readonly Word[], map: TimeMap | null): SfxWordAnchor[] {
  if (map === null) return [];
  const anchors: SfxWordAnchor[] = [];
  for (let i = 0; i < words.length; i++) {
    const mapped = map.mapWord(words[i]!);
    if (mapped === null) continue;
    anchors.push({ word: i, atSec: mapped.start });
  }
  return anchors;
}

export function nearestSfxWord(anchors: readonly SfxWordAnchor[], sec: number): number | null {
  let best: SfxWordAnchor | null = null;
  let bestDist = Infinity;
  for (const a of anchors) {
    const dist = Math.abs(a.atSec - sec);
    if (dist < bestDist) {
      best = a;
      bestDist = dist;
    }
  }
  return best === null ? null : best.word;
}

type SfxEdit = NonNullable<OverrideDoc["sfx"]>["edits"][string];
type SfxAdded = NonNullable<OverrideDoc["sfx"]>["added"][number];

function resolveLinkedSceneAt(
  p: SfxPlanPlacement,
  edit: SfxEdit | undefined,
  sceneStarts: ReadonlyMap<string, number>,
): { sceneId: string; atSec: number } | null {
  if (edit && edit.word !== undefined) return null;
  if (p.sceneId === undefined) return null;
  const atSec = sceneStarts.get(p.sceneId);
  return atSec === undefined ? null : { sceneId: p.sceneId, atSec };
}

function resolvePlannedTiming(
  p: SfxPlanPlacement,
  edit: SfxEdit | undefined,
  atSec: ReadonlyMap<number, number>,
  sceneStarts: ReadonlyMap<string, number>,
): { word: number; atSec: number; sceneId?: string } | null {
  const word = edit && edit.word !== undefined ? edit.word : p.word;
  const linked = resolveLinkedSceneAt(p, edit, sceneStarts);
  if (linked) return { word, atSec: linked.atSec, sceneId: linked.sceneId };
  const wordAt = atSec.get(word);
  return wordAt === undefined ? null : { word, atSec: wordAt };
}

function resolvePlannedGain(p: SfxPlanPlacement, edit: SfxEdit | undefined): number {
  if (edit && edit.gain !== undefined) return edit.gain;
  return p.gain !== undefined ? p.gain : 1;
}

function resolvePlannedSoundId(p: SfxPlanPlacement, edit: SfxEdit | undefined): string {
  return edit && edit.soundId !== undefined ? edit.soundId : p.soundId;
}

function buildPlannedSnapshot(p: SfxPlanPlacement): {
  soundId: string;
  word: number;
  gain?: number;
} {
  const base = { soundId: p.soundId, word: p.word };
  return p.gain !== undefined ? { ...base, gain: p.gain } : base;
}

function buildPlannedMarker(
  p: SfxPlanPlacement,
  key: string,
  edit: SfxEdit | undefined,
  atSec: ReadonlyMap<number, number>,
  sceneStarts: ReadonlyMap<string, number>,
): SfxMarker | null {
  const timing = resolvePlannedTiming(p, edit, atSec, sceneStarts);
  if (!timing) return null;
  const marker: SfxMarker = {
    key,
    kind: "planned",
    soundId: resolvePlannedSoundId(p, edit),
    word: timing.word,
    gain: resolvePlannedGain(p, edit),
    muted: edit ? edit.muted === true : false,
    atSec: timing.atSec,
    planned: buildPlannedSnapshot(p),
  };
  if (timing.sceneId !== undefined) marker.sceneId = timing.sceneId;
  return marker;
}

function collectPlannedMarkers(
  placements: readonly SfxPlanPlacement[],
  edits: NonNullable<OverrideDoc["sfx"]>["edits"] | undefined,
  atSec: ReadonlyMap<number, number>,
  sceneStarts: ReadonlyMap<string, number>,
): SfxMarker[] {
  const markers: SfxMarker[] = [];
  const claimed = new Set<string>();
  for (const p of placements) {
    const key = sfxPlacementKey(p);
    const edit = claimed.has(key) ? undefined : edits?.[key];
    claimed.add(key);
    const marker = buildPlannedMarker(p, key, edit, atSec, sceneStarts);
    if (marker) markers.push(marker);
  }
  return markers;
}

function collectAddedMarkers(
  added: readonly SfxAdded[] | undefined,
  atSec: ReadonlyMap<number, number>,
): SfxMarker[] {
  const markers: SfxMarker[] = [];
  for (const add of added ?? []) {
    const at = atSec.get(add.word);
    if (at === undefined) continue;
    markers.push({
      key: add.id,
      kind: "added",
      soundId: add.soundId,
      word: add.word,
      gain: add.gain ?? 1,
      muted: false,
      atSec: at,
    });
  }
  return markers;
}

export function sfxLaneMarkers(
  plan: SfxPlan | null,
  sfx: OverrideDoc["sfx"],
  anchors: readonly SfxWordAnchor[],
  sceneStarts: ReadonlyMap<string, number> = new Map(),
): SfxMarker[] {
  if (plan === null) return [];
  const atSec = new Map(anchors.map((a) => [a.word, a.atSec]));
  const markers = [
    ...collectPlannedMarkers(plan.placements, sfx?.edits, atSec, sceneStarts),
    ...collectAddedMarkers(sfx?.added, atSec),
  ];
  return markers
    .map((m, i) => ({ m, i }))
    .toSorted((a, b) => a.m.atSec - b.m.atSec || a.i - b.i)
    .map((e) => e.m);
}
