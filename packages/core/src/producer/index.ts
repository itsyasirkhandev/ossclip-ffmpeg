import type { Segment, Transcript } from "../schema";
import type { Scene, SceneComponentId } from "../scene-schema";
import type { LlmMediaInput, LlmProvider, ProviderName } from "./provider";
import type { ZoomRegion } from "../zoom-regions";
import { AnthropicProvider, DEFAULT_CLAUDE_MODEL } from "./anthropic";
import { AntigravityProvider, type LlmEffort } from "./antigravity";
import { ClaudeCliProvider } from "./claude-cli";
import { CodexCliProvider } from "./codex-cli";
import { GeminiProvider, DEFAULT_GEMINI_MODEL } from "./gemini";
import { MockProvider } from "./mock";
import { TieredProvider } from "./tiered";
import { FallbackProvider, type FallbackInfo } from "./fallback";
import {
  generateBeatSheet,
  normalizeBeatSheet,
  type AiVisualRedaction,
  type AiZoomRegion,
  type BeatSheet,
  type BeatsValidationIssue,
} from "./beats";
import { generateScenes, type ScenePropsFailure } from "./scene-props";
import type { ProducerDirectorContext } from "./director-context";
import { buildFramingBrief, repairMomentLayouts, type FramingContext } from "../framing";
import { resolveClipWindow, sliceMoments, sliceTranscript, type ClipWindow } from "../clip";

export * from "./provider";
export * from "./usage";
export * from "./beats";
export * from "./youtube";
export * from "./sfx";
export * from "./logo-finder";
export * from "./caption-regen";
export * from "./caption-choreography";
export * from "./scene-props";
export * from "./repair";
export * from "./screen-taste";
export * from "./llm-sessions";
export * from "./proxy-video";
export * from "./feedback-apply";
export * from "./director-context";
export * from "./model-discovery";
export { AnthropicProvider, DEFAULT_CLAUDE_MODEL } from "./anthropic";
// AGY_PRINT_TIMEOUT is public because the CLI SAYS it: a slow agy call looks
// identical to a working one on screen, so the spinner names the budget it is
// waiting out rather than letting the wait read as a freeze (§149). Exported
// rather than restated in the CLI so the number cannot drift from the flag.
export { AntigravityProvider, AGY_PRINT_TIMEOUT, type LlmEffort } from "./antigravity";
export { ClaudeCliProvider } from "./claude-cli";
export { CodexCliProvider, buildCodexExecArgs } from "./codex-cli";
export {
  GeminiProvider,
  GeminiRateLimitError,
  GeminiRateLimiter,
  DEFAULT_GEMINI_MODEL,
  GEMINI_HYDROGEN_MODEL,
  GEMINI_FLASH_LITE_MODEL,
  GEMINI_MODEL_RATE_LIMITS,
  type GeminiProviderOptions,
  type GeminiRateLimit,
} from "./gemini";
export { MockProvider } from "./mock";
export { TieredProvider } from "./tiered";
export { FallbackProvider, type FallbackInfo } from "./fallback";

export function createProvider(
  name: ProviderName,
  model?: string,
  // A trailing bag, not a third positional per knob: every existing
  // (name, model) call site keeps compiling.
  opts: { effort?: LlmEffort; onFallback?: (info: FallbackInfo) => void } = {},
): LlmProvider {
  switch (name) {
    case "claude":
      return new AnthropicProvider(model ?? DEFAULT_CLAUDE_MODEL);
    case "claude-cli":
      // Rides the Claude Code subscription (Pro/Max/Ultra) — no API key involved.
      return new ClaudeCliProvider(model);
    case "codex-cli":
      // Rides the ChatGPT / Codex CLI subscription — no API key involved.
      return new CodexCliProvider(model, undefined, { effort: opts.effort });
    case "gemini":
      return new GeminiProvider(model ?? DEFAULT_GEMINI_MODEL, undefined, undefined, {
        effort: opts.effort,
        onFallback: opts.onFallback,
      });
    case "antigravity":
      // Rides agy's cached subscription sign-in. No default model on purpose:
      // the editorial tier runs whatever the user configured agy itself to
      // use (FINDINGS §132, antigravity provider).
      return new AntigravityProvider(model, undefined, { effort: opts.effort });
    case "mock":
      return new MockProvider();
    default: {
      const exhaustive: never = name;
      return exhaustive;
    }
  }
}

