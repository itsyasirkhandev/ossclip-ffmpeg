import React, { useId } from "react";
import type { PlayerRef } from "@remotion/player";
import type { AddedOffered, SceneCue, SceneTiming, TimeMap, Word } from "@clipyk/core/browser";
import type { AddGraphicCheck } from "./addedGraphics";
import { GraphicEditorForm } from "./GraphicEditorForm";
import { useGraphicEditorController, type GraphicEditorController } from "./graphicEditorHooks";
import {
  addFormFieldsFor,
  clockText,
  listFieldOf,
  type GraphicEditorSave,
  type ModalState,
} from "./graphicEditorModel";
import { GraphicEditorPreview, GraphicEditorTypeList } from "./GraphicEditorPreview";
import {
  GRAPHIC_EDITOR_TOKENS,
  bodyAdd,
  bodyEdit,
  footerWrap,
  headerMeta,
  headerTimes,
  modalPanelStyle,
  modalShellContent,
  mutedText,
  quoteStyle,
  refusalBody,
  refusalText,
  sectionBox,
  srOnly,
  workCol,
} from "./graphicEditorStyles";
import { GraphicEditorWhenRow, GraphicEditorWordStrip } from "./GraphicEditorWordStrip";
import { ModalShell } from "./ModalShell";

export type { GraphicEditorSave } from "./graphicEditorModel";

export interface GraphicEditorCommonProps {
  /** Source-timed transcript word list. */
  words: readonly Word[] | null;
  /** Current live output TimeMap. */
  liveMap: TimeMap | null;
  /** Block source window (selection span on add, cue window on edit). */
  window: { srcStart: number; srcEnd: number } | null;
  fps: number;
  /** End time of the previous visible graphic, used as a floor for When-row pins. */
  prevGraphicEndSec: number | null;
  /** Optional live preview player renderer. */
  renderPreview?: (args: {
    cue: SceneCue;
    playerRef: React.RefObject<PlayerRef>;
  }) => React.ReactNode;
  onClose: () => void;
}

export type GraphicEditorModalProps = GraphicEditorCommonProps &
  (
    | {
        mode: "add";
        selectionText: string;
        selectionWordCount: number;
        check: AddGraphicCheck;
        previewFor: (component: AddedOffered, props: Record<string, unknown>) => SceneCue | null;
        onAdd: (component: AddedOffered, save: GraphicEditorSave) => void;
      }
    | {
        mode: "edit";
        sceneId: string;
        component: AddedOffered;
        props: Record<string, unknown>;
        timing: SceneTiming | undefined;
        liveCue: SceneCue;
        onSave: (save: GraphicEditorSave) => void;
      }
  );

function resolveFooterNote(
  mode: "add" | "edit",
  refusal: string | null,
  blocker: string | null,
): { bad: boolean; text: string } | null {
  if (refusal !== null) return null;
  if (blocker !== null) return { bad: true, text: blocker };
  return {
    bad: false,
    text:
      mode === "edit"
        ? "Saving keeps the block where it is on the timeline."
        : "The block covers the selected words. You can trim it on the timeline later.",
  };
}

const GraphicEditorFooter: React.FC<{
  mode: "add" | "edit";
  footId: string;
  refusal: string | null;
  blocker: string | null;
  notes: readonly string[];
  onClose: () => void;
  onPrimary: () => void;
}> = ({ mode, footId, refusal, blocker, notes, onClose, onPrimary }) => {
  const footerNote = resolveFooterNote(mode, refusal, blocker);
  const shownNotes = refusal === null ? notes : [];
  return (
    <div style={footerWrap}>
      <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
        {shownNotes.map((note) => (
          <span key={note} data-testid="graphic-editor-note" style={mutedText}>
            {note}
          </span>
        ))}
        {footerNote !== null ? (
          <span
            data-testid="graphic-editor-footer"
            id={footId}
            style={{
              ...mutedText,
              ...(footerNote.bad ? { color: GRAPHIC_EDITOR_TOKENS.danger } : {}),
            }}
          >
            {footerNote.text}
          </span>
        ) : null}
      </div>
      <span style={{ marginLeft: "auto" }} />
      <button
        type="button"
        data-testid="graphic-editor-cancel"
        className="clipyk-btn clipyk-btn-ghost"
        onClick={onClose}
        title="Close (Esc)"
      >
        {refusal !== null ? "Close" : "Cancel"}
      </button>
      {refusal === null ? (
        <button
          type="button"
          data-testid="graphic-editor-save"
          className="clipyk-btn clipyk-btn-primary"
          disabled={blocker !== null}
          aria-describedby={footId}
          title={blocker ?? undefined}
          onClick={onPrimary}
        >
          {mode === "edit" ? "Save" : "Add graphic"}
        </button>
      ) : null}
    </div>
  );
};

