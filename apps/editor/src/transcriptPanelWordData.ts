import type React from "react";
import { useEffect, useMemo, useState } from "react";
import type { PlayerRef } from "@remotion/player";
import { captionAnchorOf, captionKeyFor, lineDirection, NASTALIQ_FONT_NAME, NASTALIQ_FONT_REL, type CaptionLine, type CaptionWord } from "@ossclip/core/browser";
import type {
  TranscriptPanelProps,
  useTranscriptDraftState,
  useTranscriptTimingUiState,
} from "./transcriptPanelState";
import { clearNativeSelectionInRoot } from "./transcriptPanelHelpers";
import { IDENTITY_SEC } from "./transcriptPanelStyles";

export function useTranscriptWordData(baseLines: CaptionLine[], liveLines: CaptionLine[], edits: TranscriptPanelProps["edits"]) {
  const baseByAnchor = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const line of baseLines) {
      for (const w of line.words) {
        const anchor = captionAnchorOf(w);
        if (anchor === null) continue;
        const list = map.get(anchor);
        if (list) list.push(w.text);
        else map.set(anchor, [w.text]);
      }
    }
    return map;
  }, [baseLines]);

  // Flatten once per lines change: global word index → texts + timing.
  const words = useMemo(() => {
    const out: Array<{
      index: number;
      base: string;
      live: string;
      /** No base word OCCURRENCE is left at this word's anchor (by ordinal —
       * see `baseByAnchor`): the word was MINTED by a range rewrite (its
       * srcStart is synthetic, interpolated between the run's endpoints).
       * Styled as edited; its title names the run's `was`. */
      synthetic: boolean;
      start: number;
      end: number;
      /** Which CAPTION LINE of `liveLines` this word belongs to. Timing is a
       * per-line record now (`captionLineTiming`), so both the popover's
       * snap-to-captions and the per-word nudge marker need the word's line,
       * and re-deriving it by scanning would be a second definition of
       * "which caption is this word in". */
      lineIndex: number;
      /** The live word itself, carried so a retype can key on its SOURCE
       * time (§137). The panel's own `index` is a scroll/testid handle and
       * nothing more — anchoring an edit to it is the bug this replaced. */
      word: CaptionWord;
    }> = [];
    let index = 0;
    // Per-anchor ordinal cursor — see `baseByAnchor` above: duplicate anchors
    // are real (manufactured, captions.ts:44-50), so the k-th live claimant
    // takes the k-th base text, and running past the list means the word was
    // minted (count changed) — `undefined`, the synthetic flag.
    const claimed = new Map<string, number>();
    for (let li = 0; li < liveLines.length; li++) {
      const live = liveLines[li]!;
      for (let wi = 0; wi < live.words.length; wi++) {
        const w = live.words[wi]!;
        const anchor = captionAnchorOf(w);
        let baseText: string | undefined;
        if (anchor !== null) {
          const k = claimed.get(anchor) ?? 0;
          claimed.set(anchor, k + 1);
          baseText = baseByAnchor.get(anchor)?.[k];
        }
        out.push({
          index: index,
          // Base text falls back to the live text for old workdirs whose
          // words carry no anchor to look up — the reducer's
          // `captionEditWas` keeps re-edits safe either way — and for
          // synthetic minted words, which have no base word at all.
          base: baseText ?? w.text,
          live: w.text,
          synthetic: anchor !== null && baseText === undefined,
          start: w.start,
          end: w.end,
          lineIndex: li,
          word: w,
        });
        index++;
      }
    }
    return out;
  }, [baseByAnchor, liveLines]);

  // Selection indices are positional — the `editing.index` staleness caveat
  // documented at the top of this file, for the same reason: a completed
  // render can swap `liveLines` and a changed word COUNT would leave the
  // range highlighting (or hiding, via Delete) different words than the
  // user selected. Cleared rather than remapped: no anchor survives here to
  // remap through.

  // The hide layer's keys, derived from the doc each render so undo/redo and
  // Restore all reflect immediately. A word is hidden when its own anchor is
  // in the set — the same `captionAnchorOf` verdict every other caption
  // surface keys on (§137).
  const hiddenKeys = useMemo(
    () => new Set(Object.keys(edits.doc.captionWordsHidden)),
    [edits.doc.captionWordsHidden],
  );
  const isHidden = (w: (typeof words)[number]): boolean => {
    const anchor = captionAnchorOf(w.word);
    return anchor !== null && hiddenKeys.has(anchor);
  };

  // Panel-level bidi base, the same first-strong resolution `CaptionTrack`
  // applies per line — at panel granularity, because the transcript is ONE
  // flowing paragraph. Without a bidi base, an Urdu transcript sat in an LTR
  // paragraph: UAX #9 visually reordered each wrapped line's RTL run while
  // DOM order stayed spoken order, so the span under the cursor was not the
  // word the eye targeted — some words were simply unclickable. A
  // code-switched transcript resolves from its leading strong character,
  // exactly like a code-switched caption line.
  const panelDir = useMemo(() => lineDirection(words.map((w) => w.live).join(" ")), [words]);

  // Register the bundled Nastaliq face for RTL transcripts. `produce` stages
  // it into the workdir for any caption set with RTL lines and the edit
  // server serves the workdir under /media/, so by the time an RTL transcript
  // exists the URL resolves; a 404 (hand-built workdir) just leaves the
  // system fallback stack in place — same wrong-font-beats-no-captions call
  // as the render's NastaliqFontLoader, minus delayRender, which only exists
  // for Remotion's seek-and-screenshot renders. Guarded so jsdom (no
  // FontFace/document.fonts) never throws.
  return { baseByAnchor, words, hiddenKeys, isHidden, panelDir };
}

