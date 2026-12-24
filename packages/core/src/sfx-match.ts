import type { SceneComponentId, SceneCue } from "./scene-schema";

export interface SfxMatchSuggestion {
  soundId: string;
  gain: number;
}

const DEFAULT_SFX_BY_COMPONENT: Record<SceneComponentId, SfxMatchSuggestion> = {
  TitleCard: { soundId: "whoosh-fast", gain: 0.7 },
  StatCard: { soundId: "ding", gain: 0.65 },
  RuleCard: { soundId: "whoosh-soft", gain: 0.65 },
  StrikethroughReveal: { soundId: "scratch", gain: 0.6 },
  FlowDiagram: { soundId: "whoosh-soft", gain: 0.6 },
  TerminalMock: { soundId: "click", gain: 0.6 },
  ChatMock: { soundId: "pop", gain: 0.65 },
  ScreenshotFrame: { soundId: "whoosh-soft", gain: 0.6 },
  BulletList: { soundId: "pop", gain: 0.55 },
  IsometricDiagram: { soundId: "whoosh-soft", gain: 0.65 },
  TechBadge: { soundId: "pop", gain: 0.65 },
  ValidationChecklist: { soundId: "ding", gain: 0.65 },
  UploadProgress: { soundId: "ding", gain: 0.65 },
  CodeCard: { soundId: "click", gain: 0.6 },
  KeyShortcut: { soundId: "click", gain: 0.7 },
  SplitCompare: { soundId: "whoosh-soft", gain: 0.65 },
  AnnotationSpotlight: { soundId: "pop", gain: 0.65 },
  MetricChart: { soundId: "ding", gain: 0.65 },
  SocialPostCard: { soundId: "pop", gain: 0.65 },
  BrowserDocCard: { soundId: "whoosh-soft", gain: 0.6 },
  RadialGauge: { soundId: "ding", gain: 0.65 },
  LinkedVideoCard: { soundId: "pop", gain: 0.65 },
  IdeWalkthrough: { soundId: "click", gain: 0.6 },
  FeatureMatrix: { soundId: "ding", gain: 0.65 },
  KineticHeadline: { soundId: "whoosh-fast", gain: 0.7 },
  PodiumCompare: { soundId: "ding", gain: 0.65 },
};

const FALLBACK_SOUND_ORDER = ["pop", "ding", "click", "whoosh-soft", "whoosh-fast"] as const;

function hasCrossChecklistItem(cue: SceneCue): boolean {
  if (cue.component !== "ValidationChecklist" || !cue.props) return false;
  const items = cue.props.items;
  if (!Array.isArray(items)) return false;
  return items.some(
    (it) =>
      typeof it === "object" && it !== null && (it as Record<string, unknown>).state === "cross",
  );
}

/**
 * Pick the best matching SFX sound id for a graphic scene cue from the
 * currently loaded library, falling back gracefully if a user pack omitted
 * the preferred sound.
 */
export function autoMatchSfxForCue(
  cue: SceneCue,
  availableSoundIds: readonly string[],
): SfxMatchSuggestion | null {
  if (cue.kind === "plain" || !cue.component || availableSoundIds.length === 0) return null;
  const available = new Set(availableSoundIds);
  if (hasCrossChecklistItem(cue) && available.has("error-buzz")) {
    return { soundId: "error-buzz", gain: 0.55 };
  }
  const preferred = DEFAULT_SFX_BY_COMPONENT[cue.component];
  if (available.has(preferred.soundId)) return preferred;
  const fallback = FALLBACK_SOUND_ORDER.find((id) => available.has(id)) ?? availableSoundIds[0];
  return fallback ? { soundId: fallback, gain: preferred.gain } : null;
}
