import { readFile } from "node:fs/promises";
import { basename, dirname, extname, join, resolve } from "node:path";
import { IsometricDiagramSchema } from "@ossclip/core";
import { renderIsometricDiagramClip } from "@ossclip/renderer";

export interface DiagramCommandOptions {
  out?: string;
  previewPng?: string;
}

export interface DiagramCommandResult {
  outPath?: string;
  previewPngPath?: string;
}

function defaultVideoOutPath(specPath: string): string {
  const absSpec = resolve(specPath);
  const stem = basename(absSpec, extname(absSpec)) || "diagram";
  return join(dirname(absSpec), `${stem}.mp4`);
}

export async function runDiagramCommand(
  specPath: string,
  opts: DiagramCommandOptions = {},
): Promise<DiagramCommandResult> {
  const rawJson = await readFile(resolve(specPath), "utf8");
  const parsedJson: unknown = JSON.parse(rawJson);
  const spec = IsometricDiagramSchema.parse(parsedJson);

  const result: DiagramCommandResult = {};

  if (opts.previewPng !== undefined) {
    result.previewPngPath = await renderIsometricDiagramClip(spec, opts.previewPng);
  }

  if (opts.out !== undefined || opts.previewPng === undefined) {
    const targetOut = opts.out ?? defaultVideoOutPath(specPath);
    result.outPath = await renderIsometricDiagramClip(spec, targetOut);
  }

  return result;
}
