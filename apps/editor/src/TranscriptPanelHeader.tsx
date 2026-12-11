import React from "react";
import { handleInlineEditKeyDown } from "./editorApi";
import { downloadTextFile, transcriptText } from "./transcriptExport";
import { handleTranscriptWordClick } from "./transcriptPanelActions";
import type { TranscriptCore } from "./transcriptPanelCore";
import {
  buildWordContextMenuProps,
  computeWordPresentation,
  handleWordSpanKeyDown,
} from "./transcriptPanelHelpers";
import type { TranscriptPanelProps } from "./transcriptPanelState";
import {
  chevron,
  editInput,
  IDENTITY_SEC,
  header,
  helpToggle,
  hintRow,
  scopeNote,
  search,
  title,
  toolbarButton,
  toolbarButtonOn,
} from "./transcriptPanelStyles";
import type { TranscriptTiming } from "./transcriptPanelTiming";

export const TranscriptHeader: React.FC<{
  props: TranscriptPanelProps;
  core: TranscriptCore;
}> = ({ props, core }) => {
  const {
  baseLines,
  liveLines,
  timingLines,
  fps,
  playerRef,
  edits,
  onDeleteWords,
  width,
  workdir,
  toPlayerSec = IDENTITY_SEC,
  fromPlayerSec = IDENTITY_SEC,
  } = props;
  const {
    query,
    setQuery,
    helpOpen,
    setHelpOpen,
    matches,
    matchList,
    matchCursor,
    gotoMatch,
    words,
    isHidden,
    panelDir,
  } = core;
  return (
      <div style={header}>
        <span style={title}>Transcript</span>
        {/* ONE hint line (2026-08-18): the old four-line scope paragraph is
            behind the `?` toggle now — the pane's height belongs to words,
            and the selection gestures announce themselves via the floating
            menu below. */}
        <div style={hintRow}>
          <span style={scopeNote}>
            Click to jump · double-click to retype · drag to select
          </span>
          <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <button
              data-testid="transcript-download"
              style={helpToggle}
              onClick={() => downloadTextFile("transcript.txt", transcriptText(liveLines))}
              title="Download the transcript as a .txt file"
              aria-label="Download transcript as text"
            >
              ⤓
            </button>
            <button
              data-testid="transcript-help-toggle"
              style={helpToggle}
              onClick={() => setHelpOpen((v) => !v)}
              title="What each gesture does"
              aria-label="Transcript help"
              aria-expanded={helpOpen}
            >
              ?
            </button>
          </div>
        </div>
        {helpOpen ? (
          <div data-testid="transcript-help" style={scopeNote}>
            Drag across words (or shift-click) to mark a run. Its toolbar
            offers Edit (rewrite freely; word count may change, captions
            only; works on a single word too, the way to split a merged one),
            Timing (whole captions: drag the waveform handles to move when
            they come in and go out, or drag between them to shift them all,
            taking the time from the captions either side), and Delete
            from the captions only (restorable: the word stays here and in
            the audio) or from the video too, on the next Render. Double-click
            retype stays 1:1 with word count and timing fixed so scene anchors
            and the caption highlight keep working.
          </div>
        ) : null}
        <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
          <input
            aria-label="Find a word in transcript"
            data-testid="transcript-search"
            style={{ ...search, flex: 1 }}
            placeholder="Find a word…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              // Enter walks the hits, ⇧Enter walks them backwards — the
              // universal finder contract.
              if (e.key === "Enter") {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                e.preventDefault();
                gotoMatch(e.shiftKey ? -1 : 1);
              }
            }}
          />
          <button
            data-testid="transcript-prev"
            style={chevron}
            onClick={() => gotoMatch(-1)}
            disabled={matchList.length === 0}
            title="Previous match (⇧Enter)"
            aria-label="Previous match"
          >
            ‹
          </button>
          <button
            data-testid="transcript-next"
            style={chevron}
            onClick={() => gotoMatch(1)}
            disabled={matchList.length === 0}
            title="Next match (Enter)"
            aria-label="Next match"
          >
            ›
          </button>
        </div>
        {matches ? (
          <div data-testid="transcript-match-count" style={{ fontSize: 11, color: "var(--text-muted)" }}>
            {matchList.length === 0
              ? "0 matches"
              : `${matchCursor + 1}/${matchList.length} match${matchList.length === 1 ? "" : "es"}`}
          </div>
        ) : null}
      </div>
  );
};


export const TranscriptWordItem: React.FC<{
  w: TranscriptCore["words"][number];
  i: number;
  props: TranscriptPanelProps;
  core: TranscriptCore;
  timingState: TranscriptTiming;
  onFocusWord?: (index: number) => void;
  onWordContextMenu?: (e: React.MouseEvent, sec: number) => void;
}> = ({ w, i, props, core, timingState, onFocusWord, onWordContextMenu }) => {
  const { editing, setEditing, selLo, selHi, currentIndex, matches, matchList, matchCursor, commit, openRetype } = core;
  const lineKey = timingState.lineKeyOf(w.lineIndex);
  const isSelected = selLo !== null && selHi !== null && w.index >= selLo && w.index <= selHi;
  const overlapping = lineKey !== null && timingState.overlappingKeys.has(lineKey);
  const { title: wordTitle, style: computedWordStyle } = computeWordPresentation({
    w,
    hidden: core.isHidden(w),
    rangeEntry: core.coveringRangeEntry(w.word),
    timedEntry: timingState.timingMarkOfLine(w.lineIndex),
    overlapping,
    isCurrent: currentIndex === w.index,
    isSelected,
    isMatch: Boolean(matches?.has(w.index)),
    isCurrentMatch: matchList[matchCursor] === w.index,
  });
  const wordStyle =
    isSelected && overlapping
      ? { ...computedWordStyle, color: "var(--bg-app)", borderBottom: "2px solid var(--bg-app)" }
      : computedWordStyle;
  return (
    <React.Fragment key={w.index}>
      {i > 0 ? " " : null}
      {editing?.index === w.index ? (
        <input
          autoFocus
          aria-label="Edit word"
          data-testid="transcript-edit"
          style={editInput}
          value={editing.draft}
          onChange={(e) => setEditing({ ...editing, draft: e.target.value })}
          onBlur={() => commit(editing)}
          onKeyDown={(e) => handleInlineEditKeyDown(e, () => setEditing(null))}
        />
      ) : (
        <span
          id={`transcript-word-${w.index}`}
          role="option"
          aria-selected={isSelected}
          tabIndex={-1}
          data-testid={`transcript-word-${w.index}`}
          onKeyDown={handleWordSpanKeyDown}
          onClick={(e) => {
            onFocusWord?.(w.index);
            handleTranscriptWordClick(e, w, props, core);
          }}
          onDoubleClick={() => openRetype(w)}
          {...buildWordContextMenuProps(onWordContextMenu, props.toPlayerSec, w.start)}
          title={wordTitle}
          style={wordStyle}
        >
          {w.live}
        </span>
      )}
    </React.Fragment>
  );
};

