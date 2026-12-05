import type { CaptionLine, CaptionWord } from "./captions";
import type { CaptionEdit } from "./overrides-scene-schema";

/**
 * A caption edit's key: the word's source start, quantised to milliseconds
 * (§137). Positional indices were the original design and a user cut breaks
 * them — removing one word shifts every later index, so the `was` guard below
 * fires on every edit and the user's retypes vanish into the report nobody
 * printed. Source time is the one property of a word that a re-cut cannot
 * move.
 *
 * THROWS on a non-finite `srcStart` rather than minting `wNaN`. The type
 * promises a number and `captions.ts:33-39` says outright that the promise is
 * a lie at the render-props boundary — the editor loads that file as an
 * unvalidated cast, so a pre-§137 workdir yields words with the field absent.
 * `w${Math.round(NaN * 1000)}` is `"wNaN"` for EVERY word: one shared anchor
 * for a whole video, under which a single stored edit would rewrite every word
 * in it. That is the failure this whole change exists to prevent, arriving
 * silently. Parse, never coerce — and a loud throw is the parse here, since a
 * missing anchor has no honest fallback. `backfillSrcStart` (Task 6's load
 * path) is what keeps legacy files from reaching this.
 */
export function captionKeyFor(srcStart: number): string {
  if (!Number.isFinite(srcStart)) {
    throw new Error(
      `captionKeyFor: caption words need a finite srcStart (§137), got ${String(srcStart)} — ` +
        `run backfillSrcStart on lines read from a pre-§137 render-props.json`,
    );
  }
  return `w${Math.round(srcStart * 1000)}`;
}

/** A pre-§137 key: a bare non-negative integer, i.e. a caption-word position. */
export function isLegacyCaptionKey(key: string): boolean {
  return /^\d+$/.test(key);
}

/**
 * The anchor a word carries, or null when it carries none.
 *
 * `captionKeyFor` THROWS on a non-finite `srcStart` and should: reaching it
 * with one is a programmer error. A word that simply has no `srcStart` is a
 * DATA condition, not a programmer error — the render-props boundary is an
 * unvalidated cast (`captions.ts:33-39`), so a pre-§137 workdir loads with the
 * field absent on every word (the editor's own e2e fixture is exactly that,
 * preserved on purpose). The editor calls `applyCaptionEdits` inside a
 * render-time `useMemo` with no error boundary above it, so a throw down there
 * white-screens the whole editor over a file that merely predates the field
 * (§137 review). Distinguishing the two here keeps the parse loud where it
 * means something and turns the boundary case into "this word can carry no
 * edit" — the edits that then find no home are REPORTED (`found: null` /
 * `unresolved`), which is the honest answer. `backfillSrcStart` on the load
 * path is what makes these words anchorable again.
 *
 * PUBLIC since §137 Task 5, deliberately: the editor needs the same verdict
 * before it writes an edit, and a second copy of "is this word anchorable"
 * living in `apps/editor` is how the two would drift apart. Every caller that
 * holds a word it did not itself construct should come through here rather
 * than calling `captionKeyFor` — a `useEdits` retype runs in a React event
 * handler with no error boundary above it, so a throw there is a crash on any
 * pre-§137 workdir, not a caught parse failure.
 */
export function captionAnchorOf(word: CaptionWord | undefined): string | null {
  if (!word || !Number.isFinite(word.srcStart)) return null;
  return captionKeyFor(word.srcStart);
}

