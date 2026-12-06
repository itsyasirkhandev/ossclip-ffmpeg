import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  applyAgentEditPlan,
  getAgentCatalog,
  type AgentCatalogSection,
  type AgentEditPlanInput,
  type OverrideDoc,
  type Probe,
} from "@ossclip/core";
import {
  AgentAspectSchema,
  readOverrideDocIfExists,
  resolveAgentTarget,
  type AgentAspect,
} from "./agent-session";
import { runAgentFrames, runAgentPreview, runAgentRender } from "./agent-media";
import { writeOverrideDoc } from "./overrides-write";
import { produce } from "./produce";

export { AgentAspectSchema, runAgentFrames, runAgentPreview, runAgentRender };

export function runAgentCatalog(opts: {
  section?: AgentCatalogSection;
  template?: string;
} = {}): Record<string, unknown> {
  return getAgentCatalog(opts);
}

export interface AgentInspectResult {
  workdir: string;
  videoPath: string;
  aspect: AgentAspect;
  probe: Probe;
  overridesPath: string;
  hasTranscript: boolean;
  transcriptWordCount: number;
  currentPlan: {
    focusCues: NonNullable<OverrideDoc["screenFocus"]>;
    redactions: OverrideDoc["redactions"];
    scenes: NonNullable<OverrideDoc["addedScenes"]>;
    graphics: NonNullable<OverrideDoc["customGraphics"]>;
    cuts: OverrideDoc["cuts"];
    captionEditCount: number;
    captionsHidden: boolean;
    captionTheme?: OverrideDoc["captionTheme"];
    hasColorGrade: boolean;
    hasFrameStyle: boolean;
  };
}

interface RawTranscriptWord {
  start: number;
  end: number;
  text: string;
}

async function readTranscriptWordsFromProd(workdir: string): Promise<RawTranscriptWord[] | null> {
  const prodPath = join(workdir, "production.json");
  if (!existsSync(prodPath)) return null;
  try {
    const prod = JSON.parse(await readFile(prodPath, "utf8")) as {
      transcript?: { words?: RawTranscriptWord[] };
    };
    return Array.isArray(prod.transcript?.words) ? prod.transcript.words : null;
  } catch {
    return null;
  }
}

export async function runAgentInspect(
  target: string,
  opts: { workdir?: string; aspect?: AgentAspect } = {},
): Promise<AgentInspectResult> {
  const ctx = await resolveAgentTarget(target, opts);
  const [overrides, words] = await Promise.all([readOverrideDocIfExists(ctx.workdir), readTranscriptWordsFromProd(ctx.workdir)]);
  const wordCount = words?.length ?? 0;

  return {
    workdir: ctx.workdir,
    videoPath: ctx.videoPath,
    aspect: ctx.aspect,
    probe: ctx.probe,
    overridesPath: join(ctx.workdir, "overrides.json"),
    hasTranscript: wordCount > 0,
    transcriptWordCount: wordCount,
    currentPlan: {
      focusCues: overrides.screenFocus ?? [],
      redactions: overrides.redactions,
      scenes: overrides.addedScenes ?? [],
      graphics: overrides.customGraphics ?? [],
      cuts: overrides.cuts,
      captionEditCount:
        Object.keys(overrides.captions).length + Object.keys(overrides.captionWordsHidden).length,
      captionsHidden: overrides.captionsHidden === true,
      ...(overrides.captionTheme ? { captionTheme: overrides.captionTheme } : {}),
      hasColorGrade: overrides.colorGrade !== undefined && overrides.colorGrade !== false,
      hasFrameStyle: overrides.frameStyle !== undefined,
    },
  };
}

export interface CompactTranscriptSegment {
  start: number;
  end: number;
  text: string;
}

function shouldBreakSegment(buf: readonly RawTranscriptWord[], next: RawTranscriptWord): boolean {
  if (buf.length === 0) return false;
  const gap = next.start - buf[buf.length - 1]!.end;
  const span = next.end - buf[0]!.start;
  return gap > 0.65 || span > 6.5 || buf.length >= 18;
}

function groupWordsIntoCompactSegments(words: readonly RawTranscriptWord[]): CompactTranscriptSegment[] {
  const segments: CompactTranscriptSegment[] = [];
  let buf: RawTranscriptWord[] = [];

  const flush = () => {
    if (buf.length === 0) return;
    segments.push({
      start: Number(buf[0]!.start.toFixed(2)),
      end: Number(buf[buf.length - 1]!.end.toFixed(2)),
      text: buf.map((w) => w.text.trim()).filter(Boolean).join(" "),
    });
    buf = [];
  };

  for (const w of words) {
    if (shouldBreakSegment(buf, w)) flush();
    buf.push(w);
    if (buf.length >= 4 && /[.!?]$/.test(w.text.trim())) flush();
  }
  flush();
  return segments;
}

