import React, { useState } from "react";
import type { TranscriptEditActions } from "./transcriptPanelActions";
import type { TranscriptCore } from "./transcriptPanelCore";
import type { TranscriptPanelProps } from "./transcriptPanelState";
import {
  chevron,
  deleteFlyout,
  floatingMenu,
  IDENTITY_SEC,
  menuItem,
  menuLabel,
  rangeTextarea,
  toolbarButton,
} from "./transcriptPanelStyles";
import type { TranscriptTiming } from "./transcriptPanelTiming";

const MenuItem: React.FC<
  {
    children: React.ReactNode;
  } & Pick<React.ButtonHTMLAttributes<HTMLButtonElement>, "onClick" | "disabled" | "title"> & {
      "data-testid": string;
    }
> = ({ children, ...rest }) => {
  const [hover, setHover] = useState(false);
  return (
    <button
      role="menuitem"
      {...rest}
      style={{
        ...menuItem,
        // One step LIGHTER than the surface it sits on (#262630) — the old
        // #23232E was a step DARKER, so hover read as a hole in the bar.
        ...(hover && !rest.disabled ? { background: "#34343F" } : {}),
        ...(rest.disabled ? { opacity: 0.5, cursor: "default" } : {}),
      }}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
      {children}
    </button>
  );
};

/**
 * One edge of the nudged span: a 12px transparent hit zone with a 2px grip
 * line down its middle. The zone is deliberately six times the grip — the
 * strip is 48px tall and the two handles can sit a few px apart on a short
 * word, so the pointer needs slack the eye does not. Hover state is local
 * (the `MenuItem` rule: inline styles cannot express `:hover`, and these are
 * the popover's only hover consumers).
 */

const TranscriptDeleteAllOptions: React.FC<{
  deleteAll: NonNullable<TranscriptCore["deleteAll"]>;
  closeMenus: () => void;
  hideAllOccurrences: TranscriptEditActions["hideAllOccurrences"];
  setSel: TranscriptCore["setSel"];
  onDeleteWords: TranscriptPanelProps["onDeleteWords"];
}> = ({ deleteAll, closeMenus, hideAllOccurrences, setSel, onDeleteWords }) => {
  const canCap = deleteAll.plan.targets.includes("caption");
  const canVid = deleteAll.plan.targets.includes("caption-video");
  return (
    <>
      <MenuItem
        data-testid="transcript-delete-all"
        onClick={() => {
          closeMenus();
          hideAllOccurrences();
        }}
        disabled={!canCap}
        title={
          canCap
            ? "Hide every occurrence from the captions (restorable; words stay here and in the audio)"
            : "Every occurrence is already hidden from the captions"
        }
      >
        Delete all captions
      </MenuItem>
      <MenuItem
        data-testid="transcript-delete-all-video"
        onClick={() => {
          closeMenus();
          onDeleteWords({ ...deleteAll.plan, defaultTarget: "caption-video" });
          setSel(null);
        }}
        disabled={!canVid}
        title={
          canVid
            ? "Cut every occurrence out of the video on the next Render (captions disappear now)"
            : "Can't cut these occurrences from the video: a rewritten word has interpolated timestamps, or every range is already cut"
        }
      >
        Delete all + video…
      </MenuItem>
    </>
  );
};

const TranscriptDeleteAllFlyout: React.FC<{
  selected: TranscriptCore["selected"];
  deleteAll: TranscriptCore["deleteAll"];
  deleteAllOpen: boolean;
  setDeleteAllOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setDeleteOpen: React.Dispatch<React.SetStateAction<boolean>>;
  hideAllOccurrences: TranscriptEditActions["hideAllOccurrences"];
  setSel: TranscriptCore["setSel"];
  onDeleteWords: TranscriptPanelProps["onDeleteWords"];
}> = (props) => {
  const { selected, deleteAll, deleteAllOpen, setDeleteAllOpen, setDeleteOpen } = props;
  if (deleteAll === null) return null;
  const closeMenus = () => {
    setDeleteOpen(false);
    setDeleteAllOpen(false);
  };
  const unit = selected.length === 1 ? "word" : "phrase";
  const places = `${deleteAll.others} other place${deleteAll.others === 1 ? "" : "s"}`;
  return (
    <>
      <MenuItem
        data-testid="transcript-delete-all-menu"
        onClick={() => setDeleteAllOpen((v) => !v)}
        title={`This ${unit} occurs in ${places} (delete every occurrence)`}
      >
        {`Delete all (${deleteAll.others}) ${deleteAllOpen ? "▴" : "▾"}`}
      </MenuItem>
      {deleteAllOpen ? (
        <TranscriptDeleteAllOptions
          deleteAll={deleteAll}
          closeMenus={closeMenus}
          hideAllOccurrences={props.hideAllOccurrences}
          setSel={props.setSel}
          onDeleteWords={props.onDeleteWords}
        />
      ) : null}
    </>
  );
};

