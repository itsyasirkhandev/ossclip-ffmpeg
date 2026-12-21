import { z } from "zod/v4";
import type { Transcript } from "../schema";
import type { Layout, Scene, SceneComponentId } from "../scene-schema";
import { SCENE_REGISTRY } from "../scene-registry";
import type { LlmMediaInput, LlmProvider } from "./provider";
import { formatDirectorContext, type ProducerDirectorContext } from "./director-context";
import type { Moment } from "./beats";
import { layoutFeasible, momentSourceWindow, worstFaceFrac, type FramingContext } from "../framing";

/**
 * The id `generateScenes` mints for the scene a moment becomes.
 *
 * Exported because a SECOND caller depends on the formula now (2026-08-29):
 * the SFX placement prompt offers these ids to the model so a whoosh can
 * anchor to a graphic's ENTRANCE (`buildSfxUserPrompt`), and
 * `normalizeSfxPlan` checks the ids that come back against them. Two copies
 * of `scene-${i}` is exactly §154's two-copies failure — the prompt would
 * offer ids the plan never mints, and every scene link would strip on
 * arrival.
 *
 * The index is the MOMENT's, not a running scene counter: talking-head
 * moments mint no scene, so scene ids are sparse by design.
 */
export function momentSceneId(momentIndex: number): string {
  return `scene-${momentIndex}`;
}

export interface ScenePropsFailure {
  momentIndex: number;
  component: SceneComponentId;
  error: string;
  fellBackTo: "TitleCard" | "dropped";
}

const PROPS_SYSTEM = `You fill the props for ONE scene component of a short-form video, from the transcript slice it accompanies. Copy is SHORT and punchy: numbers over adjectives, ALL-CAPS reads fine for labels/kickers, never full sentences. Output only what the schema asks for.

GROUNDING — hard rules:
- Every label, noun and claim must be supported by the transcript slice. NEVER introduce an entity, metric name or brand the slice does not contain — a number gets the noun the speaker attached to it, not a plausible-sounding one. If the slice offers no supporting noun, use the number alone or fall back to the suggested copy verbatim.
- The transcript is automatic speech recognition output and may contain mishearings. An unfamiliar proper noun is more likely a mistranscription of a common phrase than a real company or product — prefer the common-sense reading ("code churn", not "CodeChun") and never promote a suspected mishearing into a name or label.`;

function buildPropsPrompt(
  moment: Moment,
  transcript: Transcript,
  cut?: ReadonlySet<number>,
): string {
  const slice = transcript.words
    .slice(moment.startWord, moment.endWord + 1)
    .filter((_, k) => !cut?.has(moment.startWord + k))
    .map((w) => w.text)
    .join(" ");
  return (
    `Component: ${moment.sceneKind}\n` +
    `Purpose of this moment: ${moment.purpose}\n` +
    `Suggested on-screen copy: ${moment.onScreenCopy}\n` +
    `Transcript slice: "${slice}"`
  );
}

/**
 * One call for ALL the graphic moments, returning props keyed by moment index.
 *
 * Call count is the only cost lever that matters here. Measured against the
 * Claude Code CLI: every invocation carries ~25-45k tokens of harness prefix
 * before clipyk's own prompt (~1-2k) is even considered, and that prefix is
 * re-sent per call rather than reused across separate CLI sessions. A 32s clip
 * spent 6 calls / 270k tokens, of which the content was a rounding error.
 *
 * Isolation is preserved by validating each item SEPARATELY on the way out:
 * anything malformed simply isn't returned, and the caller retries that moment
 * on its own. So the batch is a fast path, never a new failure mode.
 */
