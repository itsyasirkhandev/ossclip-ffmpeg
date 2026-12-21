import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  THUMBNAIL_APPROVED_BASENAME,
  ThumbnailConceptApprovedSchema,
  ThumbnailConceptSchema,
  YOUTUBE_APPROVED_BASENAME,
  YoutubePackSchema,
  approvedOverlayText,
  buildThumbnailPrompt,
  generateThumbnailConcept,
  generateThumbnailImage,
  portraitMimeType,
  thumbnailDecision,
  thumbnailImageCacheName,
  type GenerateThumbnailImageOptions,
  type LlmProvider,
  type ThumbnailConcept,
  type YoutubePack,
} from "@clipyk/core";
import { artifactPath } from "../paths";
import { actualProvider } from "./cache-keys";

export function thumbnailConceptCacheName(parts: {
  providerName: string;
  llmModel?: string;
  intent?: string;
  hook?: string;
  audience?: string;
  brief?: string;
  titleAngle?: string;
  transcriptWords: readonly string[];
}): string {
  const key = createHash("sha1")
    .update(
      JSON.stringify([
        parts.providerName,
        parts.llmModel ?? "",
        parts.intent ?? "",
        parts.hook ?? "",
        parts.audience ?? "",
        parts.brief ?? "",
        parts.titleAngle ?? "",
        parts.transcriptWords,
      ]),
    )
    .digest("hex")
    .slice(0, 8);
  return `thumbnail-concept-${key}.json`;
}

/**
 * The workdir's approved YouTube pack, or undefined. The Y2 block checks
 * this FIRST (editor SEO panel, 2026-08-17 — thumbnailStep's approval-file
 * contract applied to the pack): once the editor persisted an edited pack,
 * a cache lookup or a fresh LLM call would silently discard the user's
 * words. Exported so the honor/leniency matrix is testable with a temp dir.
 *
 * Read-side leniency, unlike thumbnailStep's hard `.parse`: a corrupt
 * decision file here warns and falls through to the generate path — the pack
 * is a sidecar on a render that must not die over it (§112), and the next
 * editor save atomically replaces the file anyway.
 */
export async function readApprovedYoutubePack(
  work: string,
  log: (line: string) => void = console.log,
): Promise<YoutubePack | undefined> {
  const path = join(work, YOUTUBE_APPROVED_BASENAME);
  if (!existsSync(path)) return undefined;
  try {
    const parsed = YoutubePackSchema.safeParse(JSON.parse(await readFile(path, "utf8")));
    if (parsed.success) return parsed.data;
    log(`  ⚠ ${YOUTUBE_APPROVED_BASENAME} is not a valid pack — regenerating instead`);
  } catch {
    log(`  ⚠ ${YOUTUBE_APPROVED_BASENAME} is not valid JSON — regenerating instead`);
  }
  return undefined;
}

/** Everything the AI thumbnail step (Y3) needs, gathered for testability. */
export interface ThumbnailStepArgs {
  /** The resolved `--youtube` switch — off means the whole step is silent. */
  youtube: boolean;
  /** Resolved `--portrait` / config path; existence is checked HERE. */
  portraitPath: string | undefined;
  /** GEMINI_API_KEY — env-only, never config (env.ts secrets rule). */
  apiKey: string | undefined;
  /** The image model slug (config `thumbnailModel` or the default). */
  model: string;
  work: string;
  outPath: string;
  /** The run's text provider — the concept call rides it, tier editorial. */
  provider: LlmProvider | undefined;
  providerName: string;
  llmModel: string | undefined;
  intent: string | undefined;
  hook: string | undefined;
  /** Resolved `--audience` / config — who the channel is for. */
  audience?: string;
  /** Resolved `--thumbnail-brief` / config — the durable must-honor steer. */
  brief?: string;
  /**
   * The youtube pack's first title, when the pack generated before this step
   * — the thumbnail must tell the same story as the title it ships under.
   */
  titleAngle?: string;
  transcriptWords: readonly string[];
  /**
   * The image-generation seam, pickCoverFrame's `detectFace` shape: tests
   * inject a stub here and therefore never import @google/genai.
   */
  generate?: (opts: GenerateThumbnailImageOptions) => Promise<Uint8Array>;
  /** Phase-timing wrapper for the concept LLM call; identity by default. */
  time?: <T>(fn: () => Promise<T>) => Promise<T>;
  log?: (line: string) => void;
}