/**
 * How far either side of the stored index the migration will look for `was`
 * (§137).
 *
 * A JUDGEMENT, not a measurement — stated because this is the constant that
 * decides how much of a user's saved work the one-shot upgrade recovers, and
 * it shipped with a *what* comment and no *why* (final review, Important 2).
 * The trade runs in both directions at once: every extra word the scan
 * considers is another chance that a common word (`the`, `it`) matches by
 * coincidence, and the ambiguity rule below turns a coincidence into a
 * REFUSAL. So widening this recovers more far-drifted edits and refuses more
 * near ones; it is not a free "more is better" dial. Eight words is on the
 * order of two or three seconds of speech — comfortably past the field case (a
 * 0.6s trim moved every stored index by one) while still short enough that the
 * window usually holds a given word once.
 *
 * The bound is affordable only because being past it is no longer a LOSS. Such
 * an edit is reported `out-of-range` — the word is still on screen, merely too
 * far from where the edit was stored to be sure it is the same one — and both
 * migration callers carry it through into the doc they keep, so a later run
 * against a different cut can still place it. Deleting it was the final
 * review's Critical 1.
 *
 * THE TWO MIGRATION PATHS SEE DIFFERENT DRIFT, which is what makes the value
 * user-visible rather than internal. The editor migrates against the LAST
 * run's `render-props.json`, and its live preview deliberately never applies
 * `doc.cuts` (`App.tsx`) — so the positions the doc stored and the positions
 * it resolves against are the same ones: drift 0, every legacy edit exact-hits
 * and shows as applied. `produce` migrates against lines built AFTER the
 * user's new cut, so its drift is the number of caption words that cut
 * removed. A cut removing more than this many words therefore shows every
 * retype in the preview and reports them `out-of-range` in the render. Closing
 * that gap would mean re-implementing the EDL in the browser, which is the one
 * thing `App.tsx`'s live memo exists to avoid, so the divergence is STATED
 * rather than fixed — and `out-of-range` plus the write-back's preservation
 * rule is what keeps it a message instead of vanished work.
 *
 * Exported so the report lines can name the bound they hit, and so the
 * boundary tests are written against the constant rather than against `8`.
 */
export const MIGRATION_SEARCH_RADIUS = 8;

/**
 * WHY an edit could not be migrated. Reported rather than folded into one
 * message (§137 Task 6 review, Minor 7): each cause needs something different
 * from the user, and blaming the cut for all of them sends someone looking for
 * a word that is still sitting on screen.
 *  - `not-found`: no word here says `was` any more — a cut removed it, or a
 *    re-plan rewrote it.
 *  - `out-of-range`: a word here DOES say `was`, but only past
 *    `MIGRATION_SEARCH_RADIUS` from the stored index. Split out of
 *    `not-found` (final review, Important 2): the two are the same silence to
 *    the code and opposite advice to the user — one word is gone, the other is
 *    sitting on screen untouched, and telling that user "the cut removed it"
 *    sends them to redo work they can still see.
 *  - `ambiguous`: several words nearby say `was` and the search cannot tell
 *    which one the user meant.
 *  - `unanchorable`: the word IS here, but carries no source time to key on —
 *    a render-props.json with no usable `spans` to backfill from.
 *  - `collision`: two legacy edits resolved to the same word; neither can be
 *    trusted over the other.
 *  - `superseded`: a legacy edit resolved onto a word an already-source-keyed
 *    edit holds. The CURRENT-format edit wins and is kept; this is the older
 *    duplicate being retired, not a loss of the live edit.
 */
export type CaptionMigrationReason =
  | "not-found"
  | "out-of-range"
  | "ambiguous"
  | "unanchorable"
  | "collision"
  | "superseded";

export interface CaptionKeyMigration {
  edits: Record<string, CaptionEdit>;
  /**
   * Edits the migration would not commit — reported, never guessed at. Keyed
   * by their ORIGINAL doc key, which is the only name the user's file knows
   * them by, and carrying WHY (see `CaptionMigrationReason`).
   */
  unresolved: Array<{ key: string; was: string; reason: CaptionMigrationReason }>;
}

/**
 * An answer from `resolveCaptionAnchor`: an anchor, or why there is none.
 * `collision`/`superseded` are excluded because they are not properties of one
 * edit at all — they need the other claims to be visible first.
 */
type AnchorClaim =
  | { to: string }
  | { to: null; reason: Exclude<CaptionMigrationReason, "collision" | "superseded"> };

/**
 * Where one stored edit wants to land, or why it cannot land anywhere.
 *
 * Split out of `migrateCaptionKeys` so every edit can be resolved BEFORE any
 * of them is written: a collision is only visible once both claims exist, and
 * a function that writes as it goes cannot see the second claim coming.
 */
