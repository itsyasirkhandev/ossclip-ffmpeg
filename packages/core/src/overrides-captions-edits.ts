import type { CaptionLine, CaptionWord } from "./captions";
import type { CaptionRangeEdit } from "./overrides-scene-schema";
import { captionAnchorOf, type AppliedCaptionEdits } from "./overrides-captions-keys";

function retimeCaptionTokens(
  tokens: readonly string[],
  windowStart: number,
  windowEnd: number,
  srcStarts: readonly number[],
): CaptionWord[] {
  const weights = tokens.map((t) => t.length + 1);
  const total = weights.reduce((a, b) => a + b, 0);
  const out: CaptionWord[] = [];
  let cursor = windowStart;
  for (let i = 0; i < tokens.length; i++) {
    const share = ((windowEnd - windowStart) * weights[i]!) / total;
    const end = i === tokens.length - 1 ? windowEnd : cursor + share;
    out.push({ text: tokens[i]!, start: cursor, end, srcStart: srcStarts[i]! });
    cursor = end;
  }
  return out;
}

/**
 * Apply the free-text RANGE rewrites (`captionRangeEdits`) — the one layer
 * allowed to change word COUNT, which is why it exists at all: everything it
 * reshapes is the derived `CaptionLine[]`, never `transcript.words` (scene
 * anchors are raw indices into that array — splicing it is the forbidden
 * operation this whole edit family is built around).
 *
 * Same reporting shape as `applyCaptionEdits`; drop `key`s are the COMPOSITE
 * `${fromKey}..${toKey}` — the pair is the entry's identity, and either half
 * alone names only an endpoint. Each entry drops AT MOST ONCE (unlike the
 * per-word layers, where one key can be reported per extra claimant), which
 * is what lets `reconcileCaptionEdits` count applied entries by subtraction.
 *
 * Locating: `fromKey`'s first claimant across the flat word order (the
 * per-word first-claimant rule — ms-quantised keys CAN collide,
 * captions.ts:44-50), then a FORWARD walk to `toKey`; a missing endpoint, or
 * a `toKey` that only occurs before `fromKey`, is `found: null`. An entry
 * whose pair was already applied, or whose `fromKey` an earlier range edit's
 * run consumed, is `duplicate-anchor` — reachable only in a hand-edited doc,
 * since the reducer scrubs overlapping entries at creation, and reported
 * rather than guessed at like every other collision in this file.
 *
 * The whole-run stale guard: the run's live texts, NFC-normalized and
 * space-joined, must equal `was` byte for byte, or the WHOLE edit drops with
 * the joined text as `found` — never a partial rewrite of the words that
 * still match (a half-applied rewrite reads as garbage, and there is no
 * per-word truth to fall back on once the counts differ).
 *
 * Retiming across lines: the run may span several lines, and their `start`/
 * `end` WINDOWS are deliberately not re-packed — Sequence windows and
 * `buildCaptionLines`' breakpoint semantics stay exactly as produced.
 * Replacement tokens are distributed across the affected lines
 * proportionally to each line's share of the run's summed word duration,
 * rounded by largest remainder (deterministic — earlier line wins a tie) so
 * every token lands somewhere and the totals match. Within a line the stamps
 * follow `retimeCaptionTokens` above; a token count equal to the run's word
 * count skips all of it and keeps the measured per-word stamps AND srcStarts
 * verbatim (measured ASR boundaries beat interpolation — `retime`'s rule).
 * A line allotted zero tokens loses its run words, and if that empties it
 * the line is omitted (the `applyCaptionWordHides` rule — no zero-word
 * Sequence).
 *
 * srcStart minting for count-changed runs: linear across `[fromSrc, toSrc]`
 * (the endpoints' own source starts), endpoints re-minted verbatim — which
 * is what lets the user select a rewritten run again and edit it (its
 * endpoints still answer to the same pair). Strictly increasing whenever the
 * span is non-degenerate; when the span is too short for 1ms-distinct
 * quantised keys (`captionKeyFor` rounds to ms), later words SHARE quantised
 * keys — an accepted, documented duplicate-anchor case the existing
 * machinery reports if a per-word edit ever targets one.
 */
interface FlatWordRef {
  line: number;
  word: number;
  w: CaptionWord;
}

function flattenCaptionLines(lines: readonly CaptionLine[]): FlatWordRef[] {
  const flat: FlatWordRef[] = [];
  for (let li = 0; li < lines.length; li++) {
    for (let wi = 0; wi < lines[li]!.words.length; wi++) {
      flat.push({ line: li, word: wi, w: lines[li]!.words[wi]! });
    }
  }
  return flat;
}