export interface AgentTranscribeResult {
  workdir: string;
  wordCount: number;
  segments?: CompactTranscriptSegment[];
  words?: Array<{ srcStart: number; srcEnd: number; text: string }>;
}

export async function runAgentTranscribe(
  target: string,
  opts: {
    workdir?: string;
    aspect?: AgentAspect;
    transcript?: string;
    words?: boolean;
    fromSec?: number;
    toSec?: number;
    quietStdout?: boolean;
  } = {},
): Promise<AgentTranscribeResult> {
  const ctx = await resolveAgentTarget(target, opts);
  let rawWords = opts.transcript ? null : await readTranscriptWordsFromProd(ctx.workdir);

  if (!rawWords) {
    const origLog = console.log;
    if (opts.quietStdout) console.log = (...args: unknown[]) => console.error(...args);
    try {
      await produce(ctx.videoPath, {
        workdir: ctx.workRoot,
        aspect: ctx.aspect,
        produce: false,
        render: false,
        mezzanine: false,
        cleanup: "exact",
        captions: true,
        transcript: opts.transcript,
        zoom: false,
        jumpCuts: false,
      });
    } finally {
      if (opts.quietStdout) console.log = origLog;
    }
    rawWords = (await readTranscriptWordsFromProd(ctx.workdir)) ?? [];
  }

  const from = opts.fromSec ?? 0;
  const to = opts.toSec ?? Infinity;
  const filtered = rawWords.filter((w) => w.end >= from && w.start <= to);

  if (opts.words) {
    return {
      workdir: ctx.workdir,
      wordCount: filtered.length,
      words: filtered.map((w) => ({
        srcStart: Number(w.start.toFixed(3)),
        srcEnd: Number(w.end.toFixed(3)),
        text: w.text,
      })),
    };
  }

  return {
    workdir: ctx.workdir,
    wordCount: filtered.length,
    segments: groupWordsIntoCompactSegments(filtered),
  };
}

export interface AgentPlanApplyResult {
  workdir: string;
  overridesPath: string;
  addedFocusIds: string[];
  addedRedactionIds: string[];
  addedSceneIds: string[];
  addedGraphicIds: string[];
  addedCutCount: number;
  appliedCaptionEditCount: number;
  warnings: string[];
  totals: {
    focusCues: number;
    redactions: number;
    scenes: number;
    graphics: number;
    cuts: number;
  };
}

export async function runAgentPlan(
  target: string,
  plan: AgentEditPlanInput,
  opts: { workdir?: string; aspect?: AgentAspect } = {},
): Promise<AgentPlanApplyResult> {
  const ctx = await resolveAgentTarget(target, opts);
  const existing = await readOverrideDocIfExists(ctx.workdir);
  const applied = applyAgentEditPlan(existing, plan, { sourceDurationSec: ctx.probe.duration });
  const overridesPath = join(ctx.workdir, "overrides.json");
  await writeOverrideDoc(overridesPath, applied.doc, { refreshBackup: true });

  return {
    workdir: ctx.workdir,
    overridesPath,
    addedFocusIds: applied.addedFocusIds,
    addedRedactionIds: applied.addedRedactionIds,
    addedSceneIds: applied.addedSceneIds,
    addedGraphicIds: applied.addedGraphicIds,
    addedCutCount: applied.addedCutCount,
    appliedCaptionEditCount: applied.appliedCaptionEditCount,
    warnings: applied.warnings,
    totals: {
      focusCues: applied.doc.screenFocus?.length ?? 0,
      redactions: applied.doc.redactions.length,
      scenes: applied.doc.addedScenes?.length ?? 0,
      graphics: applied.doc.customGraphics?.length ?? 0,
      cuts: applied.doc.cuts.length,
    },
  };
}

export async function runAgentPlanClear(
  target: string,
  opts: { workdir?: string; aspect?: AgentAspect } = {},
): Promise<AgentPlanApplyResult> {
  return runAgentPlan(
    target,
    { mode: "replace", focusCues: [], redactions: [], scenes: [], graphics: [], cuts: [] },
    opts,
  );
}
