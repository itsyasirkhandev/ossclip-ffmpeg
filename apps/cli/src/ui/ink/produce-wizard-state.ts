import type { ResolutionChoice } from "@clipyk/core";
import type { ProduceAnswers } from "../../interactive/produce-argv";
import { extrasFor, type ExtraOption } from "../../interactive/produce-wizard-options";
import {
  applyIntentEditAction,
  type IntentEditAction,
  type IntentEditorAction,
} from "./intent-editor";

export interface ProduceWizardSelection {
  aspect: ProduceAnswers["aspect"];
  resolution: ResolutionChoice;
  cleanup: ProduceAnswers["cleanup"];
  graphics: boolean;
  intent: string | undefined;
  chosenExtras: string[];
  review: boolean;
}

export type StepKind =
  | "aspect"
  | "resolution"
  | "cleanup"
  | "graphics"
  | "intent"
  | "extras"
  | "review";

export interface OptionItem<T extends string> {
  readonly value: T;
  readonly label: string;
  readonly hint?: string;
}

export const ASPECT_OPTIONS: readonly OptionItem<ProduceAnswers["aspect"]>[] = [
  { value: "9:16", label: "Vertical 9:16", hint: "Shorts, Reels, TikTok" },
  { value: "16:9", label: "Landscape 16:9", hint: "YouTube 1920x1080" },
  { value: "original", label: "Original", hint: "Keep source aspect ratio" },
];

export const RESOLUTION_OPTIONS: readonly OptionItem<ResolutionChoice>[] = [
  { value: "1080", label: "1080p", hint: "Full HD (recommended)" },
  { value: "auto", label: "Auto (match source)", hint: "Preserve source resolution up to 4K" },
  { value: "2160", label: "2160p (4K)", hint: "Ultra HD for YouTube" },
  { value: "1440", label: "1440p (2K)", hint: "QHD" },
  { value: "720", label: "720p", hint: "HD (faster render)" },
];

export const CLEANUP_OPTIONS: readonly OptionItem<ProduceAnswers["cleanup"]>[] = [
  { value: "exact", label: "exact", hint: "No cuts at all" },
  { value: "light", label: "light", hint: "Trim long pauses only" },
  { value: "standard", label: "standard", hint: "Recommended balance" },
  { value: "aggressive", label: "aggressive", hint: "Tighter pacing" },
  { value: "tight", label: "tight", hint: "For reels: closes short hesitations too" },
];

export const GRAPHICS_OPTIONS: readonly OptionItem<"no" | "yes">[] = [
  { value: "no", label: "No, keep it fast", hint: "Captions and cuts only" },
  { value: "yes", label: "Yes, plan graphics with LLM", hint: "Title cards and motion overlays" },
];

export const REVIEW_OPTIONS: readonly OptionItem<"review" | "render">[] = [
  {
    value: "review",
    label: "Review the cut first",
    hint: "Opens the editor; render from its button",
  },
  { value: "render", label: "Render now", hint: "Straight to a finished video file" },
];

export const STEP_LABELS: readonly { kind: StepKind; label: string }[] = [
  { kind: "aspect", label: "Shape" },
  { kind: "resolution", label: "Res" },
  { kind: "cleanup", label: "Cut" },
  { kind: "graphics", label: "Graphics" },
  { kind: "extras", label: "Extras" },
  { kind: "review", label: "Launch" },
];

export interface WizardState {
  step: StepKind;
  cursor: number;
  aspect: ProduceAnswers["aspect"];
  resolution: ResolutionChoice;
  cleanup: ProduceAnswers["cleanup"];
  graphics: boolean;
  intent: string;
  intentCursor: number;
  intentFromCache: boolean;
  selectedExtras: Set<string>;
}

export type WizardAction =
  | { kind: "move"; delta: -1 | 1; listLength: number }
  | { kind: "toggleExtra"; value: string }
  | IntentEditorAction
  | { kind: "back" };

export function createInitialWizardState(opts: {
  initialResolution: ResolutionChoice;
  initialIntent?: string;
  /** When known to be portrait (`false`), skip landscape-to-9:16 contain/no-jump-cuts defaults. */
  sourceIsLandscape?: boolean;
}): WizardState {
  const intent = opts.initialIntent ?? "";
  const defaultExtras = opts.sourceIsLandscape === false ? [] : ["sourceFit", "jumpCutsOff"];
  return {
    step: "aspect",
    cursor: 0,
    aspect: "9:16",
    resolution: opts.initialResolution,
    cleanup: "standard",
    graphics: false,
    intent,
    intentCursor: intent.length,
    intentFromCache: intent.length > 0,
    selectedExtras: new Set(defaultExtras),
  };
}

function indexOrZero<T extends string>(options: readonly OptionItem<T>[], value: T): number {
  const idx = options.findIndex((o) => o.value === value);
  return idx >= 0 ? idx : 0;
}

export function stepListLength(step: StepKind, extrasCount: number): number {
  const lengths: Record<StepKind, number> = {
    aspect: ASPECT_OPTIONS.length,
    resolution: RESOLUTION_OPTIONS.length,
    cleanup: CLEANUP_OPTIONS.length,
    graphics: GRAPHICS_OPTIONS.length,
    intent: 0,
    extras: extrasCount,
    review: REVIEW_OPTIONS.length,
  };
  return lengths[step];
}