async function generateScenePropsBatch(
  provider: LlmProvider,
  moments: readonly Moment[],
  indices: readonly number[],
  transcript: Transcript,
  cut?: ReadonlySet<number>,
  directorContext?: ProducerDirectorContext,
  media?: LlmMediaInput[],
): Promise<Map<number, Record<string, unknown>>> {
  const out = new Map<number, Record<string, unknown>>();
  if (indices.length < 2) return out; // nothing to amortise
  const schema = z.object({
    scenes: z.array(
      z.object({ index: z.number().int(), props: z.record(z.string(), z.unknown()) }),
    ),
  });
  const blocks = indices.map((i) => {
    const moment = moments[i]!;
    const meta = SCENE_REGISTRY[moment.sceneKind as SceneComponentId];
    return (
      `--- moment ${i} ---\n` +
      `${buildPropsPrompt(moment, transcript, cut)}\n` +
      `Props schema: ${JSON.stringify(z.toJSONSchema(meta.propsSchema))}`
    );
  });
  const ctxBlock = formatDirectorContext(directorContext, {
    includeIntentAndSpeaker: true,
    includeAspect: true,
    includeLocks: false,
    maxInstructionsChars: 1200,
  });
  let raw: z.infer<typeof schema>;
  try {
    raw = await provider.complete({
      system: PROPS_SYSTEM,
      user:
        `Fill the props for EACH moment below. Reply with one entry per moment, ` +
        `echoing its index. Each entry's props must satisfy that moment's own schema.\n\n` +
        (ctxBlock ? `${ctxBlock}\n\n` : "") +
        blocks.join("\n\n"),
      schema,
      schemaName: "scene_props_batch",
      ...(media && media.length > 0 ? { media } : {}),
      // Mechanical: filling a schema from a transcript slice, with every
      // field validated on the way out.
      tier: "mechanical",
    });
  } catch {
    return out; // the per-moment path takes over
  }
  for (const entry of raw.scenes) {
    const moment = moments[entry.index];
    if (!moment || !indices.includes(entry.index)) continue;
    const meta = SCENE_REGISTRY[moment.sceneKind as SceneComponentId];
    const parsed = (meta.propsSchema as z.ZodType<Record<string, unknown>>).safeParse(entry.props);
    if (parsed.success) out.set(entry.index, parsed.data);
  }
  return out;
}

/**
 * Call 2 — scene props (PHASE1 §4). One batched call covers the moments that
 * behave; anything it fails to produce falls back to a per-moment call, so one
 * bad scene still can't poison the rest. Validation loop per moment: schema
 * parse → one retry with the error appended → TitleCard fallback with the
 * moment's onScreenCopy. Bounded retries, accepted residuals — the Opus-log
 * policy.
 */
function resolveMomentLayout(
  component: SceneComponentId,
  moment: Moment,
  seen: Map<SceneComponentId, number>,
  transcript: Transcript,
  framing: FramingContext | undefined,
): Layout {
  const meta = SCENE_REGISTRY[component];
  const n = seen.get(component) ?? 0;
  seen.set(component, n + 1);
  if (moment.layout) return moment.layout;
  const rotation =
    n === 0 || meta.altLayouts.length === 0
      ? [meta.defaultLayout, ...meta.altLayouts]
      : [
          meta.altLayouts[(n - 1) % meta.altLayouts.length]!,
          meta.defaultLayout,
          ...meta.altLayouts,
        ];
  if (!framing) return rotation[0]!;
  const window = momentSourceWindow(transcript, moment.startWord, moment.endWord);
  const faceFrac = window ? worstFaceFrac(framing.windows, window.startSec, window.endSec) : 0;
  return rotation.find((l) => layoutFeasible(framing, l, faceFrac)) ?? rotation[0]!;
}

