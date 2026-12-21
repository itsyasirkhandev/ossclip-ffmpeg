import { useEffect, useMemo, useRef, useState } from "react";
import type { PlayerRef } from "@remotion/player";
import type { AddedOffered, SceneCue, TimeMap, Word } from "@clipyk/core/browser";
import {
  appendListItem,
  blockWords as blockWordsOf,
  keptSpanStartOf,
  listFieldOf,
  openModal,
  previewCue,
  propsForType,
  removeListItem,
  saveBlocker,
  saveFor,
  spokenWordAt,
  startWordOf,
  whenRowPin,
  windowWords as windowWordsOf,
  withProps,
  wordOutputStart,
  type ModalState,
} from "./graphicEditorModel";
import type { GraphicEditorModalProps } from "./GraphicEditorModal";

function resolveInitialState(props: GraphicEditorModalProps): ModalState | null {
  if (props.mode !== "edit") return null;
  return openModal({
    mode: "edit",
    component: props.component,
    props: props.props,
    timing: props.timing,
  });
}

function resolveTabStop(
  windowW: readonly number[],
  blockSet: ReadonlySet<number>,
  focusWord: number | null,
  startWord: number | null,
  pickingStart: boolean,
): number | null {
  const allowed = (i: number) => !pickingStart || blockSet.has(i);
  if (focusWord !== null && windowW.includes(focusWord) && allowed(focusWord)) return focusWord;
  if (startWord !== null && allowed(startWord)) return startWord;
  return windowW.find(allowed) ?? null;
}

function resolveStartPin(args: {
  word: Word;
  liveMap: TimeMap;
  prevGraphicEndSec: number | null;
  cueEndSec: number;
}): { pin: { srcStart: number; srcEnd: number } } | { error: string } {
  const kept = keptSpanStartOf(args.word, args.liveMap);
  if (kept === null)
    return {
      error: "That word is cut from the video. Pick a kept word or restore it in the transcript.",
    };
  const pin = whenRowPin(args.word, args.liveMap, kept, args.prevGraphicEndSec, args.cueEndSec);
  if (pin === null)
    return { error: "The graphic would end before it starts there. Pick an earlier word." };
  return { pin };
}

function dispatchPrimarySave(
  p: GraphicEditorModalProps,
  opened: ModalState | null,
  now: ModalState | null,
  blocker: string | null,
): void {
  if (now === null || opened === null || blocker !== null) return;
  const save = saveFor(opened, now);
  if (p.mode === "add") {
    if (save !== null) p.onAdd(now.component, save);
    return;
  }
  if (save === null) p.onClose();
  else p.onSave(save);
}

function usePlayerPlayhead(
  playerRef: React.RefObject<PlayerRef>,
  fps: number,
  hasCue: boolean,
  onSec: (sec: number) => void,
): void {
  useEffect(() => {
    const player = playerRef.current;
    if (!hasCue || player === null) return undefined;
    const onFrame = (e: { detail: { frame: number } }): void => onSec(e.detail.frame / fps);
    player.addEventListener("frameupdate", onFrame);
    return () => player.removeEventListener("frameupdate", onFrame);
  }, [playerRef, fps, hasCue, onSec]);
}

function usePickingEscape(
  pickingStart: boolean,
  containerRef: React.RefObject<HTMLDivElement>,
  onCancelPick: () => void,
): void {
  useEffect(() => {
    if (!pickingStart) return;
    const el = containerRef.current?.querySelector<HTMLElement>('[data-strip-word][tabindex="0"]');
    el?.focus({ preventScroll: true });
    el?.scrollIntoView?.({ block: "nearest" });
  }, [pickingStart, containerRef]);

  useEffect(() => {
    if (!pickingStart) return undefined;
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      e.preventDefault();
      onCancelPick();
    };
    globalThis.window.addEventListener("keydown", onKeyDown, true);
    return () => globalThis.window.removeEventListener("keydown", onKeyDown, true);
  }, [pickingStart, onCancelPick]);
}