const TranscriptDeleteFlyoutMenu: React.FC<{
  anySelectedAnchorless: boolean;
  deleteAllOpen: boolean;
  setDeleteOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setDeleteAllOpen: React.Dispatch<React.SetStateAction<boolean>>;
  deleteAll: TranscriptCore["deleteAll"];
  requestDelete: TranscriptEditActions["requestDelete"];
  hideSelection: TranscriptEditActions["hideSelection"];
  hideAllOccurrences: TranscriptEditActions["hideAllOccurrences"];
  setSel: TranscriptCore["setSel"];
  selected: TranscriptCore["selected"];
  onDeleteWords: TranscriptPanelProps["onDeleteWords"];
}> = (props) => {
  const { anySelectedAnchorless, setDeleteOpen, setDeleteAllOpen, hideSelection, requestDelete } = props;
  const anchorlessMsg =
    "A selected word has no source anchor (this project predates them). Re-run produce first.";
  const close = () => {
    setDeleteOpen(false);
    setDeleteAllOpen(false);
  };
  return (
    <div data-testid="transcript-delete-flyout" dir="ltr" style={deleteFlyout}>
      <MenuItem
        data-testid="transcript-hide"
        onClick={() => {
          close();
          hideSelection();
        }}
        disabled={anySelectedAnchorless}
        title={
          anySelectedAnchorless
            ? anchorlessMsg
            : "Hide these words from the captions (restorable; words stay here and in the audio)"
        }
      >
        Delete captions
      </MenuItem>
      <MenuItem
        data-testid="transcript-delete"
        onClick={() => {
          close();
          requestDelete("caption-video");
        }}
        disabled={anySelectedAnchorless}
        title={
          anySelectedAnchorless
            ? anchorlessMsg
            : "Delete these words from the captions only, or from the video too"
        }
      >
        Delete + video…
      </MenuItem>
      <TranscriptDeleteAllFlyout
        selected={props.selected}
        deleteAll={props.deleteAll}
        deleteAllOpen={props.deleteAllOpen}
        setDeleteAllOpen={setDeleteAllOpen}
        setDeleteOpen={setDeleteOpen}
        hideAllOccurrences={props.hideAllOccurrences}
        setSel={props.setSel}
        onDeleteWords={props.onDeleteWords}
      />
    </div>
  );
};

const TranscriptDeleteActionGroup: React.FC<{
  allSelectedHidden: boolean;
  anySelectedAnchorless: boolean;
  deleteOpen: boolean;
  setDeleteOpen: React.Dispatch<React.SetStateAction<boolean>>;
  deleteAllOpen: boolean;
  setDeleteAllOpen: React.Dispatch<React.SetStateAction<boolean>>;
  deleteAll: TranscriptCore["deleteAll"];
  requestDelete: TranscriptEditActions["requestDelete"];
  hideSelection: TranscriptEditActions["hideSelection"];
  hideAllOccurrences: TranscriptEditActions["hideAllOccurrences"];
  restoreSelection: TranscriptEditActions["restoreSelection"];
  setSel: TranscriptCore["setSel"];
  selected: TranscriptCore["selected"];
  onDeleteWords: TranscriptPanelProps["onDeleteWords"];
}> = (props) => {
  if (props.allSelectedHidden) {
    return (
      <MenuItem
        data-testid="transcript-restore"
        onClick={props.restoreSelection}
        title="Show these words in the captions again"
      >
        Restore
      </MenuItem>
    );
  }
  return (
    <span style={{ position: "relative" }}>
      <MenuItem
        data-testid="transcript-delete-menu"
        onClick={() => {
          props.setDeleteOpen((v) => !v);
          props.setDeleteAllOpen(false);
        }}
        title="Delete these words from the captions only, or from the video too"
      >
        Delete ▾
      </MenuItem>
      {props.deleteOpen ? (
        <TranscriptDeleteFlyoutMenu
          anySelectedAnchorless={props.anySelectedAnchorless}
          deleteAllOpen={props.deleteAllOpen}
          setDeleteOpen={props.setDeleteOpen}
          setDeleteAllOpen={props.setDeleteAllOpen}
          deleteAll={props.deleteAll}
          requestDelete={props.requestDelete}
          hideSelection={props.hideSelection}
          hideAllOccurrences={props.hideAllOccurrences}
          setSel={props.setSel}
          selected={props.selected}
          onDeleteWords={props.onDeleteWords}
        />
      ) : null}
    </span>
  );
};

