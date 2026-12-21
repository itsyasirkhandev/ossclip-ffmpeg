import { type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { isAbsolute, join, resolve, sep } from "node:path";
import { type z } from "zod/v4";
import {
  LIBRARY_MAX_BYTES,
  THUMBNAIL_APPROVED_BASENAME,
  YOUTUBE_APPROVED_BASENAME,
  ThumbnailConceptApprovedSchema,
  YoutubePackSchema,
  appendUsageRun,
  createProvider,
  loadConfig,
  loadOverlayLibrary,
  loadSfxLibrary,
  resolveSfxBundledPack,
  userLibraryDir,
  type CoverProvenance,
  type LoadedLibraryEntry,
  type ModelPrice,
  type ThumbnailConceptApproved,
  type TimeMap,
  type Word,
  type YoutubePack,
} from "@clipyk/core";
import { loadEnvFiles } from "./env";
import {
  readRecordedCommand,
  recordedArtifactPath as recordedArtifactPathIn,
  type RecordedCommand,
} from "./cover";
import { portraitOverridePath, resolvePortrait, type ResolvedPortrait } from "./portrait-override";
import { lastFlagValue, thumbnailPanelState, type ThumbnailPanelState } from "./thumbnail-panel";
import { captionRegenProvider } from "./caption-regen-panel";
import { binOnPath } from "./llm-detect";
import { warmFileCache, warmTargetFor } from "./warm-cache";
import {
  heardMapForWorkdir,
  heardWordsForWorkdir,
  repairedWordsFromProduction,
  withStoredRepairsForWorkdir,
} from "./edit-transcript";
import { fetchLibraryBytes } from "./library-fetch";
import { fetchIconifySvg } from "./iconify";
import { NO_SUCH_LOGO_CANDIDATE, logoCandidatePath } from "./logo-candidate-file";
import { publishConfigured } from "./publish-helpers";
import {
  atomicWriteJson,
  isWorkdir,
  recordRecentProject,
  type EditServerOptions,
  type LibraryAddBodySchema,
} from "./edit-http";

const RENDER_LOG_LINES = 200;
const LIBRARY_FETCH_TIMEOUT_MS = 15_000;
const LIBRARY_FETCH_MAX_REDIRECTS = 5;

export interface PublishProgressState {
  phase: "encoding" | "uploading";
  pct: number | null;
  etaSec: number | null;
  speed: number | null;
  file: string | null;
}

export type SourceBytes = { ok: true; bytes: Uint8Array } | { ok: false; error: string };

const refuseSource = (error: string): SourceBytes => ({ ok: false, error });
const tooBigSource = (size: number): SourceBytes => {
  const mb = (n: number): string => (n / (1024 * 1024)).toFixed(1);
  return refuseSource(`file is ${mb(size)} MB; the limit is ${mb(LIBRARY_MAX_BYTES)} MB`);
};

async function readIconifySourceBytes(
  iconify: { id: string; color?: string; bg?: string },
  libraryFetch: typeof fetch | undefined,
): Promise<SourceBytes> {
  try {
    const bytes = await fetchIconifySvg(iconify.id, {
      ...(iconify.color ? { color: iconify.color } : {}),
      ...(iconify.bg ? { bg: iconify.bg } : {}),
      fetch: libraryFetch,
    });
    return { ok: true, bytes };
  } catch (err) {
    return refuseSource(err instanceof Error ? err.message : String(err));
  }
}

async function readBoundedLocalFile(
  filePath: string,
  notFoundMsg: string,
  notFileMsg: string,
  readErrMsg?: string,
): Promise<SourceBytes> {
  let st: ReturnType<typeof statSync>;
  try {
    st = statSync(filePath);
  } catch {
    return refuseSource(notFoundMsg);
  }
  if (!st.isFile()) return refuseSource(notFileMsg);
  if (st.size > LIBRARY_MAX_BYTES) return tooBigSource(st.size);
  try {
    return { ok: true, bytes: await readFile(filePath) };
  } catch (err) {
    if (readErrMsg !== undefined) return refuseSource(readErrMsg);
    throw err;
  }
}

export type LlmRegenResolution =
  | { ok: false; error: string }
  | {
      ok: true;
      provider: ReturnType<typeof createProvider>;
      providerName: string;
      usagePath: string;
      usageLog: unknown;
    };

export interface EditContext {
  opts: EditServerOptions;
  workdir: string | null;
  lastRenderOut: string | null;
  thumbnailBusy: boolean;
  coverBusy: boolean;
  retranscribeBusy: boolean;
  captionRegenBusy: boolean;
  packGenBusy: boolean;
  publishProgress: PublishProgressState | null;
  renderChild: ChildProcess | null;
  renderLines: string[];
  renderExit: number | null;
  renderStartedAt: number | null;
  renderCancelled: boolean;
  propsPath: () => string;
  overridesPath: () => string;
  commandPath: () => string;
  approvedConceptPath: () => string;
  approvedPackPath: () => string;
  coverPreviewPath: () => string;
  openWorkdir: (dirArg: string) => Promise<void>;
  readCommandRecord: () => Promise<RecordedCommand | null>;
  recordedArtifactPath: (ext: string) => Promise<string | null>;
  thumbnailDestPath: () => Promise<string | null>;
  newestWorkdirFile: (test: (name: string) => boolean) => Promise<string | null>;
  currentThumbnailImage: () => Promise<string | null>;
  readApprovedConcept: () => Promise<ThumbnailConceptApproved | null>;
  currentCoverImage: (provenance: CoverProvenance | null) => Promise<string | null>;
  coverImageUrl: (image: string | null) => string | null;
  resolveServerPortrait: () => Promise<ResolvedPortrait | undefined>;
  portraitResponse: (
    resolved: ResolvedPortrait | undefined,
  ) => { url: string; source: string } | null;
  computeThumbnailState: (flags: {
    approvedSkip: boolean;
    hasConcept: boolean;
    hasImage: boolean;
  }) => Promise<{ state: ThumbnailPanelState; key: string | undefined }>;
  resolvePublishConfig: () => ReturnType<typeof publishConfigured>;
  publishTools: () => { ffmpegPath: string; ffprobePath: string };
  sfxLibrary: () => ReturnType<typeof loadSfxLibrary>;
  repairedWords: (production: Record<string, unknown>) => Word[] | null;
  withStoredRepairs: (dir: string, raw: unknown) => Promise<unknown>;
  heardMap: (dir: string) => Promise<TimeMap | null>;
  heardWords: (dir: string) => Promise<{ text: string; end?: number }[]>;
  libraryDir: () => string;
  overlayLibrary: () => LoadedLibraryEntry[];
  libraryEntryMeta: (e: LoadedLibraryEntry) => Record<string, unknown>;
  scrubLibraryPath: (message: string) => string;
  logoCandidateFile: (suggestion: string, n: number) => Promise<string | null>;
  isCandidateFile: (file: string) => boolean;
  libraryEntryWithBytes: (bytes: Uint8Array) => Promise<LoadedLibraryEntry | undefined>;
  librarySourceBytes: (
    source: z.infer<typeof LibraryAddBodySchema>["source"],
  ) => Promise<SourceBytes>;
  currentYoutubePack: () => Promise<YoutubePack | null>;
  pushLines: (chunk: Buffer) => void;
  resolveLlmRegenProvider: (cmd: RecordedCommand | null) => Promise<LlmRegenResolution>;
  runLlmAndRecordUsage: <T>(
    llm: Extract<LlmRegenResolution, { ok: true }>,
    run: (provider: ReturnType<typeof createProvider>) => Promise<T>,
  ) => Promise<
    { ok: true; value: T; pricing: Record<string, ModelPrice> } | { ok: false; error: string }
  >;
}

export function createEditContext(opts: EditServerOptions): EditContext {
  let warmAbort: AbortController | null = null;
  const configDictionary = (): string[] | undefined => {
    const rawDict = (opts.loadCfg ?? loadConfig)().dictionary;
    return Array.isArray(rawDict) && rawDict.every((t) => typeof t === "string")
      ? rawDict
      : undefined;
  };
  const ctx: EditContext = {
    opts,
    workdir: null,
    lastRenderOut: null,
    thumbnailBusy: false,
    coverBusy: false,
    retranscribeBusy: false,
    captionRegenBusy: false,
    packGenBusy: false,
    publishProgress: null,
    renderChild: null,
    renderLines: [],
    renderExit: null,
    renderStartedAt: null,
    renderCancelled: false,
    propsPath: () => join(ctx.workdir!, "render-props.json"),
    overridesPath: () => join(ctx.workdir!, "overrides.json"),
    commandPath: () => join(ctx.workdir!, "command.json"),
    approvedConceptPath: () => join(ctx.workdir!, THUMBNAIL_APPROVED_BASENAME),
    approvedPackPath: () => join(ctx.workdir!, YOUTUBE_APPROVED_BASENAME),
    coverPreviewPath: () => join(ctx.workdir!, "cover-preview.jpg"),
    openWorkdir: async (dirArg: string) => {
      const dir = resolve(dirArg);
      if (!isWorkdir(dir)) {
        throw new Error(
          `no render-props.json in ${dir} — produce writes into ` +
            `<video's folder>${sep}.clipyk${sep}<name>${sep}, and that nested folder ` +
            `is what edit opens`,
        );
      }
      ctx.workdir = dir;
      ctx.lastRenderOut = null;
      await recordRecentProject(dir, opts.recentDir);
      warmAbort?.abort();
      warmAbort = new AbortController();
      try {
        const target = warmTargetFor(
          dir,
          JSON.parse(await readFile(join(dir, "render-props.json"), "utf8")),
        );
        if (target !== null) void warmFileCache(target, warmAbort.signal);
      } catch {
        // Warm-up is best-effort; corrupt render-props is reported by endpoints that need it.
      }
    },
    readCommandRecord: () => readRecordedCommand(ctx.workdir!),
    recordedArtifactPath: (ext: string) => recordedArtifactPathIn(ctx.workdir!, ext),
    thumbnailDestPath: () => ctx.recordedArtifactPath(".thumbnail.png"),
    newestWorkdirFile: async (test: (name: string) => boolean) => {
      const names = (await readdir(ctx.workdir!)).filter(test);
      const paths = names
        .map((n) => join(ctx.workdir!, n))
        .toSorted((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
      return paths[0] ?? null;
    },
    currentThumbnailImage: async () => {
      const dest = await ctx.thumbnailDestPath();
      if (dest !== null && existsSync(dest)) return dest;
      return ctx.newestWorkdirFile((n) => n.startsWith("thumbnail-") && n.endsWith(".png"));
    },
    readApprovedConcept: async () => {
      if (!existsSync(ctx.approvedConceptPath())) return null;
      try {
        const parsed = ThumbnailConceptApprovedSchema.safeParse(
          JSON.parse(await readFile(ctx.approvedConceptPath(), "utf8")),
        );
        return parsed.success ? parsed.data : null;
      } catch {
        return null;
      }
    },
    currentCoverImage: async (provenance: CoverProvenance | null) => {
      if (provenance !== null && existsSync(provenance.out)) return provenance.out;
      const dest = await ctx.recordedArtifactPath(".cover.jpg");
      return dest !== null && existsSync(dest) ? dest : null;
    },
    coverImageUrl: (image: string | null) =>
      image === null ? null : `/api/cover/image?ts=${Math.round(statSync(image).mtimeMs)}`,
    resolveServerPortrait: async () => {
      const cmd = await ctx.readCommandRecord();
      return resolvePortrait({
        overridePath: portraitOverridePath(ctx.workdir!),
        flagPortrait: lastFlagValue(cmd?.args ?? [], ["--portrait"]),
        cfgPortrait: (opts.loadCfg ?? loadConfig)().portrait,
      });
    },
    portraitResponse: (resolved: ResolvedPortrait | undefined) =>
      resolved !== undefined && existsSync(resolved.path)
        ? {
            url: `/api/thumbnail/portrait-image?ts=${Math.round(statSync(resolved.path).mtimeMs)}`,
            source: resolved.source,
          }
        : null,
    computeThumbnailState: async (flags) => {
      const cmd = await ctx.readCommandRecord();
      const key = process.env.GEMINI_API_KEY;
      const override = portraitOverridePath(ctx.workdir!);
      const state = thumbnailPanelState({
        commandArgs: cmd?.args ?? null,
        cfg: (opts.loadCfg ?? loadConfig)(),
        hasKey: key !== undefined && key !== "",
        approvedSkip: flags.approvedSkip,
        hasConcept: flags.hasConcept,
        hasImage: flags.hasImage,
        portraitExists: existsSync,
        ...(override !== null ? { overridePortraitPath: override } : {}),
      });
      return { state, key };
    },
    resolvePublishConfig: () => {
      if (opts.publishEnv === undefined) loadEnvFiles();
      return publishConfigured((opts.loadCfg ?? loadConfig)(), opts.publishEnv ?? process.env);
    },
    publishTools: () => {
      const cfg = (opts.loadCfg ?? loadConfig)();
      return { ffmpegPath: cfg.ffmpegPath ?? "ffmpeg", ffprobePath: cfg.ffprobePath ?? "ffprobe" };
    },
    sfxLibrary: () =>
      (opts.loadSfx ?? loadSfxLibrary)({
        includeBundled: resolveSfxBundledPack((opts.loadCfg ?? loadConfig)().sfxBundledPack)
          .include,
      }),
    repairedWords: (production: Record<string, unknown>) =>
      repairedWordsFromProduction(production, configDictionary()),
    withStoredRepairs: (dir: string, raw: unknown) =>
      withStoredRepairsForWorkdir(dir, raw, configDictionary()),
    heardMap: (dir: string) => heardMapForWorkdir(dir),
    heardWords: (dir: string) => heardWordsForWorkdir(dir, configDictionary()),
    libraryDir: () => opts.libraryDir ?? userLibraryDir(),
    overlayLibrary: () => loadOverlayLibrary(ctx.libraryDir()).entries,
    libraryEntryMeta: (e: LoadedLibraryEntry) => ({
      id: e.id,
      names: e.names,
      kind: e.kind,
      ...(e.look !== undefined ? { look: e.look } : {}),
      ...(e.sound !== undefined ? { sound: e.sound } : {}),
      format: e.format,
    }),
    scrubLibraryPath: (message: string) =>
      [resolve(ctx.libraryDir()), ctx.libraryDir()].reduce(
        (m, dir) => m.split(dir).join("<library>"),
        message,
      ),
    logoCandidateFile: async (suggestion: string, n: number) => {
      if (!ctx.workdir) return null;
      let overlays: unknown;
      try {
        overlays = (
          JSON.parse(await readFile(join(ctx.workdir, "production.json"), "utf8")) as {
            overlays?: unknown;
          }
        )?.overlays;
      } catch {
        return null;
      }
      const file = logoCandidatePath(overlays, ctx.workdir, suggestion, n);
      return file !== null && existsSync(file) ? file : null;
    },
    isCandidateFile: (file: string) => {
      try {
        return statSync(file).isFile();
      } catch {
        return false;
      }
    },
    libraryEntryWithBytes: async (bytes: Uint8Array) => {
      const digest = createHash("sha1").update(bytes).digest("hex");
      for (const entry of ctx.overlayLibrary()) {
        try {
          if (statSync(entry.absPath).size !== bytes.byteLength) continue;
          if (
            createHash("sha1")
              .update(await readFile(entry.absPath))
              .digest("hex") === digest
          )
            return entry;
        } catch {
          continue;
        }
      }
      return undefined;
    },
    librarySourceBytes: async (source) => {
      if ("url" in source) {
        const bytes = await fetchLibraryBytes(source.url, {
          fetch: opts.libraryFetch,
          maxBytes: LIBRARY_MAX_BYTES,
          timeoutMs: LIBRARY_FETCH_TIMEOUT_MS,
          maxRedirects: LIBRARY_FETCH_MAX_REDIRECTS,
        });
        return { ok: true, bytes };
      }
      if ("path" in source) {
        if (!isAbsolute(source.path))
          return refuseSource("the path must be absolute (e.g. /Users/you/logo.png)");
        return readBoundedLocalFile(source.path, "no file at that path", "that path is not a file");
      }
      if ("candidate" in source) {
        const file = await ctx.logoCandidateFile(source.candidate.suggestion, source.candidate.n);
        if (file === null) return refuseSource(NO_SUCH_LOGO_CANDIDATE);
        return readBoundedLocalFile(
          file,
          NO_SUCH_LOGO_CANDIDATE,
          NO_SUCH_LOGO_CANDIDATE,
          NO_SUCH_LOGO_CANDIDATE,
        );
      }
      if ("iconify" in source) return readIconifySourceBytes(source.iconify, opts.libraryFetch);
      return { ok: true, bytes: Buffer.from(source.data, "base64") };
    },
    currentYoutubePack: async () => {
      const caches = (await readdir(ctx.workdir!))
        .filter(
          (n) => n.startsWith("youtube-") && n.endsWith(".json") && n !== YOUTUBE_APPROVED_BASENAME,
        )
        .map((n) => join(ctx.workdir!, n))
        .toSorted((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
      const candidates = existsSync(ctx.approvedPackPath())
        ? [ctx.approvedPackPath(), ...caches]
        : caches;
      for (const path of candidates) {
        try {
          const parsed = YoutubePackSchema.safeParse(JSON.parse(await readFile(path, "utf8")));
          if (parsed.success) return parsed.data;
        } catch {
          // skip a corrupt file
        }
      }
      return null;
    },
    pushLines: (chunk: Buffer) => {
      for (const line of chunk.toString().split("\n")) {
        if (!line.trim()) continue;
        ctx.renderLines.push(line);
        if (ctx.renderLines.length > RENDER_LOG_LINES) ctx.renderLines.shift();
      }
    },
    resolveLlmRegenProvider: async (cmd) => {
      if (opts.publishEnv === undefined) loadEnvFiles();
      const env = opts.publishEnv ?? process.env;
      const usagePath = join(ctx.workdir!, "usage.json");
      let usageLog: unknown = null;
      try {
        usageLog = JSON.parse(await readFile(usagePath, "utf8"));
      } catch {
        // no log yet
      }
      const resolved = captionRegenProvider({
        usageLog,
        commandArgs: cmd?.args ?? null,
        env,
        hasBin: (bin) => binOnPath(bin, env),
      });
      if (resolved.status === "unavailable") return { ok: false, error: resolved.reason };
      return {
        ok: true,
        provider: (opts.makeLlmProvider ?? createProvider)(resolved.provider),
        providerName: resolved.provider,
        usagePath,
        usageLog,
      };
    },
    runLlmAndRecordUsage: async (llm, run) => {
      try {
        const value = await run(llm.provider);
        const pricing = (opts.loadCfg ?? loadConfig)().pricing ?? {};
        const nextLog = appendUsageRun(
          llm.usageLog,
          { at: new Date().toISOString(), records: llm.provider.usage },
          pricing,
        );
        await atomicWriteJson(llm.usagePath, nextLog);
        return { ok: true, value, pricing };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    },
  };
  return ctx;
}
