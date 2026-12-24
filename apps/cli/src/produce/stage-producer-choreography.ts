import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  CAPTION_CHOREOGRAPHY_PROMPT_VERSION,
  CaptionChoreographySchema,
  generateCaptionChoreography,
  loadConfig,
  type CaptionChoreography,
  type ChoreographyInputWord,
  type LlmProvider,
  type ProducerDirectorContext,
  type ProviderName,
  type TimeMap,
  type Transcript,
} from "@clipyk/core";
import type { PhaseTimer } from "../phase-timing";
import {
  actualProvider,
  captionChoreographyCacheKey,
  priorCaptionChoreography,
} from "./cache-keys";
import type { ProduceOptions } from "./types";

interface ChoreographyKeyParts {
  version: number;
  aspect: "9:16" | "16:9";
  fastModel?: string;
  words: ReadonlyArray<{ text: string; srcStartMs: number }>;
  intent?: string;
  instructionsHash?: string;
}

async function readCachedChoreography(
  candidates: readonly string[],
): Promise<CaptionChoreography | undefined> {
  const hit = candidates.find((p) => existsSync(p));
  if (!hit) return undefined;
  try {
    const parsed = CaptionChoreographySchema.safeParse(JSON.parse(await readFile(hit, "utf8")));
    if (!parsed.success) return undefined;
    console.log(
      `▸ caption choreography cached (${parsed.data.phrases.length} phrases, ` +
        `${Object.keys(parsed.data.words).length} emphasized words)`,
    );
    return parsed.data;
  } catch {
    return undefined;
  }
}

async function generateAndCacheChoreography(args: {
  work: string;
  provider: LlmProvider;
  providerName: ProviderName;
  aspect: "9:16" | "16:9";
  choreoWords: ChoreographyInputWord[];
  keyParts: ChoreographyKeyParts;
  directorContext?: ProducerDirectorContext;
  phases: PhaseTimer;
}): Promise<CaptionChoreography | undefined> {
  try {
    console.log(`▸ choreographing captions (${args.providerName})…`);
    const result = await args.phases.time("llm", () =>
      generateCaptionChoreography(args.provider, {
        words: args.choreoWords,
        aspect: args.aspect,
        directorContext: args.directorContext,
      }),
    );
    const actual = actualProvider(args.provider.usage, "caption_choreography", args.providerName);
    const cacheFile = join(
      args.work,
      `caption-choreography-${captionChoreographyCacheKey({ ...args.keyParts, providerName: actual })}.json`,
    );
    await writeFile(cacheFile, JSON.stringify(result, null, 2));
    console.log(
      `▸ caption choreography: ${result.phrases.length} phrases, ` +
        `${Object.keys(result.words).length} emphasized words`,
    );
    return result;
  } catch (err) {
    console.log(
      `  ⚠ caption choreography unavailable: ${err instanceof Error ? err.message : String(err)} — ` +
        "falling back to standard caption packing",
    );
    return undefined;
  }
}

export async function resolveCaptionChoreographyStep(args: {
  opts: ProduceOptions;
  cfg: ReturnType<typeof loadConfig>;
  work: string;
  provider: LlmProvider | null;
  providerName: ProviderName;
  llmFallbackName: ProviderName | undefined;
  choreographCaptionsOn: boolean;
  landscape: boolean;
  transcript: Transcript;
  map: TimeMap;
  directorContext?: ProducerDirectorContext;
  instructionsHash?: string;
  phases: PhaseTimer;
}): Promise<CaptionChoreography | undefined> {
  if (args.opts.captions === false) {
    return undefined;
  }
  if (args.opts.captionChoreography) {
    const raw = JSON.parse(await readFile(args.opts.captionChoreography, "utf8"));
    const parsed = CaptionChoreographySchema.parse(raw);
    console.log(
      `▸ caption choreography loaded (${parsed.phrases.length} phrases, ` +
        `${Object.keys(parsed.words).length} emphasized words)`,
    );
    return parsed;
  }
  if (args.opts.scenes) {
    const prior = priorCaptionChoreography(args.work);
    if (prior) {
      console.log(`▸ caption choreography carried forward (${prior.phrases.length} phrases)`);
    }
    return prior;
  }
  if (!args.choreographCaptionsOn || !args.provider) {
    return undefined;
  }
  const choreoWords: ChoreographyInputWord[] = args.transcript.words.flatMap((w) => {
    const m = args.map.mapWord(w);
    return m ? [{ text: w.text, start: m.start, end: m.end, srcStart: w.start }] : [];
  });
  if (choreoWords.length === 0) return undefined;

  const aspect: "9:16" | "16:9" = args.landscape ? "16:9" : "9:16";
  const keyParts: ChoreographyKeyParts = {
    version: CAPTION_CHOREOGRAPHY_PROMPT_VERSION,
    aspect,
    fastModel: args.opts.llmFastModel ?? args.cfg.fastModel,
    words: choreoWords.map((w) => ({ text: w.text, srcStartMs: Math.round(w.srcStart * 1000) })),
    intent: args.directorContext?.intent,
    instructionsHash: args.instructionsHash,
  };
  const candidates = [
    args.providerName,
    ...(args.llmFallbackName ? [args.llmFallbackName] : []),
  ].map((p) =>
    join(
      args.work,
      `caption-choreography-${captionChoreographyCacheKey({ ...keyParts, providerName: p })}.json`,
    ),
  );

  const cached = await readCachedChoreography(candidates);
  if (cached) return cached;
  return generateAndCacheChoreography({
    work: args.work,
    provider: args.provider,
    providerName: args.providerName,
    aspect,
    choreoWords,
    keyParts,
    directorContext: args.directorContext,
    phases: args.phases,
  });
}
