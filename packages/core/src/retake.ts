import type { Analysis, Span, Transcript } from "./schema";
import {
  buildInstances,
  HALLUCINATION_SILENCE_FRAC,
  matchScore,
  PREFIX_RESTART_SIL_WINDOW,
  prefixSimilarity,
  rawSimilarity,
  RETAKE_MIN_TOKENS,
  RETAKE_SIM_THRESHOLD,
  RESTART_PREFIX_CONFIDENCE,
  RESTART_SPLIT_MIN_SIL,
  silenceOverlap,
  TOKEN_FUZZ_MAX_DIST,
  TOKEN_FUZZ_MIN_LEN,
  tokensEqual,
  type Instance,
  type RetakeCut,
  type RetakeGroup,
  type RetakeHallucination,
  type RetakeInstance,
  type RetakeUndecided,
  type SentenceInstance,
} from "./retake-segment";

export {
  HALLUCINATION_SILENCE_FRAC,
  PREFIX_RESTART_SIL_WINDOW,
  RETAKE_MIN_TOKENS,
  RETAKE_SIM_THRESHOLD,
  RESTART_PREFIX_CONFIDENCE,
  RESTART_SPLIT_MIN_SIL,
  TOKEN_FUZZ_MAX_DIST,
  TOKEN_FUZZ_MIN_LEN,
  type RetakeCut,
  type RetakeGroup,
  type RetakeHallucination,
  type RetakeInstance,
  type RetakeUndecided,
};

function toPublic(i: Instance): RetakeInstance {
  return { startWord: i.startWord, endWord: i.endWord, startSec: i.startSec, endSec: i.endSec };
}

function classifyAgainstKept(
  inst: Instance,
  kept: Instance,
  cuts: RetakeCut[],
  undecided: RetakeUndecided[],
): void {
  const sim = matchScore(inst, kept);
  if (sim === null) {
    undecided.push({
      ...toPublic(inst),
      silenceFrac: inst.silenceFrac,
      similarity: rawSimilarity(inst, kept),
      reason: "below-threshold",
    });
    return;
  }
  const abandoned = inst.finalFragment || kept.startWord > inst.endWord;
  if (abandoned) {
    cuts.push({ ...toPublic(inst), similarity: sim });
  } else {
    undecided.push({
      ...toPublic(inst),
      silenceFrac: inst.silenceFrac,
      similarity: sim,
      reason: "clause-boundary",
    });
  }
}

function buildGroup(
  chain: readonly Instance[],
  hallucinated: readonly Instance[],
  survivorBar: number = RESTART_SPLIT_MIN_SIL,
): RetakeGroup {
  const completes = chain.filter((i) => i.complete);
  const lastComplete = completes[completes.length - 1];
  const kept = lastComplete && lastComplete.silenceFrac <= survivorBar ? lastComplete : undefined;
  const hallu: RetakeHallucination[] = hallucinated.map((i) => ({
    ...toPublic(i),
    silenceFrac: i.silenceFrac,
  }));
  if (!kept) {
    const undecided: RetakeUndecided[] = chain.map((i) => ({
      ...toPublic(i),
      silenceFrac: i.silenceFrac,
    }));
    return { kept: null, cuts: [], hallucinated: hallu, undecided };
  }
  const cuts: RetakeCut[] = [];
  const undecided: RetakeUndecided[] = [];
  for (const inst of chain) {
    if (inst !== kept) classifyAgainstKept(inst, kept, cuts, undecided);
  }
  return { kept: toPublic(kept), cuts, hallucinated: hallu, undecided };
}

function groupMembers(g: RetakeGroup): RetakeInstance[] {
  return [g.kept, ...g.cuts, ...g.hallucinated, ...g.undecided].filter(
    (m): m is RetakeInstance => m !== null,
  );
}

function hasClaimedOverlap(
  members: readonly RetakeInstance[],
  claimed: ReadonlySet<number>,
): boolean {
  for (const m of members) {
    for (let w = m.startWord; w <= m.endWord; w++) {
      if (claimed.has(w)) return true;
    }
  }
  return false;
}

function claimMembers(members: readonly RetakeInstance[], claimed: Set<number>): void {
  for (const m of members) {
    for (let w = m.startWord; w <= m.endWord; w++) claimed.add(w);
  }
}

function appendSentencePassGroups(
  groups: RetakeGroup[],
  sentences: readonly SentenceInstance[],
  claimed: Set<number>,
): void {
  const splitByStartWord = new Map(sentences.map((s) => [s.startWord, s.wasSplit]));
  for (const g of chainGroups(sentences, HALLUCINATION_SILENCE_FRAC)) {
    const members = groupMembers(g);
    if (!members.some((m) => splitByStartWord.get(m.startWord))) continue;
    if (hasClaimedOverlap(members, claimed)) continue;
    groups.push(g);
    claimMembers(members, claimed);
  }
}

function isExactPrefixRestart(
  a: SentenceInstance,
  b: SentenceInstance,
  silences: readonly Span[],
): boolean {
  if (a.hallucinated || b.hallucinated) return false;
  if (a.tokens.length < RETAKE_MIN_TOKENS || a.tokens.length >= b.tokens.length) return false;
  if (!a.tokens.every((tok, j) => tokensEqual(tok, b.tokens[j]!))) return false;
  const windowEnd = b.startSec + PREFIX_RESTART_SIL_WINDOW;
  return silences.some((s) => silenceOverlap([s], a.endSec, windowEnd) >= RESTART_SPLIT_MIN_SIL);
}