function useQueuedFocus(containerRef: React.RefObject<HTMLDivElement>) {
  const focusSeqRef = useRef(0);
  const [focusRequest, setFocusRequest] = useState<{ selector: string; seq: number } | null>(null);

  useEffect(() => {
    if (focusRequest === null) return;
    containerRef.current
      ?.querySelector<HTMLElement>(focusRequest.selector)
      ?.focus({ preventScroll: true });
  }, [containerRef, focusRequest]);

  return (selector: string): void => {
    focusSeqRef.current += 1;
    setFocusRequest({ selector, seq: focusSeqRef.current });
  };
}

function resolveStartAndNow(args: {
  placeable: boolean;
  cueWindow: { startSec: number; endSec: number } | null;
  startPick: number | null;
  playheadSec: number | null;
  blockW: readonly number[];
  windowW: readonly number[];
  words: readonly Word[] | null;
  liveMap: TimeMap | null;
}): { startWord: number | null; nowWord: number | null } {
  const { placeable, cueWindow, startPick, playheadSec, blockW, windowW, words, liveMap } = args;
  if (!placeable || words === null || liveMap === null) return { startWord: null, nowWord: null };
  const startWord =
    cueWindow === null
      ? null
      : (startPick ?? startWordOf(blockW, words, liveMap, cueWindow.startSec));
  const nowWord = playheadSec === null ? null : spokenWordAt(windowW, words, liveMap, playheadSec);
  return { startWord, nowWord };
}

function useEditorDerived(
  p: GraphicEditorModalProps,
  now: ModalState | null,
  startPick: number | null,
  playheadSec: number | null,
  focusWord: number | null,
  pickingStart: boolean,
) {
  const { words, liveMap, window: blockWin } = p;
  const placeable = words !== null && liveMap !== null && blockWin !== null;
  const addCue = useMemo(() => {
    if (p.mode !== "add" || now === null) return null;
    return p.previewFor(now.component, now.props);
  }, [p, now]);
  const baseCue: SceneCue | null = p.mode === "edit" ? p.liveCue : addCue;
  const cue = useMemo(
    () => (baseCue === null || now === null ? null : previewCue(baseCue, now, liveMap)),
    [baseCue, now, liveMap],
  );
  const cueWindow = cue ?? (p.mode === "add" ? p.check.at : null);
  const windowW = useMemo(
    () => (words !== null && blockWin !== null ? windowWordsOf(words, blockWin) : []),
    [words, blockWin],
  );
  const blockW = useMemo(
    () =>
      words !== null && blockWin !== null && liveMap !== null
        ? blockWordsOf(words, blockWin, liveMap)
        : [],
    [words, blockWin, liveMap],
  );
  const blockSet = useMemo(() => new Set(blockW), [blockW]);
  const { startWord, nowWord } = resolveStartAndNow({
    placeable,
    cueWindow,
    startPick,
    playheadSec,
    blockW,
    windowW,
    words,
    liveMap,
  });
  const tabStop = resolveTabStop(windowW, blockSet, focusWord, startWord, pickingStart);
  const blocker =
    now === null ? "Choose a type on the left." : saveBlocker(now.component, now.props);
  return { placeable, cue, cueWindow, windowW, blockSet, startWord, nowWord, tabStop, blocker };
}

function readListField(
  now: ModalState | null,
): { now: ModalState; key: string; list: unknown[] } | null {
  if (now === null) return null;
  const listField = listFieldOf(now.component);
  if (listField === null) return null;
  const raw = now.props[listField.key];
  return { now, key: listField.key, list: Array.isArray(raw) ? raw : [] };
}

