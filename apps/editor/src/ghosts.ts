import {
  applyOverrides,
  pass1SplitPoints,
  splitCues,
  type OverrideDoc,
  type SceneCue,
  type TimeMap,
} from "@ossclip/core/browser";

/**
 * Deleted cues, split-aware, at their override-applied timing.
 *
 * `oldClock`: the last render's clock, so ghosts are cut by the graphic pass's
 * points (`pass1SplitPoints`) and an inert split cuts none.
 */
export function ghostCues(
  cues: readonly SceneCue[],
  doc: OverrideDoc,
  toLive: (sec: number) => number = (sec) => sec,
  oldClock: TimeMap | null = null,
): SceneCue[] {
  const { cues: applied } = applyOverrides(cues, doc);
  const splitted = splitCues(applied, pass1SplitPoints(doc.splits, oldClock));
  return splitted
    .filter((c) => doc.scenes[c.id]?.hidden === true)
    .map((c) => ({ ...c, startSec: toLive(c.startSec), endSec: toLive(c.endSec) }));
}