/**
 * The small model each provider reaches for on mechanical calls. Deliberately
 * a same-family sibling of the default rather than a cross-vendor pick, so
 * tiering changes cost without also changing who you are talking to. Override
 * with `--llm-fast-model` (or `fastModel` in the config) — for a model this
 * code has never heard of, that flag is the whole interface.
 */
export const DEFAULT_FAST_MODEL: Partial<Record<ProviderName, string>> = {
  claude: "claude-haiku-5-5",
  // Floating alias so Claude Code always resolves the latest Haiku on the user's plan.
  "claude-cli": "haiku",
  "codex-cli": "gpt-6-luna",
  gemini: "gemini-3.5-flash-lite",
  // Antigravity omits a hardcoded fast model by default so `agy` uses the
  // user's active subscription default (Free/Trial Helium vs Paid Pro/Ultra Neon)
  // unless --llm-fast-model is explicitly supplied.
};

export interface TieringOptions {
  /** Model for the editorial call (the beat sheet). */
  model?: string;
  /**
   * Model for mechanical calls (repair, scene props). `"same"` disables
   * tiering and sends everything to the editorial model.
   */
  fastModel?: string;
  /**
   * Provider to fall back to when the editorial call TIMES OUT (2026-08-22,
   * FINDINGS §143). Honored only when the primary is antigravity — the one
   * provider measured to hang on the real beat-sheet call. See
   * `fallbackProviderName` for who is eligible.
   */
  fallback?: ProviderName;
  /**
   * Fired once, before the fallback call — the caller announces it out loud.
   * Silent substitution is the failure mode the fallback exists to avoid.
   */
  onFallback?: (info: FallbackInfo) => void;
  /**
   * `agy --effort` for the EDITORIAL antigravity call only (§143: exposed
   * after the hang incident — the knob existed and we passed nothing). The
   * mechanical tier keeps agy's default (its small calls never hung), and the
   * §143 fallback never sees it — it is a different provider, and the
   * primary's effort level means nothing to it.
   */
  effort?: LlmEffort;
}

/**
 * A provider that sizes the model to the call (FINDINGS §37). Falls back to a
 * single un-tiered provider when the two models resolve to the same thing, so
 * `usage` stays a plain log and nothing wraps for no reason.
 */
export function createTieredProvider(name: ProviderName, opts: TieringOptions = {}): LlmProvider {
  // Let Antigravity inherit the user's active subscription default unless
  // explicitly pinned via --llm-model or CLIPYK_AGY_MODEL.
  const agyModel = process.env.CLIPYK_AGY_MODEL;
  let editorial = createProvider(
    name,
    opts.model ?? (name === "antigravity" ? agyModel : undefined),
    {
      effort: opts.effort,
      onFallback: opts.onFallback,
    },
  );
  // Timeout fallback (2026-08-22, FINDINGS §143): only the editorial tier
  // wraps — the beat-sheet call is the one measured to outrun agy's print
  // timeout; mechanical calls are small enough to finish. The fallback gets
  // NO model override: the primary's model name means nothing to a different
  // provider, so the fallback runs its own default.
  if (name === "antigravity" && opts.fallback) {
    editorial = new FallbackProvider(editorial, createProvider(opts.fallback), opts.onFallback);
  }
  const fast = opts.fastModel === "same" ? undefined : (opts.fastModel ?? DEFAULT_FAST_MODEL[name]);
  if (!fast || fast === opts.model) return editorial;
  return new TieredProvider(editorial, createProvider(name, fast));
}