export function footerHintForStep(step: StepKind): string {
  const hints: Record<StepKind, string> = {
    aspect: "↑/↓ move · Enter confirm · Esc cancel",
    resolution: "↑/↓ move · Enter confirm · Esc back",
    cleanup: "↑/↓ move · Enter confirm · Esc back",
    graphics: "↑/↓ move · Enter confirm · Esc back",
    intent: "Type/edit · ←/→/↑/↓ move · Ctrl+J newline · Ctrl+U clear · Enter continue · Esc back",
    extras: "↑/↓ move · Space toggle · Enter continue · Esc back",
    review: "↑/↓ move · Enter confirm · Esc back",
  };
  return hints[step];
}

function stepBack(state: WizardState): WizardState {
  const transitions: Record<StepKind, () => WizardState> = {
    aspect: () => state,
    resolution: () => ({
      ...state,
      step: "aspect",
      cursor: indexOrZero(ASPECT_OPTIONS, state.aspect),
    }),
    cleanup: () => ({
      ...state,
      step: "resolution",
      cursor: indexOrZero(RESOLUTION_OPTIONS, state.resolution),
    }),
    graphics: () => ({
      ...state,
      step: "cleanup",
      cursor: indexOrZero(CLEANUP_OPTIONS, state.cleanup),
    }),
    intent: () => ({ ...state, step: "graphics", cursor: state.graphics ? 1 : 0 }),
    extras: () => ({ ...state, step: state.graphics ? "intent" : "graphics", cursor: 0 }),
    review: () => ({ ...state, step: "extras", cursor: 0 }),
  };
  return transitions[state.step]();
}

function confirmStep(state: WizardState): WizardState {
  const handlers: Record<StepKind, () => WizardState> = {
    aspect: () => {
      const picked = ASPECT_OPTIONS[state.cursor];
      if (!picked) return state;
      return {
        ...state,
        aspect: picked.value,
        step: "resolution",
        cursor: indexOrZero(RESOLUTION_OPTIONS, state.resolution),
      };
    },
    resolution: () => {
      const picked = RESOLUTION_OPTIONS[state.cursor];
      if (!picked) return state;
      return {
        ...state,
        resolution: picked.value,
        step: "cleanup",
        cursor: indexOrZero(CLEANUP_OPTIONS, state.cleanup),
      };
    },
    cleanup: () => {
      const picked = CLEANUP_OPTIONS[state.cursor];
      if (!picked) return state;
      return {
        ...state,
        cleanup: picked.value,
        step: "graphics",
        cursor: state.graphics ? 1 : 0,
      };
    },
    graphics: () => {
      const picked = GRAPHICS_OPTIONS[state.cursor];
      if (!picked) return state;
      const graphics = picked.value === "yes";
      const nextExtras = new Set(state.selectedExtras);
      if (!graphics) {
        nextExtras.delete("graphicsClip");
        nextExtras.delete("sfx");
        nextExtras.delete("screenTaste");
      }
      return {
        ...state,
        graphics,
        selectedExtras: nextExtras,
        step: graphics ? "intent" : "extras",
        cursor: 0,
      };
    },
    intent: () => ({ ...state, step: "extras", cursor: 0 }),
    extras: () => ({ ...state, step: "review", cursor: 0 }),
    review: () => state,
  };
  return handlers[state.step]();
}

function reduceIntentAction(state: WizardState, action: IntentEditAction): WizardState {
  const next = applyIntentEditAction(state, action);
  return { ...state, ...next };
}

export function wizardReducer(state: WizardState, action: WizardAction): WizardState {
  switch (action.kind) {
    case "move": {
      if (action.listLength <= 0) return state;
      return {
        ...state,
        cursor: (state.cursor + action.delta + action.listLength) % action.listLength,
      };
    }
    case "toggleExtra": {
      const next = new Set(state.selectedExtras);
      if (next.has(action.value)) next.delete(action.value);
      else next.add(action.value);
      return { ...state, selectedExtras: next };
    }
    case "intentInsert":
    case "intentBackspace":
    case "intentMove":
    case "intentMoveVertical":
    case "intentLineEdge":
    case "intentDeleteWord":
    case "intentClear":
      return reduceIntentAction(state, action);
    case "back":
      return stepBack(state);
    case "confirm":
      return confirmStep(state);
    default: {
      const exhaustive: never = action;
      return exhaustive;
    }
  }
}

export function buildWizardSelection(state: WizardState): ProduceWizardSelection | null {
  const picked = REVIEW_OPTIONS[state.cursor];
  if (!picked) return null;
  const trimmedIntent = state.intent.trim();
  return {
    aspect: state.aspect,
    resolution: state.resolution,
    cleanup: state.cleanup,
    graphics: state.graphics,
    intent: state.graphics && trimmedIntent ? trimmedIntent : undefined,
    chosenExtras: [...state.selectedExtras],
    review: picked.value === "review",
  };
}

export function extrasOptionsForState(
  state: WizardState,
  watermarkFromConfig: boolean,
): ExtraOption[] {
  return extrasFor(state.graphics, { watermarkFromConfig });
}
