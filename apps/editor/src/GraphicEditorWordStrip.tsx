import React, { useRef } from "react";
import type { TimeMap, Word } from "@clipyk/core/browser";
import { clockText, wordOutputStart } from "./graphicEditorModel";
import { GraphicEditorIcon } from "./GraphicEditorPreview";
import {
  GRAPHIC_EDITOR_ICONS,
  GRAPHIC_EDITOR_TOKENS,
  colHeadInline,
  kbdStyle,
  landsActive,
  landsBox,
  landsTime,
  landsWord,
  legendItem,
  legendRow,
  marksRow,
  mutedText,
  pickChip,
  rowActive,
  rowNum,
  sectionHeading,
  startMarkerBadge,
  stripBox,
  stripHead,
  stripPicking,
  stripWrap,
  whenRowGrid,
  wordBtn,
  wordCurrent,
  wordPickable,
  wordStartStyle,
  wordTxt,
} from "./graphicEditorStyles";

export interface GraphicEditorWordStripProps {
  headingId: string;
  mode: "add" | "edit";
  selectionText?: string;
  placeable: boolean;
  words: readonly Word[] | null;
  liveMap: TimeMap | null;
  windowWordIndices: readonly number[];
  blockWordSet: ReadonlySet<number>;
  pickingStart: boolean;
  startWord: number | null;
  nowWord: number | null;
  tabStop: number | null;
  onWordClick: (wordIndex: number) => void;
  onFocusWordChange: (wordIndex: number) => void;
}

function resolveWordAriaLabel(
  word: Word,
  liveMap: TimeMap,
  isStart: boolean,
  isCut: boolean,
  isDisabled: boolean,
): string {
  const time = wordOutputStart(word, liveMap);
  return [
    word.text,
    time === null ? "cut" : clockText(time),
    isStart ? "graphic starts" : "",
    isCut ? "cut from the video" : "",
    isDisabled ? "not available for this pick" : "",
  ]
    .filter(Boolean)
    .join(", ");
}

const STRIP_STEP_MAP: Record<string, number> = {
  ArrowRight: 1,
  ArrowDown: 1,
  ArrowLeft: -1,
  ArrowUp: -1,
};

function findSteppedFocusIndex(
  at: number,
  step: number,
  length: number,
  canFocus: (idx: number) => boolean,
): number | null {
  for (let j = at + step; j >= 0 && j < length; j += step) {
    if (canFocus(j)) return j;
  }
  return null;
}

function nextStripIndex(
  key: string,
  at: number,
  windowWordIndices: readonly number[],
  blockWordSet: ReadonlySet<number>,
  pickingStart: boolean,
): number | null {
  const canFocus = (idx: number) => !pickingStart || blockWordSet.has(windowWordIndices[idx] ?? -1);
  const step = STRIP_STEP_MAP[key];
  if (step !== undefined)
    return findSteppedFocusIndex(at, step, windowWordIndices.length, canFocus);
  if (key !== "Home" && key !== "End") return null;
  const order = windowWordIndices.map((_, j) => j);
  if (key === "End") order.reverse();
  return order.find(canFocus) ?? null;
}

function resolveWordTextColor(opts: {
  cut: boolean;
  isNow: boolean;
  disabled: boolean;
}): string | undefined {
  if (opts.disabled) return GRAPHIC_EDITOR_TOKENS.faint;
  if (opts.isNow) return GRAPHIC_EDITOR_TOKENS.play;
  if (opts.cut) return GRAPHIC_EDITOR_TOKENS.faint;
  return undefined;
}

function buildWordTextStyle(opts: {
  cut: boolean;
  isNow: boolean;
  isStart: boolean;
  pickingStart: boolean;
  disabled: boolean;
}): React.CSSProperties {
  const color = resolveWordTextColor(opts);
  const pickingStyle = opts.pickingStart
    ? { ...(opts.disabled ? {} : wordPickable), ...(opts.isStart ? wordCurrent : {}) }
    : {};
  return {
    ...wordTxt,
    ...(opts.cut ? { textDecoration: "line-through" } : {}),
    ...(opts.isStart ? wordStartStyle : {}),
    ...pickingStyle,
    ...(color ? { color } : {}),
  };
}