async function fetchPropsWithRetry(
  provider: LlmProvider,
  moment: Moment,
  component: SceneComponentId,
  transcript: Transcript,
  cut?: ReadonlySet<number>,
  directorContext?: ProducerDirectorContext,
): Promise<{ props: Record<string, unknown> | null; lastError: string }> {
  const schema = SCENE_REGISTRY[component].propsSchema as z.ZodType<Record<string, unknown>>;
  const ctxBlock = formatDirectorContext(directorContext, {
    includeIntentAndSpeaker: true,
    includeAspect: true,
    includeLocks: false,
    maxInstructionsChars: 800,
  });
  const basePrompt =
    (ctxBlock ? `${ctxBlock}\n\n` : "") + buildPropsPrompt(moment, transcript, cut);
  let lastError = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    const user =
      attempt === 0
        ? basePrompt
        : `${basePrompt}\n\nYour previous attempt failed validation:\n${lastError}\nFix it.`;
    try {
      const props = await provider.complete({
        system: PROPS_SYSTEM,
        user,
        schema,
        schemaName: `${component}_props`,
        tier: "mechanical",
      });
      return { props, lastError };
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }
  return { props: null, lastError };
}

function buildSceneRecord(
  index: number,
  moment: Moment,
  layout: Layout,
  component: SceneComponentId,
  props: Record<string, unknown>,
): Scene {
  return {
    id: momentSceneId(index),
    anchor: { startWord: moment.startWord, endWord: moment.endWord },
    layout,
    component,
    props,
    overrides: {},
    ...(moment.transition ? { transition: moment.transition } : {}),
    ...(moment.textAnimation ? { textAnimation: moment.textAnimation } : {}),
    ...(moment.entrance ? { entrance: moment.entrance } : {}),
    rationale: moment.rationale ?? moment.purpose,
  };
}

function buildFallbackScene(
  index: number,
  moment: Moment,
  component: SceneComponentId,
  lastError: string,
): Scene {
  return {
    id: momentSceneId(index),
    anchor: { startWord: moment.startWord, endWord: moment.endWord },
    layout: SCENE_REGISTRY.TitleCard.defaultLayout,
    component: "TitleCard",
    props: { title: moment.onScreenCopy.slice(0, 48) || "—" },
    overrides: {},
    rationale: `fallback after ${component} props failed: ${lastError.slice(0, 120)}`,
  };
}

export async function generateScenes(
  provider: LlmProvider,
  moments: readonly Moment[],
  transcript: Transcript,
  opts: {
    framing?: FramingContext;
    /** Word indices the cutlist removes (`cutWordIndices`), in `transcript`'s space. */
    cut?: ReadonlySet<number>;
    /** User context (`intent`, `speaker`, `aspect`, `instructions`) for tone & audience alignment. */
    directorContext?: ProducerDirectorContext;
    /** Optional multimodal proxy media for visual grounding in batch prop generation. */
    media?: LlmMediaInput[];
  } = {},
): Promise<{ scenes: Scene[]; failures: ScenePropsFailure[] }> {
  const scenes: Scene[] = [];
  const failures: ScenePropsFailure[] = [];
  const seen = new Map<SceneComponentId, number>();

  const graphicIndices = moments.flatMap((m, i) => (m.sceneKind === "none" ? [] : [i]));
  const batched = await generateScenePropsBatch(
    provider,
    moments,
    graphicIndices,
    transcript,
    opts.cut,
    opts.directorContext,
    opts.media,
  );

  for (let i = 0; i < moments.length; i++) {
    const moment = moments[i]!;
    if (moment.sceneKind === "none") continue;
    const component = moment.sceneKind;
    const layout = resolveMomentLayout(component, moment, seen, transcript, opts.framing);

    let props: Record<string, unknown> | null = batched.get(i) ?? null;
    let lastError = "";
    if (props === null) {
      ({ props, lastError } = await fetchPropsWithRetry(
        provider,
        moment,
        component,
        transcript,
        opts.cut,
        opts.directorContext,
      ));
    }
    if (props === null) {
      failures.push({ momentIndex: i, component, error: lastError, fellBackTo: "TitleCard" });
      scenes.push(buildFallbackScene(i, moment, component, lastError));
      continue;
    }
    scenes.push(buildSceneRecord(i, moment, layout, component, props));
  }

  return { scenes, failures };
}
