import React from "react";
import type { OverlayEntrySnapshot } from "@clipyk/core/browser";
import type { OverlayTrayRequest } from "./overlayLane";
import { ModalShell } from "./ModalShell";
import { OverlayTrayIconify } from "./OverlayTrayIconify";
import {
  overlayModalPanelStyle as trayPanelStyle,
  overlayTabBtnActiveStyle as tabBtnActive,
  overlayTabBtnStyle as tabBtn,
  overlayTabsRowStyle as tabsRow,
} from "./overlayTrayStyles";
import {
  OverlayTrayNewForm,
  OverlayTrayPasteDrop,
  OverlayTrayPreviewBox,
} from "./OverlayTrayParts";
import { libraryFileUrl, type LibraryEntryMeta } from "./overlayTrayModel";
import { useOverlayTrayController, type OverlayTrayTab } from "./useOverlayTrayController";

export interface OverlayTrayProps {
  request: OverlayTrayRequest;
  onStaged: (entry: OverlayEntrySnapshot) => void;
  onClose: () => void;
  previewDelayMs?: number;
}

const OVERLAY_TRAY_TABS: readonly OverlayTrayTab[] = ["library", "iconify"];

const OverlayTrayTabs: React.FC<{
  tab: OverlayTrayTab;
  onChange: (tab: OverlayTrayTab) => void;
}> = ({ tab, onChange }) => (
  <div
    style={tabsRow}
    role="tablist"
    aria-label="Overlay source"
    onKeyDown={(e) => {
      const idx = OVERLAY_TRAY_TABS.indexOf(tab);
      let nextIdx: number | null = null;
      if (e.key === "ArrowRight") nextIdx = (idx + 1) % OVERLAY_TRAY_TABS.length;
      else if (e.key === "ArrowLeft")
        nextIdx = (idx - 1 + OVERLAY_TRAY_TABS.length) % OVERLAY_TRAY_TABS.length;
      else if (e.key === "Home") nextIdx = 0;
      else if (e.key === "End") nextIdx = OVERLAY_TRAY_TABS.length - 1;
      if (nextIdx === null) return;
      e.preventDefault();
      const nextTab = OVERLAY_TRAY_TABS[nextIdx];
      if (!nextTab) return;
      onChange(nextTab);
      e.currentTarget
        .querySelector<HTMLElement>(`[data-testid="overlay-tray-tab-${nextTab}"]`)
        ?.focus();
    }}
  >
    <button
      type="button"
      role="tab"
      tabIndex={tab === "library" ? 0 : -1}
      aria-selected={tab === "library"}
      data-testid="overlay-tray-tab-library"
      onClick={() => onChange("library")}
      style={tab === "library" ? tabBtnActive : tabBtn}
    >
      My Library
    </button>
    <button
      type="button"
      role="tab"
      tabIndex={tab === "iconify" ? 0 : -1}
      aria-selected={tab === "iconify"}
      data-testid="overlay-tray-tab-iconify"
      onClick={() => onChange("iconify")}
      style={tab === "iconify" ? tabBtnActive : tabBtn}
    >
      Iconify
    </button>
  </div>
);

const OverlayTrayGrid: React.FC<{
  library: LibraryEntryMeta[] | null;
  shown: LibraryEntryMeta[];
  busy: boolean;
  onPick: (entryId: string) => void;
}> = ({ library, shown, busy, onPick }) => (
  <div data-testid="overlay-tray-grid" style={grid}>
    {library === null ? (
      <div style={muted}>Loading…</div>
    ) : shown.length === 0 ? (
      <div style={muted}>
        {library.length === 0
          ? "The library is empty. Add one below or browse Iconify."
          : "Nothing matches that name."}
      </div>
    ) : (
      shown.map((e) => (
        <button
          key={e.id}
          type="button"
          data-testid={`overlay-tray-item-${e.id}`}
          style={tile}
          disabled={busy}
          title={e.names.join(", ")}
          onClick={() => onPick(e.id)}
        >
          <img
            src={libraryFileUrl(e.id)}
            alt=""
            width={56}
            height={56}
            draggable={false}
            style={tileImg}
          />
          <span style={tileLabel}>{e.names[0] ?? e.id}</span>
        </button>
      ))
    )}
  </div>
);

