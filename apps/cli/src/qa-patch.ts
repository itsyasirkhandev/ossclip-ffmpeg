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

export interface CaptionWordPatchLike {
  text?: string;
  start?: number;
  emphasisScale?: number;
}

export interface RenderPropsPatchLike {
  captionLines?: Array<{ start?: number; words?: CaptionWordPatchLike[] }>;
}

interface ChoreographyLike {
  emphasizedWords?: Record<string, number>;
  [key: string]: unknown;
}

interface MultiWordHit {
  text: string;
  scale: number;
  startSec: number;
  key: string;
}

function findMultiWordEmphasisHits(props: RenderPropsPatchLike): MultiWordHit[] {
  const hits: MultiWordHit[] = [];
  for (const line of props.captionLines ?? []) {
    for (const w of line.words ?? []) {
      const text = (w.text ?? "").trim();
      const scale = w.emphasisScale ?? 1;
      if (scale <= 1.05 || !text.includes(" ")) continue;
      const startSec = w.start ?? line.start ?? 0;
      hits.push({ text, scale, startSec, key: `w${Math.round(startSec * 1000)}` });
    }
  }
  return hits;
}

function applyEmphasisHit(
  hit: MultiWordHit,
  choreo: ChoreographyLike | null,
): { entry: QaPatchEntry; mutated: boolean } {
  const emphasized = choreo?.emphasizedWords;
  if (emphasized && hit.key in emphasized) {
    delete emphasized[hit.key];
    return {
      mutated: true,
      entry: {
        file: "caption-choreography.json",
        target: hit.key,
        action: "remove-multi-word-emphasis",
        detail: `Removed emphasisScale=${hit.scale} on multi-word token "${hit.text}" so pill stays aligned`,
      },
    };
  }
  return {
    mutated: false,
    entry: {
      file: "render-props.json",
      target: hit.text,
      action: "flag-multi-word-emphasis",
      detail: `Multi-word token "${hit.text}" @${hit.startSec.toFixed(2)}s has emphasisScale=${hit.scale}; split into single-word tokens before re-render`,
    },
  };
}

export function applyQaAutoPatches(
  workdir: string,
  props: RenderPropsPatchLike,
  manualHints: readonly string[],
): QaPatchSummary {
  const choreoPath = join(workdir, "caption-choreography.json");
  const choreo = existsSync(choreoPath)
    ? (JSON.parse(readFileSync(choreoPath, "utf8")) as ChoreographyLike)
    : null;
  const applied: QaPatchEntry[] = [];
  let changed = false;
  for (const hit of findMultiWordEmphasisHits(props)) {
    const res = applyEmphasisHit(hit, choreo);
    applied.push(res.entry);
    if (res.mutated) changed = true;
  }
  if (choreo && changed) {
    writeFileSync(choreoPath, JSON.stringify(choreo, null, 2));
  }
  const summary: QaPatchSummary = { applied, manualSuggestions: [...manualHints] };
  writeFileSync(join(workdir, "qa-patches.json"), JSON.stringify(summary, null, 2));
  return summary;
}