function findNearbyTextMatches(words: readonly CaptionWord[], at: number, text: string): number[] {
  const matches: number[] = [];
  for (let d = 1; d <= MIGRATION_SEARCH_RADIUS; d++) {
    if (words[at - d]?.text === text) matches.push(at - d);
    if (words[at + d]?.text === text) matches.push(at + d);
  }
  return matches;
}

function resolveCaptionAnchor(
  key: string,
  edit: CaptionEdit,
  words: readonly CaptionWord[],
): AnchorClaim {
  if (!isLegacyCaptionKey(key)) return { to: key };
  const at = Number(key);
  if (words[at]?.text === edit.was) return anchorOrUnanchorable(words[at]);
  const matches = findNearbyTextMatches(words, at, edit.was);
  if (matches.length === 0) {
    const elsewhere = words.some((w) => w.text === edit.was);
    return { to: null, reason: elsewhere ? "out-of-range" : "not-found" };
  }
  if (matches.length > 1) return { to: null, reason: "ambiguous" };
  return anchorOrUnanchorable(words[matches[0]!]);
}

/** The word was FOUND; whether it can be keyed on is a separate question. */
function anchorOrUnanchorable(word: CaptionWord | undefined): AnchorClaim {
  const anchor = captionAnchorOf(word);
  return anchor === null ? { to: null, reason: "unanchorable" } : { to: anchor };
}

/**
 * Upgrade pre-§137 positional keys to source-time keys.
 *
 * Position first, and an exact position hit WINS OUTRIGHT — it is not a
 * guess. The stored index is the position the editor recorded when the user
 * made the edit, and `was` matching the word now sitting there is that record
 * confirming itself: two independent facts agreeing. The same word appearing
 * elsewhere nearby weakens neither, so the ambiguity rule below deliberately
 * does NOT gate this branch (ruling on the §137 plan, task 2: folding the
 * exact hit into the candidate scan makes a confirmed record lose to an
 * unrelated coincidence, and a doc that never drifted at all would stop
 * migrating because the user happened to edit a repeated word — that breaks
 * "every existing overrides.json keeps working" for a case where we have the
 * answer).
 *
 * When the word at that position is NOT the edit's `was`, the position has
 * been PROVEN wrong (a cut removed words before it), so search outward for
 * the `was`: that recovers the field case rather than discarding work the
 * user already did. Ambiguity gates that search alone — two candidates a
 * search genuinely cannot tell apart are reported instead, because a wrong
 * anchor silently rewrites the wrong word, which is worse than an edit the
 * user has to redo.
 *
 * TWO LEGACY EDITS RESOLVING TO THE SAME WORD are that same ambiguity one
 * level up, and both go to `unresolved` — the output is a Record, so writing as
 * we went would have the second edit silently overwrite the first and report
 * nothing, which is the very bug this task was opened for. It is not a corner
 * case:
 *  - an outward search can land on the word another edit exact-hit (`the cat
 *    sat on a mat`, edits at "0" and "5", both `was: "the"`);
 *  - two words can share a `srcStart` outright — `backfillSrcStart`
 *    (`captions.ts:44-50`) maps seam preimages and cut-clamped words onto the
 *    same source instant BY DESIGN, so duplicate keys are manufactured, not
 *    float trivia.
 * Neither edit is guessed at, both are named, and the user can re-apply the
 * one they meant.
 *
 * A LEGACY EDIT COLLIDING WITH AN ALREADY-SOURCE-KEYED ONE is NOT that case,
 * and refusing both was a real bug (§137 Task 6 review, Important 3): a doc
 * holding both key spaces at once — `{"0": …, "w6000": …}` over one word — is
 * the normal shape of any project edited before and after this change, and
 * treating it as an unbreakable tie DELETED the newer, current-format edit
 * whose anchor was never in doubt. The source-keyed edit WINS: it is the one
 * the editor wrote most recently, it names its word directly rather than by a
 * position something may have shifted, and it is the format everything else
 * reads. Only the legacy claim is retired, reported as `superseded`. (There
 * can be at most one source-keyed claimant per anchor: such a claim resolves
 * to its own key, and a Record cannot hold one key twice.)
 */