/**
 * What a successful thumbnail step hands back — more than the path, because
 * the post-generation retry loop ("regenerate with a note", 2026-08-16
 * thumbnail UX) reuses the exact concept, cache file and portrait bytes this
 * step generated with. Re-deriving any of them in the loop would let the two
 * drift (a different cache key regenerating a file the loop then never
 * overwrites).
 */
export interface ThumbnailStepResult {
  /** The written `<out>.thumbnail.png`. */
  path: string;
  /** The concept the image was prompted with — unchanged across retries. */
  concept: ThumbnailConcept;
  /** The workdir image cache the retry loop overwrites in place. */
  imageCachePath: string;
  /** The portrait as the inlineData shape the generate seam takes. */
  portrait: { data: string; mimeType: string };
}

/**
 * The `--youtube` AI thumbnail orchestration (Y3, 2026-08-16): decide,
 * concept, image, copy beside the output. Extracted from `produce()` so the
 * cache/degrade matrix is testable with an injected `generate` and a temp
 * dir — no SDK, no network.
 *
 * Additive to the cover pipeline by contract: EVERY exit short of success is
 * one loud line and `undefined`, and the frame-grab cover stands. Returns
 * the written `<out>.thumbnail.png` path (plus the retry loop's inputs) on
 * success.
 */
function thumbnailSkipReason(
  decision: Exclude<ReturnType<typeof thumbnailDecision>, "generate" | "skip-no-youtube">,
  portraitPath: string | undefined,
): string {
  if (decision === "skip-no-portrait") {
    return "no portrait — set `portrait` in ~/.clipyk/config.json or pass --portrait";
  }
  if (decision === "skip-no-key") return "GEMINI_API_KEY not set";
  return `portrait not found: ${portraitPath}`;
}

async function readApprovedConceptState(
  work: string,
  log: (line: string) => void,
): Promise<
  { status: "declined" } | { status: "approved"; concept: ThumbnailConcept } | { status: "none" }
> {
  const approvedPath = join(work, THUMBNAIL_APPROVED_BASENAME);
  if (!existsSync(approvedPath)) return { status: "none" };
  const parsed = ThumbnailConceptApprovedSchema.parse(
    JSON.parse(await readFile(approvedPath, "utf8")),
  );
  if ("skip" in parsed) {
    log(
      `▸ thumbnail: skipped (declined at concept approval — delete ` +
        `${THUMBNAIL_APPROVED_BASENAME} in the workdir to revisit) — frame-grab cover stands`,
    );
    return { status: "declined" };
  }
  return { status: "approved", concept: parsed };
}

async function resolveThumbnailConcept(
  args: ThumbnailStepArgs,
  approved: ThumbnailConcept | undefined,
  time: <T>(fn: () => Promise<T>) => Promise<T>,
  log: (line: string) => void,
): Promise<ThumbnailConcept | undefined> {
  if (approved) {
    log("▸ thumbnail: using the approved concept");
    return approved;
  }
  if (!args.provider) {
    log("▸ thumbnail: skipped (no LLM provider for the concept) — frame-grab cover stands");
    return undefined;
  }
  const conceptCache = join(args.work, thumbnailConceptCacheName(args));
  if (existsSync(conceptCache)) {
    log("▸ thumbnail: concept cached");
    return ThumbnailConceptSchema.parse(JSON.parse(await readFile(conceptCache, "utf8")));
  }
  try {
    const fresh = await time(() =>
      generateThumbnailConcept(args.provider!, {
        hook: args.hook,
        intent: args.intent,
        audience: args.audience,
        brief: args.brief,
        titleAngle: args.titleAngle,
        transcriptText: args.transcriptWords.join(" "),
      }),
    );
    const concept = { ...fresh, overlayText: approvedOverlayText(fresh.overlayText) };
    const writer = actualProvider(args.provider.usage, "thumbnail_concept", args.providerName);
    await writeFile(
      join(args.work, thumbnailConceptCacheName({ ...args, providerName: writer })),
      JSON.stringify(concept, null, 2),
    );
    return concept;
  } catch (err) {
    log(
      `▸ thumbnail: concept failed (${err instanceof Error ? err.message : String(err)}) ` +
        "— frame-grab cover stands",
    );
    return undefined;
  }
}