export function useTranscriptSearchAndEffects(
  props: TranscriptPanelProps,
  words: ReturnType<typeof useTranscriptWordData>["words"],
  panelDir: "ltr" | "rtl",
  query: string,
  currentIndex: number | null,
  setCurrentIndex: React.Dispatch<React.SetStateAction<number | null>>,
  setAudioState: ReturnType<typeof useTranscriptTimingUiState>["setAudioState"],
  timing: ReturnType<typeof useTranscriptTimingUiState>["timing"],
  bodyRef: React.RefObject<HTMLDivElement | null>,
) {
  const { fps, playerRef, workdir, fromPlayerSec = IDENTITY_SEC } = props;
  useEffect(() => {
    if (panelDir !== "rtl") return;
    if (typeof FontFace === "undefined" || !document.fonts) return;
    let registered = false;
    for (const face of document.fonts) {
      if (face.family === NASTALIQ_FONT_NAME) registered = true;
    }
    if (registered) return;
    try {
      const face = new FontFace(
        NASTALIQ_FONT_NAME,
        `url("/media/${NASTALIQ_FONT_REL}") format("truetype")`,
      );
      face.load().then(
        (loaded) => document.fonts.add(loaded),
        () => {},
      );
    } catch {
      // Fall back silently — see above.
    }
  }, [panelDir]);

  useEffect(() => {
    const player = playerRef.current;
    if (!player) return;
    const onFrame = (e: { detail: { frame: number } }) => {
      // The player's frame is on ITS clock; the words are on the lines' own
      // (the `toPlayerSec` prop doc) — map back before the hit test or the
      // follow-along highlight sits the revived seconds behind playback
      // whenever a cleanup veto is live.
      const t = fromPlayerSec(e.detail.frame / fps);
      const hit = words.find((w) => t >= w.start && t < w.end);
      setCurrentIndex((prev) => (hit ? (hit.index === prev ? prev : hit.index) : prev));
    };
    player.addEventListener("frameupdate", onFrame);
    return () => player.removeEventListener("frameupdate", onFrame);
  }, [playerRef, fps, words, fromPlayerSec, setCurrentIndex]);

  // The view follows the cursor (R16 §72): while playback reads through the
  // transcript, the highlighted word stays in view. `nearest` scrolls only
  // when it actually left the pane, so reading elsewhere isn't yanked around
  // unless playback truly moved on.
  useEffect(() => {
    if (currentIndex === null) return;
    bodyRef.current
      ?.querySelector<HTMLElement>(`[data-testid="transcript-word-${currentIndex}"]`)
      ?.scrollIntoView?.({ block: "nearest" });
  }, [currentIndex, bodyRef]);

  // NFC on both sides before lowercasing: Arabic text arrives in composed OR
  // decomposed form (آ U+0622 vs ا+ٓ U+0627 U+0653 is the same glyph), and a
  // byte-wise `includes` across the two silently finds nothing.
  const q = query.trim().normalize("NFC").toLowerCase();
  const matchList = useMemo(
    () =>
      q
        ? words.filter((w) => w.live.normalize("NFC").toLowerCase().includes(q)).map((w) => w.index)
        : [],
    [q, words],
  );
  const matches = useMemo(() => (q ? new Set(matchList) : null), [q, matchList]);
  // Find NAVIGATION (R17 §81): a cursor over the match list, driven by the
  // chevrons and Enter/⇧Enter, scrolling the hit to view — the usual finder.
  const [cursorState, setCursorState] = useState<{ q: string; idx: number }>({ q: "", idx: 0 });
  const matchCursor = cursorState.q === q ? cursorState.idx : 0;
  const setMatchCursor = (next: number): void => setCursorState({ q, idx: next });
  const scrollToWord = (index: number): void => {
    bodyRef.current
      ?.querySelector<HTMLElement>(`[data-testid="transcript-word-${index}"]`)
      ?.scrollIntoView?.({ block: "center" });
  };
  useEffect(() => {
    if (matchList.length > 0) scrollToWord(matchList[0]!);
    // Jump to the first hit as the query narrows — matchList identity tracks q.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [matchList]);
  const gotoMatch = (dir: 1 | -1): void => {
    if (matchList.length === 0) return;
    const next = (matchCursor + dir + matchList.length) % matchList.length;
    setMatchCursor(next);
    scrollToWord(matchList[next]!);
  };

  return { q, matchList, matches, matchCursor, setMatchCursor, scrollToWord, gotoMatch };
}

export function useTranscriptClickAway(args: {
  rootRef: React.RefObject<HTMLDivElement | null>;
  selRaw: ReturnType<typeof useTranscriptDraftState>["selRaw"];
  setSelRaw: ReturnType<typeof useTranscriptDraftState>["setSelRaw"];
  setDeleteOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setDeleteAllOpen: React.Dispatch<React.SetStateAction<boolean>>;
  rangeEditingRaw: ReturnType<typeof useTranscriptDraftState>["rangeEditingRaw"];
  setRangeEditing: ReturnType<typeof useTranscriptDraftState>["setRangeEditing"];
  editing: ReturnType<typeof useTranscriptDraftState>["editing"];
  setEditing: ReturnType<typeof useTranscriptDraftState>["setEditing"];
  timing: ReturnType<typeof useTranscriptTimingUiState>["timing"];
  setTiming: ReturnType<typeof useTranscriptTimingUiState>["setTiming"];
  setTimingDrag: ReturnType<typeof useTranscriptTimingUiState>["setTimingDrag"];
  timingPlaying: boolean;
  timingAudioRef: React.RefObject<HTMLAudioElement | null>;
  setTimingPlaying: React.Dispatch<React.SetStateAction<boolean>>;
  setTimingPlayhead: React.Dispatch<React.SetStateAction<number | null>>;
}) {
  const { rootRef, selRaw, setSelRaw, setDeleteOpen, setDeleteAllOpen, rangeEditingRaw, setRangeEditing, editing, setEditing, timing, setTiming, setTimingDrag, timingPlaying, timingAudioRef, setTimingPlaying, setTimingPlayhead } = args;
  // Click-away clears the panel's transient state (field report 2026-08-31,
  // the same gesture that deselects a timeline block): a press anywhere
  // OUTSIDE the panel drops the word selection, the anchored menus (range
  // editor, retype box, timing popover) and the browser's own highlight.
  // Document-level on purpose — the empty stage, the sidebar, the timeline
  // are all "outside" without this file knowing any of them. Guarded so a
  // click with nothing open sets no state (no re-render). `mousedown`, not
  // click, so the close beats whatever the press goes on to do.
  useEffect(() => {
    const clearTiming = (): void => {
      if (timing === null) return;
      setTiming(null);
      setTimingDrag(null);
      if (!timingPlaying) return;
      timingAudioRef.current?.pause();
      setTimingPlaying(false);
      setTimingPlayhead(null);
    };
    const onDown = (e: MouseEvent): void => {
      const root = rootRef.current;
      if (!root || root.contains(e.target as Node)) return;
      if (selRaw !== null) {
        setDeleteOpen(false);
        setDeleteAllOpen(false);
        setSelRaw(null);
      }
      if (rangeEditingRaw !== null) setRangeEditing(null);
      if (editing !== null) setEditing(null);
      clearTiming();
      clearNativeSelectionInRoot(root);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [selRaw, rangeEditingRaw, editing, timing, timingPlaying, rootRef, setDeleteOpen, setDeleteAllOpen, setSelRaw, setRangeEditing, setEditing, setTiming, setTimingDrag, timingAudioRef, setTimingPlaying, setTimingPlayhead]);
}