/**
 * Default provider when --llm isn't given, in preference order.
 *
 * Subscription CLIs beat ambient env keys (2026-08 decision, FINDINGS §132,
 * antigravity provider): a logged-in `agy` or `claude` is an explicit,
 * already-paid choice the user made on this machine, while an API key in the
 * environment may just be lying around — and picking the key spends real
 * per-token money the subscription would have covered. agy carries the same
 * ~24k-token harness baseline per call that claude-cli does, but it is
 * subscription-covered, so the weight costs nothing.
 *
 * Among the keys, Gemini leads on measured evidence, not vendor preference: on
 * the same clip it ran 3,540 input tokens against the Claude CLI's 83,378 —
 * the CLI re-sends its whole harness prefix per invocation — for ~$0.05
 * against ~$0.85 and 27s against 171s, with editorial output that held up.
 * Both models recovered the mishearing that matters ("coach and" → "code
 * churn"); Claude is stronger only at recovering a mangled PROPER NOUN, which
 * `--speaker` addresses directly.
 *
 * Falling back to the Claude Code CLI last keeps the nothing-configured path
 * failing with install guidance rather than silence. The `hasBin` default of
 * `() => false` keeps this pure — callers that can see a filesystem (the CLI)
 * inject a real checker; everyone else gets the key-order behavior unchanged.
 */
export function defaultProviderName(
  env: NodeJS.ProcessEnv = process.env,
  hasBin: (bin: string) => boolean = () => false,
): ProviderName {
  if (hasBin(env.CLIPYK_AGY_BIN ?? "agy")) return "antigravity";
  if (hasBin(env.CLIPYK_CLAUDE_BIN ?? "claude")) return "claude-cli";
  if (hasBin(env.CLIPYK_CODEX_BIN ?? "codex")) return "codex-cli";
  if (env.GEMINI_API_KEY) return "gemini";
  if (env.ANTHROPIC_API_KEY) return "claude";
  return "claude-cli";
}

/**
 * Where a timed-out antigravity run falls back to (2026-08-22, FINDINGS
 * §143). Only antigravity gets one: it is the sole provider measured to hang
 * persistently on the real beat-sheet call, and handing every provider a
 * second choice would turn one measured incident into a general substitution
 * policy. The order is `defaultProviderName`'s with agy removed — a logged-in
 * claude CLI beats the gemini key for the same §132 subscription-first
 * reasons — and the `hasBin` default of `() => false` keeps this pure the
 * same way: callers that can see a filesystem inject a real checker.
 */
export function fallbackProviderName(
  primary: ProviderName,
  env: NodeJS.ProcessEnv = process.env,
  hasBin: (bin: string) => boolean = () => false,
): ProviderName | undefined {
  if (primary !== "antigravity") return undefined;
  if (hasBin(env.CLIPYK_CLAUDE_BIN ?? "claude")) return "claude-cli";
  if (hasBin(env.CLIPYK_CODEX_BIN ?? "codex")) return "codex-cli";
  if (env.GEMINI_API_KEY) return "gemini";
  return undefined;
}

export interface ProduceScenesResult {
  beatSheet: BeatSheet;
  beatIssues: BeatsValidationIssue[];
  /**
   * The graphics accounting (§118b): how many the prompt asked for and how
   * many survived planning. `delivered` equals the scene count — layout
   * repair never demotes, and a failed props call falls back to a TitleCard
   * rather than dropping the scene.
   */
  graphics: { asked: number; delivered: number };
  scenes: Scene[];
  failures: ScenePropsFailure[];
  /** AI-planned zoom regions resolved to output seconds. */
  zoomRegions?: ZoomRegion[];
  /** AI-flagged visual redactions (word-anchored). */
  visualRedactions?: AiVisualRedaction[];
  /**
   * Present on a `--clip` run (R19 §93): the resolved window (pre-slice index
   * space + source seconds), the transcript sliced to it — which is the space
   * the returned moments and scenes live in — and what resolution changed
   * about the model's raw pick.
   */
  clip?: { window: ClipWindow; transcript: Transcript; notes: string[] };
}