async function ensureThumbnailImageCache(
  args: ThumbnailStepArgs,
  concept: ThumbnailConcept,
  portraitBytes: Buffer,
  mimeType: NonNullable<ReturnType<typeof portraitMimeType>>,
  generate: NonNullable<ThumbnailStepArgs["generate"]>,
  log: (line: string) => void,
): Promise<string | undefined> {
  const imageCache = join(
    args.work,
    thumbnailImageCacheName(
      args.model,
      concept,
      createHash("sha256").update(portraitBytes).digest("hex"),
    ),
  );
  if (existsSync(imageCache)) {
    log("▸ thumbnail: image cached");
    return imageCache;
  }
  try {
    const bytes = await generate({
      apiKey: args.apiKey!,
      model: args.model,
      prompt: buildThumbnailPrompt(concept, true),
      portrait: { data: portraitBytes.toString("base64"), mimeType },
    });
    await writeFile(imageCache, bytes);
    return imageCache;
  } catch (err) {
    log(
      `▸ thumbnail: generation failed (${err instanceof Error ? err.message : String(err)}) ` +
        "— frame-grab cover stands",
    );
    return undefined;
  }
}

export async function thumbnailStep(
  args: ThumbnailStepArgs,
): Promise<ThumbnailStepResult | undefined> {
  const {
    generate = generateThumbnailImage,
    time = <T>(fn: () => Promise<T>) => fn(),
    log = console.log,
  } = args;
  const portraitExists = args.portraitPath ? existsSync(args.portraitPath) : false;
  const decision = thumbnailDecision(
    args.youtube,
    args.portraitPath,
    args.apiKey !== undefined && args.apiKey !== "",
    portraitExists,
  );
  if (decision !== "generate") {
    if (decision !== "skip-no-youtube") {
      log(
        `▸ thumbnail: skipped (${thumbnailSkipReason(decision, args.portraitPath)}) — frame-grab cover stands`,
      );
    }
    return undefined;
  }
  const approval = await readApprovedConceptState(args.work, log);
  if (approval.status === "declined") return undefined;

  const mimeType = portraitMimeType(args.portraitPath!);
  if (!mimeType) {
    log(
      `▸ thumbnail: skipped (unsupported portrait format "${args.portraitPath}" — ` +
        "use png, jpg, jpeg or webp) — frame-grab cover stands",
    );
    return undefined;
  }
  const concept = await resolveThumbnailConcept(
    args,
    approval.status === "approved" ? approval.concept : undefined,
    time,
    log,
  );
  if (!concept) return undefined;

  const portraitBytes = await readFile(args.portraitPath!);
  const imageCache = await ensureThumbnailImageCache(
    args,
    concept,
    portraitBytes,
    mimeType,
    generate,
    log,
  );
  if (!imageCache) return undefined;

  const dest = artifactPath(args.outPath, ".thumbnail.png");
  await copyFile(imageCache, dest);
  log(`✓ thumbnail → ${dest}`);
  return {
    path: dest,
    concept,
    imageCachePath: imageCache,
    portrait: { data: portraitBytes.toString("base64"), mimeType },
  };
}
