import { readFile, writeFile } from "node:fs/promises";
import {
  ChaptersFileSchema,
  CutReviewFileSchema,
  TimeMap,
  applyCutDecisions,
  formatYouTubeChapters,
  loadScreenPlan,
  mergeScreenPlanWithExisting,
  resolveRedactions,
  resolveScreenFocus,
  validateYouTubeChapters,
  type ResolvedRedaction,
  type ResolvedScreenFocus,
  type Segment,
} from "@clipyk/core";

export async function applyReviewedCuts(
  cutsPath: string | undefined,
  cutlist: Segment[],
  map: TimeMap,
): Promise<{ cutlist: Segment[]; map: TimeMap }> {
  if (!cutsPath) return { cutlist, map };
  const rawCuts = CutReviewFileSchema.parse(JSON.parse(await readFile(cutsPath, "utf8")));
  const reviewed = applyCutDecisions(cutlist, rawCuts.decisions);
  console.log(`▸ applied ${rawCuts.decisions.length} cut decision(s) from ${cutsPath}`);
  return { cutlist: reviewed, map: new TimeMap(reviewed) };
}

export async function applyScreenPlanAndChapters(args: {
  screenPlanPath: string | undefined;
  chaptersPath: string | undefined;
  outPath: string;
  map: TimeMap;
  resolvedScreenFocus: ResolvedScreenFocus[];
  resolvedRedactions: ResolvedRedaction[];
}): Promise<void> {
  if (args.screenPlanPath) {
    const plan = await loadScreenPlan(args.screenPlanPath);
    const merged = mergeScreenPlanWithExisting(plan, [], []);
    const resolvedFocus = resolveScreenFocus(merged.focus, args.map);
    const resolvedRed = resolveRedactions(merged.redactions, args.map);
    args.resolvedScreenFocus.push(...resolvedFocus);
    args.resolvedRedactions.push(...resolvedRed);
    console.log(
      `▸ screen plan loaded (${resolvedFocus.length} focus cue(s), ${resolvedRed.length} redaction(s))`,
    );
  }
  if (args.chaptersPath) {
    const chaptersDoc = ChaptersFileSchema.parse(
      JSON.parse(await readFile(args.chaptersPath, "utf8")),
    );
    const validation = validateYouTubeChapters(chaptersDoc.chapters);
    for (const w of validation.warnings) console.log(`  ⚠ chapters: ${w}`);
    const chaptersOut = `${args.outPath.replace(/\.[^.]+$/, "")}.chapters.txt`;
    await writeFile(chaptersOut, formatYouTubeChapters(chaptersDoc.chapters) + "\n", "utf8");
    console.log(`▸ chapters written → ${chaptersOut} (${chaptersDoc.chapters.length} chapters)`);
  }
}
