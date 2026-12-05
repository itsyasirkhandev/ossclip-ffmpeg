export interface GainSegment {
  startSec: number;
  endSec: number;
  gain: number;
}

/**
 * The user gain at one output second — 1 outside every segment. Last match
 * wins, mirroring how later cues paint over earlier ones; windows come from
 * cues, which tile rather than overlap, so the rule is a tiebreak, not a
 * feature.
 */
export function gainAtSec(segments: readonly GainSegment[], sec: number): number {
  let g = 1;
  for (const s of segments) if (sec >= s.startSec && sec < s.endSec) g = s.gain;
  return g;
}