interface ResolvedCaptionClaim {
  key: string;
  edit: CaptionEdit;
  legacy: boolean;
  claim: AnchorClaim;
}

function groupClaimantsByTarget(
  claims: readonly ResolvedCaptionClaim[],
): Map<string, ResolvedCaptionClaim[]> {
  const claimants = new Map<string, ResolvedCaptionClaim[]>();
  for (const c of claims) {
    if (c.claim.to === null) continue;
    const rivals = claimants.get(c.claim.to);
    if (rivals) rivals.push(c);
    else claimants.set(c.claim.to, [c]);
  }
  return claimants;
}

function placeOrReportClaim(
  c: ResolvedCaptionClaim,
  claimants: ReadonlyMap<string, ResolvedCaptionClaim[]>,
  out: Record<string, CaptionEdit>,
  unresolved: CaptionKeyMigration["unresolved"],
): void {
  if (c.claim.to === null) {
    unresolved.push({ key: c.key, was: c.edit.was, reason: c.claim.reason });
    return;
  }
  const rivals = claimants.get(c.claim.to)!;
  const winner = rivals.length === 1 ? rivals[0]! : rivals.find((r) => !r.legacy);
  if (winner === c) {
    out[c.claim.to] = c.edit;
    return;
  }
  unresolved.push({
    key: c.key,
    was: c.edit.was,
    reason: winner === undefined ? "collision" : "superseded",
  });
}

export function migrateCaptionKeys(
  edits: Record<string, CaptionEdit>,
  lines: readonly CaptionLine[],
): CaptionKeyMigration {
  const words = lines.flatMap((l) => l.words);
  const out: Record<string, CaptionEdit> = {};
  const unresolved: CaptionKeyMigration["unresolved"] = [];
  const claims: ResolvedCaptionClaim[] = Object.entries(edits).map(([key, edit]) => ({
    key,
    edit,
    legacy: isLegacyCaptionKey(key),
    claim: resolveCaptionAnchor(key, edit, words),
  }));
  const claimants = groupClaimantsByTarget(claims);
  for (const c of claims) placeOrReportClaim(c, claimants, out, unresolved);
  return { edits: out, unresolved };
}

/**
 * The caption map to KEEP after a migration: everything it placed, plus every
 * edit it would not place, left exactly as the user's file holds it.
 *
 * `migration.edits` alone is what both callers wrote back at first, and it is
 * a DELETE (final review, Critical 1): an edit produce cannot anchor this run
 * may well be anchorable the next one — a different cut, re-planned lines, or
 * simply a `MIGRATION_SEARCH_RADIUS` the drift no longer exceeds — and
 * dropping it forecloses that, permanently, on a run the user only asked to
 * render. Nobody asked for a delete. An unresolved key left in the doc costs
 * nothing: it addresses no word, so it applies to nothing, and it is reported
 * by name on every run. That was the pre-§137 status quo for a stale key and
 * it is the right one.
 *
 * `superseded` is the ONE retirement, and it is not a loss: a newer
 * source-keyed edit already covers that word (see `migrateCaptionKeys`), so
 * keeping the older legacy duplicate would re-report the same collision on
 * every run forever with nothing the user could do about it.
 *
 * Preserved keys cannot collide with placed ones — a preserved key is legacy
 * (`/^\d+$/`, since a source key always resolves to itself and wins its
 * anchor) and a placed key is always `w<ms>`. `before` must have been through
 * `OverrideDocSchema`, for the `"__proto__"` reason `migrateCaptionKeys`
 * states.
 */
export function captionEditsToKeep(
  before: Record<string, CaptionEdit>,
  migration: CaptionKeyMigration,
): Record<string, CaptionEdit> {
  const out: Record<string, CaptionEdit> = { ...migration.edits };
  for (const u of migration.unresolved) {
    if (u.reason === "superseded") continue;
    const edit = before[u.key];
    // Unreachable — `unresolved` is built from `before`'s own entries — but
    // this is user data on its way back to disk, and a lookup that came back
    // undefined must not be written into a map typed as `CaptionEdit`.
    if (edit !== undefined) out[u.key] = edit;
  }
  return out;
}