function appendExactPrefixGroups(
  groups: RetakeGroup[],
  sentences: readonly SentenceInstance[],
  silences: readonly Span[],
  claimed: Set<number>,
): void {
  const live = sentences.filter((s) => s.tokens.length > 0);
  for (let k = 0; k + 1 < live.length; k++) {
    const a = live[k]!;
    const b = live[k + 1]!;
    if (!isExactPrefixRestart(a, b, silences)) continue;
    if (hasClaimedOverlap([a, b], claimed)) continue;
    groups.push({
      kept: toPublic(b),
      cuts: [{ ...toPublic(a), similarity: prefixSimilarity(a.tokens, b.tokens) }],
      hallucinated: [],
      undecided: [],
      rule: "exact-prefix",
    });
    claimMembers([a, b], claimed);
  }
}

function firstWordOfGroup(g: RetakeGroup): number {
  return Math.min(...groupMembers(g).map((m) => m.startWord));
}

export function findRetakeGroups(
  transcript: Transcript,
  analysis: Pick<Analysis, "silences" | "fillers">,
  opts: { transparentMarker?: string } = {},
): RetakeGroup[] {
  const { fragments, sentences } = buildInstances(transcript, analysis, opts.transparentMarker);
  const groups = chainGroups(fragments);
  const claimed = new Set<number>();
  for (const g of groups) claimMembers(groupMembers(g), claimed);

  appendSentencePassGroups(groups, sentences, claimed);
  appendExactPrefixGroups(groups, sentences, analysis.silences, claimed);

  groups.sort((a, b) => firstWordOfGroup(a) - firstWordOfGroup(b));
  return groups;
}

interface ChainState {
  anchor: Instance | null;
  chain: Instance[];
  hallucinated: Instance[];
}

function finalizeChain(state: ChainState, groups: RetakeGroup[], survivorBar?: number): void {
  if (state.chain.length >= 2 || (state.chain.length >= 1 && state.hallucinated.length > 0)) {
    groups.push(buildGroup(state.chain, state.hallucinated, survivorBar));
  }
  state.chain = [];
  state.hallucinated = [];
}

function seedAnchorInChain(state: ChainState): void {
  if (state.chain.length === 0) state.chain.push(state.anchor!);
}

function stepChain(
  state: ChainState,
  inst: Instance,
  groups: RetakeGroup[],
  survivorBar?: number,
): void {
  if (inst.tokens.length === 0) return;
  const matched = state.anchor !== null && matchScore(state.anchor, inst) !== null;
  if (inst.hallucinated) {
    if (matched) {
      seedAnchorInChain(state);
      state.hallucinated.push(inst);
    }
    return;
  }
  if (matched) {
    seedAnchorInChain(state);
    state.chain.push(inst);
    if (inst.complete) state.anchor = inst;
    return;
  }
  finalizeChain(state, groups, survivorBar);
  state.anchor = inst;
}

function chainGroups(instances: readonly Instance[], survivorBar?: number): RetakeGroup[] {
  const groups: RetakeGroup[] = [];
  const state: ChainState = { anchor: null, chain: [], hallucinated: [] };
  for (const inst of instances) stepChain(state, inst, groups, survivorBar);
  finalizeChain(state, groups, survivorBar);
  return groups;
}

function formatUndecidedLine(u: RetakeUndecided, text: string): string {
  const pct = Math.round((u.similarity ?? 0) * 100);
  return u.reason === "clause-boundary"
    ? `  not cut (${pct}% match, but its own sentence continues past it — a clause boundary, not an abandoned take): "${text}"`
    : `  not cut (${pct}% match to the kept take — below the cut floor): "${text}"`;
}

function formatDecidedLines(group: RetakeGroup, said: (i: RetakeInstance) => string): string[] {
  const lines = [`kept: "${said(group.kept!)}"`];
  for (const c of group.cuts) {
    lines.push(
      group.rule === "exact-prefix"
        ? `  cut (exact-prefix restart, ≥0.35s pause): "${said(c)}"`
        : `  cut (${Math.round(c.similarity * 100)}% match): "${said(c)}"`,
    );
  }
  for (const u of group.undecided) lines.push(formatUndecidedLine(u, said(u)));
  return lines;
}

export function formatRetakeGroup(transcript: Transcript, group: RetakeGroup): string {
  const said = (i: RetakeInstance): string =>
    transcript.words
      .slice(i.startWord, i.endWord + 1)
      .map((w) => w.text)
      .join(" ");
  const lines: string[] =
    group.kept === null
      ? [
          "no cut: the last complete attempt's own dead-air fraction failed the survivor bar — reporting every attempt instead of guessing which one is real",
          ...group.undecided.map(
            (u) => `  attempt (${Math.round(u.silenceFrac * 100)}% silence): "${said(u)}"`,
          ),
        ]
      : formatDecidedLines(group, said);
  for (const h of group.hallucinated) {
    lines.push(
      `  ignored as hallucination (${Math.round(h.silenceFrac * 100)}% silence): "${said(h)}"`,
    );
  }
  return lines.join("\n");
}
