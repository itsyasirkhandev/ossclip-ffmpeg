import React, { useState } from "react";
import type { TranscriptEditActions } from "./transcriptPanelActions";
import type { TranscriptCore } from "./transcriptPanelCore";
import type { TranscriptPanelProps } from "./transcriptPanelState";
import {
  deleteFlyout,
  floatingMenu,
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

const ANCHORLESS_MSG =
  "A selected word has no source anchor (this project predates them). Re-run produce first.";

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
          ? ANCHORLESS_MSG
          : selectionRangeEntry !== undefined
            ? "Re-edit the rewritten range this selection touches"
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
      disabled={selected.length === 0 || anySelectedAnchorless}
      title={
        anySelectedAnchorless
          ? ANCHORLESS_MSG
          : selectedCaptionCount === 1
            ? "Adjust when this caption appears and leaves"
            : `Adjust when these ${selectedCaptionCount} captions appear and leave`
      }
    >
      Timing
    </MenuItem>
  </>
);

const TranscriptAddGraphicButton: React.FC<{
  visible: boolean;
  disabled: boolean;
  anySelectedAnchorless: boolean;
  onClick: () => void;
}> = ({ visible, disabled, anySelectedAnchorless, onClick }) => {
  if (!visible) return null;
  return (
    <MenuItem
      data-testid="transcript-add-graphic"
      onClick={onClick}
      disabled={disabled}
      title={anySelectedAnchorless ? ANCHORLESS_MSG : "Add a template graphic over these words"}
    >
      Add graphic…
    </MenuItem>
  );
};

export const TranscriptSelectionMenu: React.FC<{
  props: TranscriptPanelProps;
  core: TranscriptCore;
  editActions: TranscriptEditActions;
  timingState: TranscriptTiming;
}> = ({ props, core, editActions, timingState }) => {
  const { onDeleteWords, onAddGraphic } = props;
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
    openAddGraphic,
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
          <TranscriptAddGraphicButton
            visible={onAddGraphic !== undefined}
            disabled={selected.length === 0 || anySelectedAnchorless}
            anySelectedAnchorless={anySelectedAnchorless}
            onClick={openAddGraphic}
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
          dir="ltr"
          style={{
            ...floatingMenu,
            top: menuPos.top,
            left: menuPos.left,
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
            dir="auto"
            style={rangeTextarea}
            value={rangeEditing.draft}
            onChange={(e) => setRangeEditing({ ...rangeEditing, draft: e.target.value })}
            onKeyDown={(e) => {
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