const TranscriptEditTimingButtons: React.FC<{
  selected: TranscriptCore["selected"];
  anySelectedAnchorless: boolean;
  selectionRangeEntry: TranscriptCore["selectionRangeEntry"];
  selectedCaptionCount: number;
  openRangeEdit: TranscriptEditActions["openRangeEdit"];
  openTiming: TranscriptTiming["openTiming"];
}> = ({
  selected,
  anySelectedAnchorless,
  selectionRangeEntry,
  selectedCaptionCount,
  openRangeEdit,
  openTiming,
}) => (
  <>
            <MenuItem
              data-testid="transcript-edit-range"
              onClick={openRangeEdit}
              disabled={anySelectedAnchorless}
              title={
                anySelectedAnchorless
                  ? // The §137 refusal, same wording as the delete items: a
                    // word with no source anchor cannot carry an edit.
                    "A selected word has no source anchor (this project predates them). Re-run produce first."
                  : selectionRangeEntry !== undefined
                    ? // The gesture expands to the covered entry's whole run
                      // (`openRangeEdit`) — say so, instead of promising a
                      // 1:1 retype a covered word cannot carry.
                      "Re-edit the rewritten range this selection touches"
                    : selected.length === 1
                      ? "Retype this word (1:1, same as double-click)"
                      : "Rewrite these words as free text (word count may change)"
              }
            >
              Edit
            </MenuItem>
            <MenuItem
              data-testid="transcript-timing"
              onClick={openTiming}
              // ANY selection size: the gesture snaps to the CAPTIONS the
              // selected words sit in, so one word and a whole paragraph are
              // the same code path — and the title names the captions rather
              // than the words, because that is what a nudge moves.
              disabled={selected.length === 0 || anySelectedAnchorless}
              title={
                anySelectedAnchorless
                  ? // The §137 refusal — a timing nudge is keyed by the
                    // caption's first word's source anchor like every other
                    // caption edit.
                    "A selected word has no source anchor (this project predates them). Re-run produce first."
                  : selectedCaptionCount === 1
                    ? "Adjust when this caption appears and leaves"
                    : `Adjust when these ${selectedCaptionCount} captions appear and leave`
              }
            >
              Timing
            </MenuItem>
  </>
);

