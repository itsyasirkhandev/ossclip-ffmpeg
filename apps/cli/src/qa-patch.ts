import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export interface QaPatchEntry {
  file: string;
  target: string;
  action: string;
  detail: string;
}

export interface QaPatchSummary {
  applied: QaPatchEntry[];
  manualSuggestions: string[];
}

interface ChoreographyLike {
  emphasizedWords?: Record<string, number>;
  [key: string]: unknown;
}

interface CaptionWordPatchLike {
  text?: string;
  start?: number;
  emphasisScale?: number;
}

interface RenderPropsPatchLike {
  captionLines?: Array<{ start?: number; words?: CaptionWordPatchLike[] }>;
}

function patchMultiWordEmphasisInFile(
  workdir: string,
  props: RenderPropsPatchLike,
): QaPatchEntry[] {
  const entries: QaPatchEntry[] = [];
  const choreoPath = join(workdir, "caption-choreography.json");
  const choreo = existsSync(choreoPath)
    ? (JSON.parse(readFileSync(choreoPath, "utf8")) as ChoreographyLike)
    : null;
  let choreoChanged = false;

  for (const line of props.captionLines ?? []) {
    for (const w of line.words ?? []) {
      const text = (w.text ?? "").trim();
      const scale = w.emphasisScale ?? 1;
      if (scale <= 1.05 || !text.includes(" ")) continue;
      const startSec = w.start ?? line.start ?? 0;
      const key = `w${Math.round(startSec * 1000)}`;
      if (choreo?.emphasizedWords && key in choreo.emphasizedWords) {
        delete choreo.emphasizedWords[key];
        choreoChanged = true;
        entries.push({
          file: "caption-choreography.json",
          target: key,
          action: "remove-multi-word-emphasis",
          detail: `Removed emphasisScale=${scale} on multi-word token "${text}" so pill stays aligned`,
        });
      } else {
        entries.push({
          file: "render-props.json",
          target: text,
          action: "flag-multi-word-emphasis",
          detail: `Multi-word token "${text}" @${startSec.toFixed(2)}s has emphasisScale=${scale}; split into single-word tokens before re-render`,
        });
      }
    }
  }

  if (choreo && choreoChanged) {
    writeFileSync(choreoPath, JSON.stringify(choreo, null, 2));
  }
  return entries;
}

export function applyQaAutoPatches(
  workdir: string,
  props: RenderPropsPatchLike,
  manualHints: readonly string[],
): QaPatchSummary {
  const applied = patchMultiWordEmphasisInFile(workdir, props);
  const summary: QaPatchSummary = {
    applied,
    manualSuggestions: [...manualHints],
  };
  writeFileSync(join(workdir, "qa-patches.json"), JSON.stringify(summary, null, 2));
  return summary;
}