export const OverlayTray: React.FC<OverlayTrayProps> = ({
  request,
  onStaged,
  onClose,
  previewDelayMs = 400,
}) => {
  const c = useOverlayTrayController({ request, onStaged, onClose, previewDelayMs });
  return (
    <ModalShell
      testId="overlay-tray"
      closeTestId="overlay-tray-close"
      width={600}
      ariaLabel={request.mode === "add" ? "Add a logo or image" : "Swap image"}
      title={request.mode === "add" ? `Add a logo or image at word ${request.word}` : "Swap image"}
      onClose={onClose}
      panelStyle={trayPanelStyle}
    >
      <div
        role="presentation"
        onKeyDown={(e) => {
          if (!e.metaKey && !e.ctrlKey && e.key !== "Escape") e.stopPropagation();
        }}
      >
        <OverlayTrayTabs tab={c.tab} onChange={c.setTab} />
        {c.tab === "library" ? (
          <>
            <input
              data-testid="overlay-tray-search"
              type="text"
              aria-label="Search the library by name"
              placeholder="Search the library by name"
              value={c.query}
              onChange={(e) => c.setQuery(e.target.value)}
              style={{ ...textInput, marginTop: 10, width: "100%", boxSizing: "border-box" }}
            />
            <OverlayTrayGrid library={c.library} shown={c.shown} busy={c.busy} onPick={c.onPick} />
            <OverlayTrayPasteDrop
              paste={c.paste}
              pasteError={c.pasteError}
              droppedFileName={c.droppedFileName}
              dragOver={c.dragOver}
              onPasteChange={c.onPasteChange}
              onEnter={c.addNew}
              onDragOverChange={c.setDragOver}
              onDropFile={c.onDropFile}
            />
          </>
        ) : (
          <OverlayTrayIconify
            initialQuery={c.presetName ?? ""}
            selectedId={c.selectedIconifyId}
            busy={c.busy}
            searchDelayMs={previewDelayMs}
            onSelectIcon={c.onSelectIconify}
          />
        )}
        {c.given !== null ? <OverlayTrayPreviewBox preview={c.preview} /> : null}
        {c.given !== null ? (
          <OverlayTrayNewForm
            name={c.name}
            aliases={c.aliases}
            kind={c.kind}
            busy={c.busy}
            canAdd={c.canAdd}
            onNameChange={c.onNameChange}
            onAliasesChange={c.setAliases}
            onKindChange={c.setKind}
            onAdd={c.addNew}
          />
        ) : null}
        {c.error !== null ? (
          <div data-testid="overlay-tray-error" role="alert" style={errorStyle}>
            {c.error}
          </div>
        ) : null}
      </div>
    </ModalShell>
  );
};

const textInput: React.CSSProperties = {
  background: "#1A1A24",
  border: "1px solid var(--border-input)",
  borderRadius: 6,
  padding: "7px 10px",
  color: "#EDEDF2",
  fontSize: 13,
};
const grid: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fill, minmax(96px, 1fr))",
  gap: 8,
  marginTop: 12,
  maxHeight: 220,
  overflowY: "auto",
  overscrollBehavior: "contain",
};
const tile: React.CSSProperties = {
  background: "#1A1A24",
  border: "1px solid var(--border-input)",
  borderRadius: 6,
  padding: 8,
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  gap: 6,
  cursor: "pointer",
  color: "#EDEDF2",
};
const tileImg: React.CSSProperties = { width: 56, height: 56, objectFit: "contain" };
const tileLabel: React.CSSProperties = {
  fontSize: 11,
  color: "#C5C5D2",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  maxWidth: "100%",
};
const muted: React.CSSProperties = { fontSize: 12, color: "var(--text-muted)", padding: "8px 0" };
const errorStyle: React.CSSProperties = { marginTop: 10, fontSize: 12, color: "#FF6B6B" };