export const TranscriptSelectionMenu: React.FC<{
  props: TranscriptPanelProps;
  core: TranscriptCore;
  editActions: TranscriptEditActions;
  timingState: TranscriptTiming;
}> = ({ props, core, editActions, timingState }) => {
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
    sel,
    setSel,
    selectionRangeEntry,
    menuPos,
    editing,
    rangeEditing,
    timing,
    attachMenuRef,
    selected,
    allSelectedHidden,
    anySelectedAnchorless,
    deleteOpen,
    setDeleteOpen,
    deleteAllOpen,
    setDeleteAllOpen,
    deleteAll,
  } = core;
  const {
    openRangeEdit,
    requestDelete,
    hideSelection,
    hideAllOccurrences,
    restoreSelection,
  } = editActions;
  const { selectedCaptionCount, openTiming } = timingState;
  return (
    <>
        {sel !== null &&
        menuPos !== null &&
        editing === null &&
        rangeEditing === null &&
        timing === null ? (
          <div
            data-testid="transcript-selection-menu"
            role="menu"
            ref={attachMenuRef}
            // CHROME, not content (field screenshot 2026-08-18 round 5): the
            // bar inherits the body's `dir="rtl"` on an Urdu transcript,
            // which reversed the whole button row — `word 1 · Delete ·
            // Timing · Edit`, with the count reading as the leading label.
            // Its labels are English UI strings whose order is a designed
            // sequence, so it is pinned LTR like every other menu in the app.
            dir="ltr"
            style={{ ...floatingMenu, top: menuPos.top, left: menuPos.left }}
          >
            <TranscriptEditTimingButtons
              selected={selected}
              anySelectedAnchorless={anySelectedAnchorless}
              selectionRangeEntry={selectionRangeEntry}
              selectedCaptionCount={selectedCaptionCount}
              openRangeEdit={openRangeEdit}
              openTiming={openTiming}
            />
            <TranscriptDeleteActionGroup
              allSelectedHidden={allSelectedHidden}
              anySelectedAnchorless={anySelectedAnchorless}
              deleteOpen={deleteOpen}
              setDeleteOpen={setDeleteOpen}
              deleteAllOpen={deleteAllOpen}
              setDeleteAllOpen={setDeleteAllOpen}
              deleteAll={deleteAll}
              requestDelete={requestDelete}
              hideSelection={hideSelection}
              hideAllOccurrences={hideAllOccurrences}
              restoreSelection={restoreSelection}
              setSel={setSel}
              selected={selected}
              onDeleteWords={onDeleteWords}
            />
            <span style={menuLabel}>
              {selected.length} word{selected.length === 1 ? "" : "s"}
            </span>
          </div>
        ) : null}
    </>
  );
};

export const TranscriptRangePopover: React.FC<{
  core: TranscriptCore;
  editActions: TranscriptEditActions;
}> = ({ core, editActions }) => {
  const {
    rangeEditing,
    setRangeEditing,
    menuPos,
    attachMenuRef,
    occurrences,
  } = core;
  const { commitRange, commitRangeAll } = editActions;
  return (
    <>
        {rangeEditing !== null && menuPos !== null ? (
        <div
          data-testid="transcript-range-popover"
          ref={attachMenuRef}
          // The popover's CHROME is LTR (the bar's rule) — its Apply/Cancel
          // row is a designed sequence. The textarea inside carries its own
          // `dir="auto"`, so an Urdu rewrite still types right-to-left.
          dir="ltr"
          style={{
            ...floatingMenu,
            top: menuPos.top,
            left: menuPos.left,
            // The bar is a row now; the popover stacks its textarea over
            // the button row.
            flexDirection: "column",
            alignItems: "stretch",
            gap: 6,
          }}
        >
          <textarea
            autoFocus
            aria-label="Edit selected words"
            data-testid="transcript-range-edit"
            rows={3}
            // The box holds TRANSCRIPT text, so it keeps a first-strong base
            // even though its container is pinned LTR chrome — `auto` is the
            // per-value resolution `panelDir` does for the body, delegated to
            // the browser because the value changes as the user types.
            dir="auto"
            style={rangeTextarea}
            value={rangeEditing.draft}
            onChange={(e) => setRangeEditing({ ...rangeEditing, draft: e.target.value })}
            onKeyDown={(e) => {
              // Plain Enter commits (the retype box's contract); shift-Enter
              // stays a newline for a long rewrite being drafted.
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                commitRange(rangeEditing);
              }
              if (e.key === "Escape") setRangeEditing(null);
            }}
          />
          <div style={{ display: "flex", gap: 6 }}>
            <button
              data-testid="transcript-apply"
              style={toolbarButton}
              onClick={() => commitRange(rangeEditing)}
              title="Rewrite this selection (Enter)"
            >
              Apply
            </button>
            {occurrences.length > 0 ? (
              <button
                data-testid="transcript-apply-all"
                style={toolbarButton}
                onClick={() => commitRangeAll(rangeEditing)}
                title="Rewrite this selection and every other place the same words occur (one undo step)"
              >
                Apply to all ({occurrences.length})
              </button>
            ) : null}
            <button
              style={toolbarButton}
              onClick={() => setRangeEditing(null)}
              title="Discard the rewrite (Esc)"
            >
              Cancel
            </button>
          </div>
        </div>
      ) : null}
    </>
  );
};