export interface AppliedCaptionEdits {
  lines: CaptionLine[];
  /**
   * Edits that did not apply. `found: null` means no word carries that source
   * anchor any more (a cut removed it); a string means the word is there but
   * says something else (a re-plan changed it).
   *
   * `reason` is present ONLY for the third case — a SECOND word carrying an
   * anchor an earlier word already claimed, which is not a stale edit at all
   * (the edit may well have applied, to the first word). Written only when it
   * has something to say, the same rule the override doc's own optional keys
   * follow; absent means the ordinary stale report `found` already
   * distinguishes. A key can therefore appear in this array more than once.
   */
  dropped: Array<{
    key: string;
    expected: string;
    found: string | null;
    reason?: "duplicate-anchor";
  }>;
}

/**
 * Apply retyped caption words. Text only, never timing — the stamps drive the
 * kinetic highlight and the 1:1 constraint is what keeps scene anchors and
 * §21's copy/caption agreement intact.
 *
 * Keyed by source time since §137, so a user cut earlier in the video no
 * longer shifts every later edit onto the wrong word. An edit that does not
 * apply is REPORTED — callers must surface `dropped`; the editor discarding it
 * is what made this failure invisible in the field case.
 *
 * AT MOST ONE WORD per edit — the first carrying the key, and the guard's
 * verdict on that word is final. Keys are millisecond-quantised, so two words
 * CAN share one (`captions.ts:44-50`: backfilled seam preimages and
 * cut-clamped words land on the same source instant by design, and rounding
 * closes sub-millisecond gaps besides). A plain `.map()` rewrites every word
 * that matches — fanning one retype out onto a word the user never touched,
 * which is exactly the "wrong anchor silently rewrites the wrong word" the
 * migration's ambiguity rule refuses to commit, and a breach of the 1:1
 * in-place retype contract above. Later claimants are reported with
 * `reason: "duplicate-anchor"` and left alone rather than edited.
 */
export function applyCaptionEdits(
  lines: readonly CaptionLine[],
  edits: Record<string, CaptionEdit>,
): AppliedCaptionEdits {
  const dropped: AppliedCaptionEdits["dropped"] = [];
  if (Object.keys(edits).length === 0) return { lines: [...lines], dropped };

  const seen = new Set<string>();
  const out = lines.map((line) => ({
    ...line,
    words: line.words.map((w) => {
      // No anchor, no edit — a pre-§137 word cannot be addressed, and this is
      // the boundary that must not throw (see `captionAnchorOf`). The stored
      // edits then fall out of the sweep below as `found: null`.
      const key = captionAnchorOf(w);
      if (key === null) return w;
      const edit = edits[key];
      if (!edit) return w;
      // An earlier word already answered for this anchor — whichever way it
      // answered. Applying here too would fan one retype onto a second word;
      // re-running the guard here would let an edit be applied AND reported
      // dropped for the same key.
      if (seen.has(key)) {
        dropped.push({ key, expected: edit.was, found: w.text, reason: "duplicate-anchor" });
        return w;
      }
      seen.add(key);
      if (w.text !== edit.was) {
        dropped.push({ key, expected: edit.was, found: w.text });
        return w;
      }
      return { ...w, text: edit.text };
    }),
  }));

  // An anchor no word carries any more — the cut removed the word the user
  // edited. Silence here is exactly the field case, so say it.
  for (const [key, edit] of Object.entries(edits)) {
    if (!seen.has(key)) dropped.push({ key, expected: edit.was, found: null });
  }
  return { lines: out, dropped };
}

/**
 * Re-time replacement tokens over ONE line's stretch of a rewritten run —
 * `repair.ts`'s `retime` model (producer/repair.ts:137-154), restated here
 * for CaptionWords: stamps distributed across the window weighted by token
 * length + 1, strictly increasing, the last token's `end` pinned to the
 * window end so the run never leaks past the span it replaced. The measured
 * window edges (first run word's start, last run word's end) are kept;
 * only the interior boundaries are interpolated — interpolated boundaries
 * are a guess, and `retime`'s comment is explicit that a guess must never
 * displace a measurement, which is why the equal-count fast path in
 * `applyCaptionRangeEdits` below bypasses this entirely.
 */