function handleStripKeyNavigation(
  e: React.KeyboardEvent<HTMLDivElement>,
  windowWordIndices: readonly number[],
  blockWordSet: ReadonlySet<number>,
  pickingStart: boolean,
  onFocusWordChange: (wordIdx: number) => void,
  wordRefs: Map<number, HTMLButtonElement>,
): void {
  const at = windowWordIndices.indexOf(Number((e.target as HTMLElement).dataset.stripWord));
  if (at === -1) return;
  const nextPos = nextStripIndex(e.key, at, windowWordIndices, blockWordSet, pickingStart);
  if (nextPos === null) return;
  e.preventDefault();
  const wordIdx = windowWordIndices[nextPos];
  if (wordIdx === undefined) return;
  onFocusWordChange(wordIdx);
  wordRefs.get(wordIdx)?.focus();
}

const StartMarkBadge: React.FC = () => (
  <span data-mark="start" style={startMarkerBadge}>
    <GraphicEditorIcon paths={GRAPHIC_EDITOR_ICONS.start} size={11} />
    Start
  </span>
);

const wordButtonStyle = (disabled: boolean): React.CSSProperties =>
  disabled ? { ...wordBtn, cursor: "not-allowed" } : wordBtn;

const wordMarksStyle = (disabled: boolean): React.CSSProperties =>
  disabled ? { ...marksRow, opacity: 0.4 } : marksRow;

interface WordStripButtonProps {
  wordIdx: number;
  word: Word;
  liveMap: TimeMap;
  cut: boolean;
  pickingStart: boolean;
  isStart: boolean;
  isNow: boolean;
  isTabStop: boolean;
  registerRef: (wordIdx: number, el: HTMLButtonElement | null) => void;
  onWordClick: (wordIdx: number) => void;
}

const WordStripButton: React.FC<WordStripButtonProps> = ({
  wordIdx,
  word,
  liveMap,
  cut,
  pickingStart,
  isStart,
  isNow,
  isTabStop,
  registerRef,
  onWordClick,
}) => {
  const disabled = pickingStart && cut;
  return (
    <button
      type="button"
      ref={(el) => registerRef(wordIdx, el)}
      data-strip-word={wordIdx}
      data-testid={`graphic-editor-word-${wordIdx}`}
      data-now={isNow ? "true" : undefined}
      role="option"
      aria-selected={isStart}
      aria-disabled={disabled || undefined}
      aria-label={resolveWordAriaLabel(word, liveMap, isStart, cut, disabled)}
      tabIndex={isTabStop ? 0 : -1}
      style={wordButtonStyle(disabled)}
      onClick={() => onWordClick(wordIdx)}
    >
      <span style={wordMarksStyle(disabled)} aria-hidden="true">
        {isStart ? <StartMarkBadge /> : null}
      </span>
      <span style={buildWordTextStyle({ cut, isNow, isStart, pickingStart, disabled })}>
        {word.text}
      </span>
    </button>
  );
};

const WordStripLegend: React.FC = () => (
  <div style={legendRow}>
    <span style={legendItem}>
      <StartMarkBadge />
      where the graphic comes in
    </span>
    <span style={legendItem}>Click a word to play from there.</span>
  </div>
);

const WordStripUnplaced: React.FC<{ mode: "add" | "edit"; selectionText?: string }> = ({
  mode,
  selectionText,
}) => (
  <div data-testid="graphic-editor-unplaced" style={{ ...stripBox, ...mutedText }}>
    {mode === "add" && selectionText ? <div dir="auto">&ldquo;{selectionText}&rdquo;</div> : null}
    The preview cannot place this graphic on words yet: the editor has no transcript or timing for
    this project until the next Render.
  </div>
);

const WordStripListbox: React.FC<{
  headingId: string;
  words: readonly Word[];
  liveMap: TimeMap;
  windowWordIndices: readonly number[];
  blockWordSet: ReadonlySet<number>;
  pickingStart: boolean;
  startWord: number | null;
  nowWord: number | null;
  tabStop: number | null;
  registerRef: (wordIdx: number, el: HTMLButtonElement | null) => void;
  onWordClick: (wordIdx: number) => void;
  onKeyDown: (e: React.KeyboardEvent<HTMLDivElement>) => void;
}> = ({
  headingId,
  words,
  liveMap,
  windowWordIndices,
  blockWordSet,
  pickingStart,
  startWord,
  nowWord,
  tabStop,
  registerRef,
  onWordClick,
  onKeyDown,
}) => (
  <>
    <div
      data-testid="graphic-editor-strip"
      role="listbox"
      aria-labelledby={headingId}
      style={{ ...stripBox, ...(pickingStart ? stripPicking : {}) }}
      onKeyDown={onKeyDown}
    >
      {windowWordIndices.map((wordIdx) => {
        const word = words[wordIdx];
        if (!word) return null;
        return (
          <WordStripButton
            key={wordIdx}
            wordIdx={wordIdx}
            word={word}
            liveMap={liveMap}
            cut={!blockWordSet.has(wordIdx)}
            pickingStart={pickingStart}
            isStart={wordIdx === startWord}
            isNow={wordIdx === nowWord}
            isTabStop={wordIdx === tabStop}
            registerRef={registerRef}
            onWordClick={onWordClick}
          />
        );
      })}
    </div>
    <WordStripLegend />
  </>
);