const GraphicEditorTitle: React.FC<{
  mode: "add" | "edit";
  headerRange: string | null;
  wordCount: number;
}> = ({ mode, headerRange, wordCount }) => (
  <span
    style={{
      display: "inline-flex",
      alignItems: "baseline",
      flexWrap: "wrap",
      padding: "14px 22px 10px",
    }}
  >
    <span>{mode === "edit" ? "Edit graphic" : "Add graphic"}</span>
    {headerRange !== null ? (
      <span style={headerMeta}>
        over <b style={headerTimes}>{headerRange}</b> · {wordCount} words
      </span>
    ) : null}
  </span>
);

const GraphicEditorRefusal: React.FC<{ selectionText?: string; refusal: string }> = ({
  selectionText,
  refusal,
}) => (
  <div style={refusalBody}>
    {selectionText !== undefined ? (
      <div data-testid="graphic-editor-words" dir="auto" style={quoteStyle}>
        &ldquo;{selectionText}&rdquo;
      </div>
    ) : null}
    <div data-testid="graphic-editor-refusal" role="alert" style={refusalText}>
      {refusal}
    </div>
  </div>
);

interface WorkColumnProps {
  baseId: string;
  mode: "add" | "edit";
  selectionText?: string;
  now: ModalState | null;
  placeable: boolean;
  words: readonly Word[] | null;
  liveMap: TimeMap | null;
  windowW: readonly number[];
  blockSet: ReadonlySet<number>;
  pickingStart: boolean;
  startWord: number | null;
  nowWord: number | null;
  tabStop: number | null;
  onWordClick: (idx: number) => void;
  onFocusWordChange: (idx: number) => void;
  onTogglePick: () => void;
  onPropChange: (key: string, value: unknown) => void;
  onEntryChange: (index: number, entry: unknown) => void;
  onDeleteRow: (index: number) => void;
  onAddRow: () => void;
}

const GraphicEditorWorkColumn: React.FC<WorkColumnProps> = (props) => {
  const { now, placeable, words, liveMap } = props;
  if (now === null) {
    return (
      <section style={workCol}>
        <div style={{ ...mutedText, padding: "18px 22px" }}>Choose a type on the left.</div>
      </section>
    );
  }
  const fields = addFormFieldsFor(now.component);
  const listField = listFieldOf(now.component);
  const showWhenRow = placeable && words !== null && liveMap !== null;

  return (
    <section style={workCol}>
      <GraphicEditorWordStrip
        headingId={`${props.baseId}-strip`}
        mode={props.mode}
        selectionText={props.selectionText}
        placeable={placeable}
        words={words}
        liveMap={liveMap}
        windowWordIndices={props.windowW}
        blockWordSet={props.blockSet}
        pickingStart={props.pickingStart}
        startWord={props.startWord}
        nowWord={props.nowWord}
        tabStop={props.tabStop}
        onWordClick={props.onWordClick}
        onFocusWordChange={props.onFocusWordChange}
      />
      <div style={sectionBox}>
        {showWhenRow ? (
          <GraphicEditorWhenRow
            words={words}
            liveMap={liveMap}
            startWord={props.startWord}
            pickingStart={props.pickingStart}
            onTogglePick={props.onTogglePick}
          />
        ) : null}
        <GraphicEditorForm
          fields={fields}
          listField={listField}
          props={now.props}
          itemIds={now.itemIds}
          onPropChange={props.onPropChange}
          onEntryChange={props.onEntryChange}
          onDeleteRow={props.onDeleteRow}
          onAddRow={props.onAddRow}
        />
      </div>
    </section>
  );
};

