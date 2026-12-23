import { readFile, rm, stat, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { z } from "zod/v4";
import {
  ProductionSchema,
  buildFcpxmlMarkers,
  buildPremiereProject,
  buildPremiereXmlMarkers,
  buildResolveMarkerEdl,
  cutClipArgs,
  cutClipFilter,
  cutClipPieces,
  cutClipWords,
  cutClipWordsFile,
  filterScriptStyle,
  keptPauses,
  loadConfig,
  run,
  type CleanupLevel,
} from "@clipyk/core";
import { expandHome } from "./paths";
import { produce } from "./produce";
import type { PhaseTimings } from "./phase-timing";

export const ExportFormatSchema = z.enum([
  "fcpxml",
  "resolve-edl",
  "premiere-xml",
  "premiere-project",
  "cut-clip",
]);
export type ExportFormat = z.infer<typeof ExportFormatSchema>;

const FORMAT_EXTENSIONS: Record<ExportFormat, string> = {
  fcpxml: "fcpxml",
  "resolve-edl": "edl",
  "premiere-xml": "xml",
  "premiere-project": "project.xml",
  "cut-clip": "cut.mp4",
};

const RenderPropsExportSchema = z.object({
  spans: z.array(
    z.object({
      srcIn: z.number(),
      srcOut: z.number(),
      outIn: z.number(),
      outOut: z.number(),
    }),
  ),
  captionLines: z.array(
    z.object({
      words: z.array(z.object({ text: z.string() })),
      start: z.number(),
      end: z.number(),
    }),
  ),
  zoomPlan: z.array(
    z.object({
      startSec: z.number(),
      endSec: z.number(),
      from: z.number(),
      to: z.number(),
    }),
  ),
  staticCamera: z.boolean().optional(),
  punch: z.object({ scale: z.number(), allowed: z.array(z.boolean()) }).optional(),
});

const RenderPropsCutClipSchema = z.object({
  spans: RenderPropsExportSchema.shape.spans,
  captionLines: z.array(
    z.object({
      words: z.array(z.object({ text: z.string(), start: z.number(), end: z.number() })),
    }),
  ),
});

export function defaultExportPath(input: string, format: ExportFormat): string {
  return input.replace(/(\.[^.]+)?$/, `.${FORMAT_EXTENSIONS[format]}`);
}

export interface AnalyzeOptions {
  cleanup: CleanupLevel;
  format: ExportFormat;
  out?: string;
  transcript?: string;
  workdir?: string;
  noiseDb?: number;
  whisperModel?: string;
  whisperLanguage?: string;
  whisperBackend?: "local" | "remote";
  blooperMarker?: string;
  collapseRetakes?: boolean;
  sort?: "name" | "mtime";
  sortExplicit?: boolean;
}

export interface AnalyzeResult {
  workdir: string;
  outPath: string;
  srtPath?: string;
  wordsPath?: string;
  markerCount: number;
  pauseCount: number;
  sourceDurationSec: number;
  phaseTimings: PhaseTimings;
}

const MARKER_FORMAT_CONFIG: Record<
  Exclude<ExportFormat, "premiere-project" | "cut-clip">,
  { build: (production: ReturnType<typeof ProductionSchema.parse>) => string; detail: string }
> = {
  "resolve-edl": {
    build: buildResolveMarkerEdl,
    detail:
      "in Resolve: Media Pool → right-click your timeline → Timelines → Import → Timeline Markers from EDL",
  },
  "premiere-xml": {
    build: buildPremiereXmlMarkers,
    detail: "in Premiere: File → Import, pick the .xml, relink media if offline",
  },
  fcpxml: {
    build: buildFcpxmlMarkers,
    detail: "for Final Cut Pro; Premiere needs --format premiere-xml, Resolve --format resolve-edl",
  },
};

function pluralSuffix(n: number): string {
  return n === 1 ? "" : "s";
}

async function writePremiereProjectExport(
  result: Awaited<ReturnType<typeof produce>>,
  production: ReturnType<typeof ProductionSchema.parse>,
  outPath: string,
  markerCount: number,
  pauseCount: number,
): Promise<AnalyzeResult> {
  const props = RenderPropsExportSchema.parse(
    JSON.parse(await readFile(join(result.workdir, "render-props.json"), "utf8")),
  );
  const { xml, srt } = buildPremiereProject({
    production,
    spans: props.spans,
    captionLines: props.captionLines,
    zoomPlan: props.zoomPlan,
    staticCamera: props.staticCamera,
    punch: props.punch,
    frame: { width: production.render.width, height: production.render.height },
  });
  const srtPath = outPath.replace(/(\.[^.]+)?$/, ".srt");
  await writeFile(outPath, xml);
  await writeFile(srtPath, srt);
  console.log(
    `✓ premiere-project → ${outPath} + ${srtPath} ` +
      `(cuts applied, camera motion as Basic Motion keyframes — in Premiere: ` +
      `File → Import the .xml; then import the .srt onto the timeline for captions)`,
  );
  return {
    workdir: result.workdir,
    outPath,
    srtPath,
    markerCount,
    pauseCount,
    sourceDurationSec: result.sourceDurationSec,
    phaseTimings: result.phaseTimings,
  };
}

async function writeCutClipExport(
  result: Awaited<ReturnType<typeof produce>>,
  production: ReturnType<typeof ProductionSchema.parse>,
  outPath: string,
  markerCount: number,
  pauseCount: number,
): Promise<AnalyzeResult> {
  const sourcePath = production.source.path;
  const isFile = await stat(sourcePath).then(
    (s) => s.isFile(),
    () => false,
  );
  if (!isFile) {
    throw new Error(
      `cut-clip needs a single input file — ${sourcePath} is not one (a folder of clips cannot be cut-clip exported)`,
    );
  }
  const props = RenderPropsCutClipSchema.parse(
    JSON.parse(await readFile(join(result.workdir, "render-props.json"), "utf8")),
  );
  const { fps, hasAudio } = production.source.probe;
  const { pieces, durationSec } = cutClipPieces(props.spans, fps);
  if (pieces.length === 0) throw new Error("cut-clip: the cut keeps nothing to export");
  const words = cutClipWords(props.captionLines, props.spans, pieces, durationSec);
  const { ffmpegPath } = loadConfig();
  const clipArgs = {
    input: sourcePath,
    outPath,
    fps,
    filter: cutClipFilter(pieces, { hasAudio }),
    filterScriptPath: join(result.workdir, "cut-clip.filter"),
    hasAudio,
  };
  let built = cutClipArgs(clipArgs);
  if (built.script) {
    built = cutClipArgs({ ...clipArgs, scriptStyle: await filterScriptStyle(ffmpegPath) });
  }
  const { args, script } = built;
  if (script) await writeFile(script.path, script.text);
  try {
    await run(ffmpegPath, args);
  } finally {
    if (script) await rm(script.path, { force: true });
  }
  const wordsPath = outPath.replace(/(\.[^.]+)?$/, ".words.json");
  await writeFile(
    wordsPath,
    JSON.stringify(
      cutClipWordsFile({ clipBasename: basename(outPath), durationSec, words }),
      null,
      2,
    ),
  );
  console.log(
    `✓ cut-clip → ${outPath} + ${wordsPath} ` +
      `(${pieces.length} pieces, ${durationSec.toFixed(1)} s, ${words.length} words)`,
  );
  return {
    workdir: result.workdir,
    outPath,
    wordsPath,
    markerCount,
    pauseCount,
    sourceDurationSec: result.sourceDurationSec,
    phaseTimings: result.phaseTimings,
  };
}

export async function runAnalyze(inputArg: string, opts: AnalyzeOptions): Promise<AnalyzeResult> {
  const result = await produce(inputArg, {
    cleanup: opts.cleanup,
    transcript: opts.transcript,
    render: false,
    mezzanine: false,
    workdir: opts.workdir,
    noiseDb: opts.noiseDb,
    whisperModel: opts.whisperModel,
    whisperLanguage: opts.whisperLanguage,
    whisperBackend: opts.whisperBackend,
    blooperMarker: opts.blooperMarker,
    collapseRetakes: opts.collapseRetakes,
    sort: opts.sort,
    sortExplicit: opts.sortExplicit,
    cover: false,
  });
  const production = ProductionSchema.parse(
    JSON.parse(await readFile(join(result.workdir, "production.json"), "utf8")),
  );
  const markerCount = (production.cutlist ?? []).filter((s) => s.kind === "remove").length;
  const pauseCount = keptPauses(production).length;
  const outPath = resolve(
    opts.out !== undefined
      ? expandHome(opts.out)
      : defaultExportPath(resolve(expandHome(inputArg)), opts.format),
  );

  if (opts.format === "premiere-project") {
    return writePremiereProjectExport(result, production, outPath, markerCount, pauseCount);
  }
  if (opts.format === "cut-clip") {
    return writeCutClipExport(result, production, outPath, markerCount, pauseCount);
  }

  const { build, detail } = MARKER_FORMAT_CONFIG[opts.format];
  await writeFile(outPath, build(production));
  const pauseText =
    pauseCount > 0 ? ` + ${pauseCount} kept-pause marker${pluralSuffix(pauseCount)}` : "";
  console.log(
    `✓ ${opts.format} → ${outPath} (${markerCount} cut marker${pluralSuffix(markerCount)}${pauseText} — ${detail})`,
  );
  return {
    workdir: result.workdir,
    outPath,
    markerCount,
    pauseCount,
    sourceDurationSec: result.sourceDurationSec,
    phaseTimings: result.phaseTimings,
  };
}