export const GraphicEditorWordStrip: React.FC<GraphicEditorWordStripProps> = (props) => {
  const {
    headingId,
    mode,
    selectionText,
    placeable,
    words,
    liveMap,
    windowWordIndices,
    blockWordSet,
    pickingStart,
  } = props;
  const wordRefs = useRef(new Map<number, HTMLButtonElement>());

  const registerRef = (wordIdx: number, el: HTMLButtonElement | null): void => {
    if (el) wordRefs.current.set(wordIdx, el);
    else wordRefs.current.delete(wordIdx);
  };

  const showStrip = placeable && words !== null && liveMap !== null;

  return (
    <div style={stripWrap}>
      <div style={stripHead}>
        <div style={colHeadInline} id={headingId}>
          Spoken words
        </div>
        {pickingStart ? (
          <span data-testid="graphic-editor-picking" style={pickChip}>
            Pick the word the graphic starts on
            <kbd style={kbdStyle}>Esc</kbd>
          </span>
        ) : null}
      </div>

      {showStrip ? (
        <WordStripListbox
          headingId={headingId}
          words={words}
          liveMap={liveMap}
          windowWordIndices={windowWordIndices}
          blockWordSet={blockWordSet}
          pickingStart={pickingStart}
          startWord={props.startWord}
          nowWord={props.nowWord}
          tabStop={props.tabStop}
          registerRef={registerRef}
          onWordClick={props.onWordClick}
          onKeyDown={(e) =>
            handleStripKeyNavigation(
              e,
              windowWordIndices,
              blockWordSet,
              pickingStart,
              props.onFocusWordChange,
              wordRefs.current,
            )
          }
        />
      ) : (
        <WordStripUnplaced mode={mode} selectionText={selectionText} />
      )}
    </div>
  );
};

export interface GraphicEditorWhenRowProps {
  words: readonly Word[];
  liveMap: TimeMap;
  startWord: number | null;
  pickingStart: boolean;
  onTogglePick: () => void;
}

export const GraphicEditorWhenRow: React.FC<GraphicEditorWhenRowProps> = ({
  words,
  liveMap,
  startWord,
  pickingStart,
  onTogglePick,
}) => {
  const chosenWord = startWord === null ? null : (words[startWord] ?? null);
  const startTime = chosenWord === null ? null : wordOutputStart(chosenWord, liveMap);

  return (
    <div style={{ marginBottom: 12 }}>
      <h2 style={sectionHeading}>When</h2>
      <div style={{ ...whenRowGrid, ...(pickingStart ? rowActive : {}) }}>
        <span style={{ ...rowNum, color: GRAPHIC_EDITOR_TOKENS.accent }} aria-hidden="true">
          <GraphicEditorIcon paths={GRAPHIC_EDITOR_ICONS.start} size={15} />
        </span>
        <span style={{ color: GRAPHIC_EDITOR_TOKENS.soft }}>The graphic comes in</span>
        <button
          type="button"
          data-testid="graphic-editor-start"
          data-pick="start"
          style={{ ...landsBox, ...(pickingStart ? landsActive : {}) }}
          aria-label={`Starts on ${chosenWord ? chosenWord.text : "its first word"}. Change`}
          onClick={onTogglePick}
        >
          <StartMarkBadge />
          {chosenWord === null ? (
            <span style={{ ...landsWord, fontWeight: 500 }}>Its first word</span>
          ) : (
            <>
              <span style={landsWord}>&ldquo;{chosenWord.text}&rdquo;</span>
              <span style={landsTime}>{clockText(startTime ?? 0)}</span>
            </>
          )}
        </button>
      </div>
    </div>
  );
};