function findRangeRun(
  flat: readonly FlatWordRef[],
  entry: CaptionRangeEdit,
  seenPairs: ReadonlySet<string>,
  consumed: ReadonlySet<string>,
  dropped: AppliedCaptionEdits["dropped"],
): { run: FlatWordRef[]; tokens: string[] } | null {
  const key = `${entry.fromKey}..${entry.toKey}`;
  const fromIdx = flat.findIndex((f) => captionAnchorOf(f.w) === entry.fromKey);
  if (seenPairs.has(key) || consumed.has(entry.fromKey)) {
    dropped.push({
      key,
      expected: entry.was,
      found: fromIdx === -1 ? null : flat[fromIdx]!.w.text,
      reason: "duplicate-anchor",
    });
    return null;
  }
  if (fromIdx === -1) {
    dropped.push({ key, expected: entry.was, found: null });
    return null;
  }
  const toOffset = flat.slice(fromIdx).findIndex((f) => captionAnchorOf(f.w) === entry.toKey);
  if (toOffset === -1) {
    dropped.push({ key, expected: entry.was, found: null });
    return null;
  }
  const run = flat.slice(fromIdx, fromIdx + toOffset + 1);
  const joined = run
    .map((f) => f.w.text)
    .join(" ")
    .normalize("NFC");
  const tokens = entry.text.trim().split(/\s+/).filter(Boolean);
  if (joined !== entry.was.normalize("NFC") || tokens.length === 0) {
    dropped.push({ key, expected: entry.was, found: joined });
    return null;
  }
  return { run, tokens };
}

function replaceEqualLengthRun(
  lines: readonly CaptionLine[],
  run: readonly FlatWordRef[],
  tokens: readonly string[],
): CaptionLine[] {
  const replaced = new Map(run.map((f, i) => [`${f.line}:${f.word}`, tokens[i]!]));
  return lines.map((line, li) => ({
    ...line,
    words: line.words.map((w, wi) => {
      const text = replaced.get(`${li}:${wi}`);
      return text === undefined ? w : { ...w, text };
    }),
  }));
}

function distributeTokensByDuration(shares: readonly number[], tokenCount: number): number[] {
  const totalShare = shares.reduce((a, b) => a + b, 0);
  const weights = totalShare > 0 ? shares : shares.map(() => 1);
  const weightTotal = totalShare > 0 ? totalShare : shares.length;
  const quotas = weights.map((s) => (tokenCount * s) / weightTotal);
  const counts = quotas.map((q) => Math.floor(q));
  let leftover = tokenCount - counts.reduce((a, b) => a + b, 0);
  const byRemainder = quotas
    .map((q, i) => ({ i, rem: q - Math.floor(q) }))
    .toSorted((a, b) => b.rem - a.rem || a.i - b.i);
  for (let k = 0; leftover > 0; k = (k + 1) % byRemainder.length) {
    counts[byRemainder[k]!.i]!++;
    leftover--;
  }
  return counts;
}

function replaceVariableLengthRun(
  lines: readonly CaptionLine[],
  run: readonly FlatWordRef[],
  tokens: readonly string[],
): CaptionLine[] {
  const lineOrder: number[] = [];
  const runByLine = new Map<number, { first: number; last: number; words: CaptionWord[] }>();
  for (const f of run) {
    const seg = runByLine.get(f.line);
    if (seg) {
      seg.last = f.word;
      seg.words.push(f.w);
    } else {
      lineOrder.push(f.line);
      runByLine.set(f.line, { first: f.word, last: f.word, words: [f.w] });
    }
  }
  const shares = lineOrder.map((li) =>
    runByLine.get(li)!.words.reduce((a, w) => a + (w.end - w.start), 0),
  );
  const counts = distributeTokensByDuration(shares, tokens.length);
  const fromSrc = run[0]!.w.srcStart;
  const toSrc = run[run.length - 1]!.w.srcStart;
  const srcStarts = tokens.map((_, j) =>
    tokens.length === 1 ? fromSrc : fromSrc + ((toSrc - fromSrc) * j) / (tokens.length - 1),
  );

  let tokenCursor = 0;
  const next: CaptionLine[] = [];
  for (let li = 0; li < lines.length; li++) {
    const line = lines[li]!;
    const seg = runByLine.get(li);
    if (!seg) {
      next.push(line);
      continue;
    }
    const n = counts[lineOrder.indexOf(li)]!;
    const lineTokens = tokens.slice(tokenCursor, tokenCursor + n);
    const lineSrcs = srcStarts.slice(tokenCursor, tokenCursor + n);
    tokenCursor += n;
    const minted =
      n === 0
        ? []
        : retimeCaptionTokens(
            lineTokens,
            seg.words[0]!.start,
            seg.words[seg.words.length - 1]!.end,
            lineSrcs,
          );
    const words = [...line.words.slice(0, seg.first), ...minted, ...line.words.slice(seg.last + 1)];
    if (words.length > 0) next.push({ ...line, words });
  }
  return next;
}