const GraphicEditorBody: React.FC<{
  baseId: string;
  modalProps: GraphicEditorModalProps;
  ctrl: GraphicEditorController;
  refusal: string | null;
  selectionText?: string;
}> = ({ baseId, modalProps, ctrl, refusal, selectionText }) => {
  if (refusal !== null) {
    return <GraphicEditorRefusal selectionText={selectionText} refusal={refusal} />;
  }
  const { derived } = ctrl;
  const selectedType = ctrl.now?.component ?? null;
  return (
    <div style={modalProps.mode === "edit" ? bodyEdit : bodyAdd}>
      {modalProps.mode === "add" ? (
        <GraphicEditorTypeList
          headingId={`${baseId}-types`}
          selected={selectedType}
          onSelect={ctrl.chooseType}
        />
      ) : null}
      <GraphicEditorPreview
        component={selectedType}
        cue={derived.cue}
        playerRef={ctrl.playerRef}
        renderPreview={modalProps.renderPreview}
      />
      <GraphicEditorWorkColumn
        baseId={baseId}
        mode={modalProps.mode}
        selectionText={selectionText}
        now={ctrl.now}
        placeable={derived.placeable}
        words={modalProps.words}
        liveMap={modalProps.liveMap}
        windowW={derived.windowW}
        blockSet={derived.blockSet}
        pickingStart={ctrl.pickingStart}
        startWord={derived.startWord}
        nowWord={derived.nowWord}
        tabStop={derived.tabStop}
        onWordClick={ctrl.handleWordClick}
        onFocusWordChange={ctrl.setFocusWord}
        onTogglePick={ctrl.togglePickStart}
        onPropChange={ctrl.setProp}
        onEntryChange={ctrl.setEntry}
        onDeleteRow={ctrl.deleteRow}
        onAddRow={ctrl.addRow}
      />
    </div>
  );
};

function computeHeaderMeta(
  p: GraphicEditorModalProps,
  cueWindow: { startSec: number; endSec: number } | null,
  windowWordCount: number,
): {
  headerRange: string | null;
  wordCount: number;
  refusal: string | null;
  selectionText?: string;
  notes: readonly string[];
} {
  const headerRange =
    cueWindow === null ? null : `${clockText(cueWindow.startSec)}–${clockText(cueWindow.endSec)}`;
  if (p.mode === "add") {
    return {
      headerRange,
      wordCount: windowWordCount > 0 ? windowWordCount : p.selectionWordCount,
      refusal: p.check.refusal,
      selectionText: p.selectionText,
      notes: p.check.notes,
    };
  }
  return { headerRange, wordCount: windowWordCount, refusal: null, notes: [] };
}

export const GraphicEditorModal: React.FC<GraphicEditorModalProps> = (p) => {
  const baseId = useId();
  const ctrl = useGraphicEditorController(p);
  const meta = computeHeaderMeta(p, ctrl.derived.cueWindow, ctrl.derived.windowW.length);

  const handleContainerKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    e.stopPropagation();
    const canSubmit =
      e.key === "Enter" &&
      !e.nativeEvent.isComposing &&
      e.keyCode !== 229 &&
      e.target instanceof HTMLInputElement &&
      ctrl.derived.blocker === null &&
      meta.refusal === null;
    if (canSubmit) {
      e.preventDefault();
      ctrl.handlePrimary();
    }
  };

  return (
    <ModalShell
      onClose={p.onClose}
      testId="graphic-editor"
      closeTestId="graphic-editor-close"
      layout="flex"
      dismissable={!ctrl.pickingStart}
      panelStyle={modalPanelStyle}
      title={
        <GraphicEditorTitle
          mode={p.mode}
          headerRange={meta.headerRange}
          wordCount={meta.wordCount}
        />
      }
      footer={
        <GraphicEditorFooter
          mode={p.mode}
          footId={`${baseId}-foot`}
          refusal={meta.refusal}
          blocker={ctrl.derived.blocker}
          notes={meta.notes}
          onClose={p.onClose}
          onPrimary={ctrl.handlePrimary}
        />
      }
    >
      <div ref={ctrl.containerRef} style={modalShellContent} onKeyDown={handleContainerKeyDown}>
        <GraphicEditorBody
          baseId={baseId}
          modalProps={p}
          ctrl={ctrl}
          refusal={meta.refusal}
          selectionText={meta.selectionText}
        />
        <div data-testid="graphic-editor-live" aria-live="polite" style={srOnly}>
          {ctrl.said}
        </div>
      </div>
    </ModalShell>
  );
};