function useListMutationActions(args: {
  now: ModalState | null;
  setNow: (state: ModalState) => void;
  setPickingStart: (picking: boolean) => void;
  queueFocus: (selector: string) => void;
  setSaid: (msg: string) => void;
}) {
  const { now, setNow, setPickingStart, queueFocus, setSaid } = args;

  const setProp = (key: string, value: unknown): void => {
    if (now === null) return;
    setNow(withProps(now, { ...now.props, [key]: value }));
  };

  const setEntry = (index: number, entry: unknown): void => {
    const target = readListField(now);
    if (target === null) return;
    setProp(
      target.key,
      target.list.map((e, j) => (j === index ? entry : e)),
    );
  };

  const deleteRow = (index: number): void => {
    const target = readListField(now);
    if (target === null) return;
    setNow(removeListItem(target.now, index));
    setPickingStart(false);
    queueFocus(
      `[data-testid="graphic-editor-item-${Math.max(0, Math.min(index, target.list.length - 2))}"]`,
    );
    setSaid(`Item ${index + 1} deleted`);
  };

  const addRow = (): void => {
    const target = readListField(now);
    if (target === null) return;
    setNow(appendListItem(target.now));
    queueFocus(`[data-testid="graphic-editor-item-${target.list.length}"]`);
  };

  return { setProp, setEntry, deleteRow, addRow };
}

function useWordPickActions(args: {
  placeable: boolean;
  words: readonly Word[] | null;
  liveMap: TimeMap | null;
  fps: number;
  prevGraphicEndSec: number | null;
  cueWindow: { startSec: number; endSec: number } | null;
  now: ModalState | null;
  pickingStart: boolean;
  playerRef: React.RefObject<PlayerRef>;
  setNow: (state: ModalState) => void;
  setStartPick: (idx: number | null) => void;
  setPickingStart: (picking: boolean) => void;
  setFocusWord: (idx: number | null) => void;
  queueFocus: (selector: string) => void;
  setSaid: (msg: string) => void;
}) {
  const {
    placeable,
    words,
    liveMap,
    fps,
    prevGraphicEndSec,
    cueWindow,
    now,
    pickingStart,
    playerRef,
    setNow,
    setStartPick,
    setPickingStart,
    setFocusWord,
    queueFocus,
    setSaid,
  } = args;

  const togglePickStart = (): void => {
    if (!placeable) return;
    setFocusWord(null);
    if (pickingStart) {
      setPickingStart(false);
      queueFocus('[data-testid="graphic-editor-start"]');
      setSaid("Stopped picking");
      return;
    }
    setPickingStart(true);
    setSaid("Pick the word the graphic starts on. Arrow keys move, Enter picks.");
  };

  const commitPickedStartWord = (word: Word, wordIdx: number): void => {
    if (now === null || cueWindow === null || liveMap === null) return;
    const res = resolveStartPin({ word, liveMap, prevGraphicEndSec, cueEndSec: cueWindow.endSec });
    if ("error" in res) {
      setSaid(res.error);
      return;
    }
    setNow({ ...now, timing: res.pin });
    setStartPick(wordIdx);
    setPickingStart(false);
    setFocusWord(null);
    queueFocus('[data-testid="graphic-editor-start"]');
    setSaid(`Graphic starts on ${word.text}`);
  };

  const handleWordClick = (wordIdx: number): void => {
    if (!placeable || words === null || liveMap === null) return;
    const word = words[wordIdx];
    if (!word) return;
    if (!pickingStart) {
      const t = wordOutputStart(word, liveMap);
      if (t !== null) playerRef.current?.seekTo(Math.round(t * fps));
      setFocusWord(wordIdx);
      return;
    }
    commitPickedStartWord(word, wordIdx);
  };

  return { togglePickStart, handleWordClick };
}

function buildNextTypeState(
  p: GraphicEditorModalProps,
  now: ModalState | null,
  nextComponent: AddedOffered,
): ModalState | null {
  if (p.mode !== "add") return null;
  const from = now === null ? null : { component: now.component, props: now.props };
  return openModal({
    mode: "add",
    component: nextComponent,
    props: propsForType(nextComponent, p.selectionText, from),
  });
}