export interface ProduceScenesArgs {
  transcript: Transcript;
  outputDuration: number;
  intent?: string;
  /** Who is on camera — see `--speaker`. */
  speaker?: string;
  /**
   * Debug: render every graphic moment with this component instead of the
   * one the producer picked. Exists because a component the producer never
   * chooses is a component never tested on real copy — FlowDiagram went
   * three rounds unexercised (FINDINGS §20).
   */
  forceComponent?: SceneComponentId;
  /**
   * Camera-framing constraints (PLAN Tasks A+B), present when the source
   * went through normalization. Feeds the beat-sheet prompt (the brief) AND
   * the repair pass that enforces it — ship both, trust neither alone.
   */
  framing?: FramingContext;
  /**
   * `--clip` (R19 §93): select ONE ~targetSec window and plan only inside
   * it. The window request rides the beat-sheet call (§93d); the returned
   * moments/scenes are re-anchored to the sliced transcript, and the caller
   * slices the rest of its pipeline state to `clip.window`.
   */
  clip?: {
    targetSec: number;
    /** The take's cutlist, so the window's length is its cut runtime. */
    cutlist?: readonly Segment[];
  };
  /** Output frame shape (R21 §101) — landscape gets layout-variety
   * guidance in the beat prompt. Omitted = portrait, no extra text. */
  aspect?: "9:16" | "16:9";
  /** Word indices (into `transcript`) the cutlist removes (`cutWordIndices`). */
  cut?: ReadonlySet<number>;
  /** Optional multimodal proxy media (e.g. downscaled MP4) for video-aware planning. */
  media?: LlmMediaInput[];
  /** Structured user context & locked CLI/config/override decisions. */
  directorContext?: ProducerDirectorContext;
}

function applyClipWindowToBeatSheet(
  args: ProduceScenesArgs,
  sheet: BeatSheet,
  highlight: { startWord: number; endWord: number; reason: string } | undefined,
  asked: number,
  issues: BeatsValidationIssue[],
): {
  transcript: Transcript;
  workingSheet: BeatSheet;
  cut: ReadonlySet<number> | undefined;
  clip: ProduceScenesResult["clip"];
} {
  if (!args.clip) {
    return { transcript: args.transcript, workingSheet: sheet, cut: args.cut, clip: undefined };
  }
  const resolved = resolveClipWindow(
    args.transcript,
    highlight,
    args.clip.targetSec,
    args.clip.cutlist,
  );
  const transcript = sliceTranscript(args.transcript, resolved.window);
  const { startWord, endWord } = resolved.window;
  const cut = args.cut
    ? new Set([...args.cut].filter((i) => i >= startWord && i <= endWord).map((i) => i - startWord))
    : undefined;
  const anchored = sliceMoments(sheet.moments, resolved.window);
  if (anchored.length === 0) {
    issues.push({
      moment: -1,
      issue: "no moments inside the highlight — the clip renders as a plain captioned take",
    });
  }
  const renorm = normalizeBeatSheet(
    { hook: sheet.hook, coverText: sheet.coverText, moments: anchored },
    transcript,
    asked,
    cut,
  );
  issues.push(...renorm.issues);
  return {
    transcript,
    workingSheet: renorm.sheet,
    cut,
    clip: { window: resolved.window, transcript, notes: resolved.notes },
  };
}