export function applyCaptionRangeEdits(
  lines: readonly CaptionLine[],
  rangeEdits: readonly CaptionRangeEdit[],
): AppliedCaptionEdits {
  const dropped: AppliedCaptionEdits["dropped"] = [];
  if (rangeEdits.length === 0) return { lines: [...lines], dropped };

  let out: CaptionLine[] = [...lines];
  const seenPairs = new Set<string>();
  const consumed = new Set<string>();

  for (const entry of rangeEdits) {
    const resolved = findRangeRun(flattenCaptionLines(out), entry, seenPairs, consumed, dropped);
    if (!resolved) continue;
    const { run, tokens } = resolved;
    seenPairs.add(`${entry.fromKey}..${entry.toKey}`);
    for (const f of run) {
      const a = captionAnchorOf(f.w);
      if (a !== null) consumed.add(a);
    }
    out =
      tokens.length === run.length
        ? replaceEqualLengthRun(out, run, tokens)
        : replaceVariableLengthRun(out, run, tokens);
  }
  return { lines: out, dropped };
}

/**
 * Drop hidden caption words (the `captionWordsHidden` layer). Same reporting
 * shape as `applyCaptionEdits` — callers must surface `dropped` for the same
 * reason: a hide that silently fails looks like the editor forgot it.
 *
 * Runs on the DERIVED `CaptionLine[]`, never on `transcript.words` — scene
 * anchors are raw word INDICES into the transcript, so splicing a word out of
 * it would shift every later anchor onto the wrong word: the forbidden
 * operation this whole layer exists to avoid. The transcript stays intact;
 * only the rendered caption stream loses the word.
 *
 * Line WINDOWS are recomputed here, deliberately: `buildCaptionLines` derives
 * `start` from the first word and `end` from the last word plus a hold (its
 * hold/breakpoint clamp loop, then `enforceLineDwell`), so hiding a boundary
 * word would otherwise leave the
 * line lingering on screen over silence — up for the hidden first word's
 * duration, or held past the hidden last word's end. A hidden FIRST word moves
 * `start` to the first survivor; a hidden LAST word re-bases the packer's hold
 * delta onto whichever word is now last (clamped so the line never ends before
 * its own last word); middle hides leave the window alone. A line whose words
 * are ALL hidden is omitted entirely, so the downstream CaptionTrack emits no
 * Sequence for it.
 *
 * `was` is the LIVE (post-retype) text at hide time — hides apply AFTER
 * retypes (`applyCaptionLayers` below) — so un-retyping a word under a hide
 * stales the hide, and it is REPORTED rather than guessed at. Same
 * first-claimant rule as `applyCaptionEdits`: ms-quantised keys CAN collide
 * (`captions.ts:44-50` manufactures duplicates by design), and one hide must
 * remove one word, not every word sharing its instant.
 */
function keepWordOrHide(
  w: CaptionWord,
  hides: Record<string, { was: string }>,
  seen: Set<string>,
  dropped: AppliedCaptionEdits["dropped"],
): boolean {
  const key = captionAnchorOf(w);
  const hide = key === null ? undefined : hides[key];
  if (key === null || !hide) return true;
  if (seen.has(key)) {
    dropped.push({ key, expected: hide.was, found: w.text, reason: "duplicate-anchor" });
    return true;
  }
  seen.add(key);
  if (w.text !== hide.was) {
    dropped.push({ key, expected: hide.was, found: w.text });
    return true;
  }
  return false;
}

function rebuildLineAfterHides(line: CaptionLine, kept: CaptionWord[]): CaptionLine | null {
  if (kept.length === line.words.length) return line;
  if (kept.length === 0) return null;
  const lastOriginal = line.words[line.words.length - 1]!;
  const firstKept = kept[0]!;
  const lastKept = kept[kept.length - 1]!;
  const start = firstKept === line.words[0] ? line.start : firstKept.start;
  const end =
    lastKept === lastOriginal
      ? line.end
      : Math.max(lastKept.end, lastKept.end + (line.end - lastOriginal.end));
  return { ...line, words: kept, start, end };
}

export function applyCaptionWordHides(
  lines: readonly CaptionLine[],
  hides: Record<string, { was: string }>,
): AppliedCaptionEdits {
  const dropped: AppliedCaptionEdits["dropped"] = [];
  if (Object.keys(hides).length === 0) return { lines: [...lines], dropped };

  const seen = new Set<string>();
  const out: CaptionLine[] = [];
  for (const line of lines) {
    const kept = line.words.filter((w) => keepWordOrHide(w, hides, seen, dropped));
    const rebuilt = rebuildLineAfterHides(line, kept);
    if (rebuilt) out.push(rebuilt);
  }
  for (const [key, hide] of Object.entries(hides)) {
    if (!seen.has(key)) dropped.push({ key, expected: hide.was, found: null });
  }
  return { lines: out, dropped };
}