function useModalCommitActions(args: {
  p: GraphicEditorModalProps;
  now: ModalState | null;
  blocker: string | null;
  setNow: (state: ModalState) => void;
  setPickingStart: (picking: boolean) => void;
  setStartPick: (idx: number | null) => void;
  setFocusWord: (idx: number | null) => void;
  queueFocus: (selector: string) => void;
}) {
  const { p, now, blocker, setNow, setPickingStart, setStartPick, setFocusWord, queueFocus } = args;
  const openedRef = useRef<ModalState | null>(null);

  const chooseType = (nextComponent: AddedOffered, shouldFocus: boolean): void => {
    const nextState = buildNextTypeState(p, now, nextComponent);
    if (nextState === null) return;
    openedRef.current = nextState;
    setNow(nextState);
    setPickingStart(false);
    setStartPick(null);
    setFocusWord(null);
    if (shouldFocus) queueFocus(`[data-testid="graphic-editor-type-${nextComponent}"]`);
  };

  const handlePrimary = (): void => {
    dispatchPrimarySave(p, openedRef.current ?? resolveInitialState(p), now, blocker);
  };

  return { chooseType, handlePrimary };
}

function useGraphicEditorState(p: GraphicEditorModalProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<PlayerRef>(null);

  const [now, setNow] = useState<ModalState | null>(() => resolveInitialState(p));
  const [pickingStart, setPickingStart] = useState(false);
  const [focusWord, setFocusWord] = useState<number | null>(null);
  const [startPick, setStartPick] = useState<number | null>(null);
  const [said, setSaid] = useState("");
  const [playheadSec, setPlayheadSec] = useState<number | null>(null);

  return {
    containerRef,
    playerRef,
    now,
    setNow,
    pickingStart,
    setPickingStart,
    focusWord,
    setFocusWord,
    startPick,
    setStartPick,
    said,
    setSaid,
    playheadSec,
    setPlayheadSec,
  };
}

export function useGraphicEditorController(p: GraphicEditorModalProps) {
  const {
    containerRef,
    playerRef,
    now,
    setNow,
    pickingStart,
    setPickingStart,
    focusWord,
    setFocusWord,
    startPick,
    setStartPick,
    said,
    setSaid,
    playheadSec,
    setPlayheadSec,
  } = useGraphicEditorState(p);

  const queueFocus = useQueuedFocus(containerRef);
  const derived = useEditorDerived(p, now, startPick, playheadSec, focusWord, pickingStart);

  usePlayerPlayhead(playerRef, p.fps, derived.cue !== null, setPlayheadSec);
  usePickingEscape(pickingStart, containerRef, () => {
    setPickingStart(false);
    setFocusWord(null);
    queueFocus('[data-testid="graphic-editor-start"]');
    setSaid("Stopped picking");
  });

  const listActions = useListMutationActions({ now, setNow, setPickingStart, queueFocus, setSaid });
  const wordActions = useWordPickActions({
    placeable: derived.placeable,
    words: p.words,
    liveMap: p.liveMap,
    fps: p.fps,
    prevGraphicEndSec: p.prevGraphicEndSec,
    cueWindow: derived.cueWindow,
    now,
    pickingStart,
    playerRef,
    setNow,
    setStartPick,
    setPickingStart,
    setFocusWord,
    queueFocus,
    setSaid,
  });
  const commitActions = useModalCommitActions({
    p,
    now,
    blocker: derived.blocker,
    setNow,
    setPickingStart,
    setStartPick,
    setFocusWord,
    queueFocus,
  });

  return {
    containerRef,
    playerRef,
    now,
    pickingStart,
    said,
    derived,
    setFocusWord,
    ...commitActions,
    ...listActions,
    ...wordActions,
  };
}

export type GraphicEditorController = ReturnType<typeof useGraphicEditorController>;
