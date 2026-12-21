import type React from "react";
import { useEffect, useMemo, useState } from "react";
import {
  captionAnchorOf,
  lineDirection,
  NASTALIQ_FONT_NAME,
  NASTALIQ_FONT_REL,
  type CaptionLine,
  type CaptionWord,
} from "@clipyk/core/browser";
import type {
  TranscriptPanelProps,
  useTranscriptDraftState,
  useTranscriptTimingUiState,
} from "./transcriptPanelState";
import { clearNativeSelectionInRoot } from "./transcriptPanelHelpers";
import { IDENTITY_SEC } from "./transcriptPanelStyles";

export function useTranscriptWordData(
  baseLines: CaptionLine[],
  liveLines: CaptionLine[],
  edits: TranscriptPanelProps["edits"],
) {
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

  const words = useMemo(() => {
    const out: Array<{
      index: number;
      base: string;
      live: string;
      synthetic: boolean;
      start: number;
      end: number;
      lineIndex: number;
      word: CaptionWord;
    }> = [];
    let index = 0;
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
          index,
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

  const hiddenKeys = useMemo(
    () => new Set(Object.keys(edits.doc.captionWordsHidden)),
    [edits.doc.captionWordsHidden],
  );
  const isHidden = (w: (typeof words)[number]): boolean => {
    const anchor = captionAnchorOf(w.word);
    return anchor !== null && hiddenKeys.has(anchor);
  };

  const panelDir = useMemo(() => lineDirection(words.map((w) => w.live).join(" ")), [words]);

  return { baseByAnchor, words, hiddenKeys, isHidden, panelDir };
}

export function useTranscriptSearchAndEffects(
  props: TranscriptPanelProps,
  words: ReturnType<typeof useTranscriptWordData>["words"],
  panelDir: "ltr" | "rtl",
  query: string,
  currentIndex: number | null,
  setCurrentIndex: React.Dispatch<React.SetStateAction<number | null>>,
  _setAudioState: ReturnType<typeof useTranscriptTimingUiState>["setAudioState"],
  _timing: ReturnType<typeof useTranscriptTimingUiState>["timing"],
  bodyRef: React.RefObject<HTMLDivElement | null>,
) {
  const { fps, playerRef, fromPlayerSec = IDENTITY_SEC } = props;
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
      // Fall back silently.
    }
  }, [panelDir]);

  useEffect(() => {
    const player = playerRef.current;
    if (!player) return undefined;
    const onFrame = (e: { detail: { frame: number } }) => {
      const t = fromPlayerSec(e.detail.frame / fps);
      const hit = words.find((w) => t >= w.start && t < w.end);
      setCurrentIndex((prev) => (hit ? (hit.index === prev ? prev : hit.index) : prev));
    };
    player.addEventListener("frameupdate", onFrame);
    return () => player.removeEventListener("frameupdate", onFrame);
  }, [playerRef, fps, words, fromPlayerSec, setCurrentIndex]);

  useEffect(() => {
    if (currentIndex === null) return;
    bodyRef.current
      ?.querySelector<HTMLElement>(`[data-testid="transcript-word-${currentIndex}"]`)
      ?.scrollIntoView?.({ block: "nearest" });
  }, [currentIndex, bodyRef]);

  const q = query.trim().normalize("NFC").toLowerCase();
  const matchList = useMemo(
    () =>
      q
        ? words.filter((w) => w.live.normalize("NFC").toLowerCase().includes(q)).map((w) => w.index)
        : [],
    [q, words],
  );
  const matches = useMemo(() => (q ? new Set(matchList) : null), [q, matchList]);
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
  addGraphicOpen: boolean;
}) {
  const {
    rootRef,
    selRaw,
    setSelRaw,
    setDeleteOpen,
    setDeleteAllOpen,
    rangeEditingRaw,
    setRangeEditing,
    editing,
    setEditing,
    timing,
    setTiming,
    setTimingDrag,
    timingPlaying,
    timingAudioRef,
    setTimingPlaying,
    setTimingPlayhead,
    addGraphicOpen,
  } = args;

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
      if (addGraphicOpen) return;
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
  }, [
    selRaw,
    rangeEditingRaw,
    editing,
    timing,
    timingPlaying,
    addGraphicOpen,
    rootRef,
    setDeleteOpen,
    setDeleteAllOpen,
    setSelRaw,
    setRangeEditing,
    setEditing,
    setTiming,
    setTimingDrag,
    timingAudioRef,
    setTimingPlaying,
    setTimingPlayhead,
  ]);
}