function resolveMomentsForGeneration(
  workingSheet: BeatSheet,
  transcript: Transcript,
  args: ProduceScenesArgs,
  issues: BeatsValidationIssue[],
) {
  let moments = args.forceComponent
    ? workingSheet.moments.map((m) =>
        m.sceneKind === "none" ? m : { ...m, sceneKind: args.forceComponent!, layout: undefined },
      )
    : workingSheet.moments;
  if (args.framing) {
    const repaired = repairMomentLayouts(moments, transcript, args.framing);
    moments = repaired.moments;
    issues.push(...repaired.issues);
  }
  return moments;
}

/** The full producer-brain pipeline: beat sheet → per-moment scene props. */
export async function produceScenes(
  provider: LlmProvider,
  args: ProduceScenesArgs,
): Promise<ProduceScenesResult> {
  const framingBrief = args.framing ? buildFramingBrief(args.framing, args.transcript) : undefined;
  const { sheet, issues, asked, highlight } = await generateBeatSheet(
    provider,
    args.transcript,
    args.outputDuration,
    args.intent,
    args.speaker,
    framingBrief || undefined,
    args.clip,
    args.aspect,
    args.cut,
    args.media,
    args.directorContext,
  );

  const { transcript, workingSheet, cut, clip } = applyClipWindowToBeatSheet(
    args,
    sheet,
    highlight,
    asked,
    issues,
  );
  const moments = resolveMomentsForGeneration(workingSheet, transcript, args, issues);
  const effectiveContext: ProducerDirectorContext = {
    ...args.directorContext,
    intent: args.directorContext?.intent ?? args.intent,
    speaker: args.directorContext?.speaker ?? args.speaker,
    aspect: args.directorContext?.aspect ?? args.aspect,
  };
  const { scenes, failures } = await generateScenes(provider, moments, transcript, {
    framing: args.framing,
    cut,
    directorContext: effectiveContext,
    media: args.media,
  });
  const delivered = moments.filter((m) => m.sceneKind !== "none").length;
  const zoomRegions = resolveAiZoomRegions(
    workingSheet.zoomRegions,
    transcript,
    args.outputDuration,
  );
  const visualRedactions =
    args.directorContext?.locked?.redactionsEnabled !== false &&
    workingSheet.visualRedactions?.length
      ? workingSheet.visualRedactions
      : undefined;
  return {
    beatSheet: { ...workingSheet, moments },
    beatIssues: issues,
    graphics: { asked, delivered },
    scenes,
    failures,
    ...(zoomRegions.length > 0 ? { zoomRegions } : {}),
    ...(visualRedactions ? { visualRedactions } : {}),
    clip,
  };
}

export function resolveAiZoomRegions(
  aiRegions: readonly AiZoomRegion[] | undefined,
  transcript: Transcript,
  outputDuration: number,
): ZoomRegion[] {
  if (!aiRegions || aiRegions.length === 0 || transcript.words.length === 0) return [];
  const maxIdx = transcript.words.length - 1;
  const baseStart = transcript.words[0]?.start ?? 0;
  const out: ZoomRegion[] = [];
  for (const r of aiRegions) {
    const sw = Math.max(0, Math.min(maxIdx, r.startWord));
    const ew = Math.max(sw, Math.min(maxIdx, r.endWord));
    const startSec = Math.max(0, Math.round((transcript.words[sw]!.start - baseStart) * 100) / 100);
    const rawEnd = Math.round((transcript.words[ew]!.end - baseStart) * 100) / 100;
    const endSec = Math.min(
      outputDuration > 0 ? outputDuration : rawEnd,
      Math.max(startSec + 0.8, rawEnd),
    );
    if (endSec - startSec < 0.5) continue;
    out.push({
      id: `ai-zoom-${out.length + 1}`,
      startSec,
      endSec,
      x: Math.min(1, Math.max(0, r.x)),
      y: Math.min(1, Math.max(0, r.y)),
      scale: Math.min(3, Math.max(1, Math.round(r.scale * 10) / 10)),
      speed: r.speed,
      easing: r.easing,
      auto: true,
    });
  }
  return out;
}
