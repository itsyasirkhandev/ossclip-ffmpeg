import { readFile, rename, writeFile } from "node:fs/promises";
import type { OverrideDoc } from "@clipyk/core";

/**
 * Replace `overrides.json`, optionally refreshing `overrides.json.bak` first.
 */
export async function writeOverrideDoc(
  overridesPath: string,
  doc: OverrideDoc,
  opts: { refreshBackup: boolean },
): Promise<void> {
  if (opts.refreshBackup) {
    try {
      const raw = await readFile(overridesPath, "utf8");
      await writeFile(`${overridesPath}.bak`, raw);
    } catch {
      // Nothing on disk to back up (first cut ever applied here) — fine.
    }
  }
  const tmp = `${overridesPath}.tmp`;
  await writeFile(tmp, JSON.stringify(doc, null, 2));
  await rename(tmp, overridesPath);
}

/**
 * Why produce wrote `overrides.json` — the operands of its write gate, one
 * flag each. Only `cutChanged` spends the `.bak`; the rest name what else moved.
 */
export interface OverridesWriteReasons {
  cutChanged: boolean;
  captionKeysReanchored: boolean;
  hidesPruned: boolean;
  sceneKeysRemapped: boolean;
  splitSrcResolved: boolean;
  splitHalvesChanged: boolean;
  takeLooksMigrated: boolean;
  /** `reconcileSplitAnchors` wrote a split's idle anchor onto where it cut. */
  splitsReconciled: boolean;
}

/** What each non-cut reason did, in the order the gate lists them. */
const REASON_PHRASES: ReadonlyArray<[Exclude<keyof OverridesWriteReasons, "cutChanged">, string]> =
  [
    ["captionKeysReanchored", "caption edits re-anchored to source-time caption keys"],
    ["hidesPruned", "caption hides the cut already removed retired"],
    ["sceneKeysRemapped", "scene edits re-keyed to their anchors' new ids"],
    ["splitSrcResolved", "split source anchors recorded"],
    ["splitHalvesChanged", "take halves re-keyed to their splits"],
    ["takeLooksMigrated", "take looks moved onto source time"],
    ["splitsReconciled", "split anchors reconciled to where they cut"],
  ];

/**
 * What the run says about that write. Pure, and names every reason the gate fired on.
 */
export function overridesWriteLine(reasons: OverridesWriteReasons): string {
  const others = REASON_PHRASES.filter(([flag]) => reasons[flag]).map(([, phrase]) => phrase);
  if (reasons.cutChanged) {
    return (
      "▸ overrides.json re-anchored to the new cut and saved (previous copy kept as .bak)" +
      (others.length > 0 ? `; also ${others.join("; ")}` : "")
    );
  }
  return (
    `▸ overrides.json saved${others.length > 0 ? ` — ${others.join("; ")}` : ""} ` +
    "(overrides.json.bak left alone — it may be an older, pre-cut copy worth more than this one)"
  );
}
