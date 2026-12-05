import React from "react";
import type { OverlayEntrySnapshot } from "@ossclip/core/browser";
import type { OverlayTrayRequest } from "./overlayLane";
import { ModalShell } from "./ModalShell";
import { OverlayTrayIconify } from "./OverlayTrayIconify";
import { libraryFileUrl, previewCaption, type LibraryEntryMeta } from "./overlayTrayModel";
import {
  useOverlayTrayController,
  type OverlayTrayTab,
  type PreviewState,
} from "./useOverlayTrayController";

export interface OverlayTrayProps {
  request: OverlayTrayRequest;
  onStaged: (entry: OverlayEntrySnapshot) => void;
  onClose: () => void;
  previewDelayMs?: number;
}

const OverlayTrayTabs: React.FC<{
  tab: OverlayTrayTab;
  onChange: (tab: OverlayTrayTab) => void;
}> = ({ tab, onChange }) => (
  <div style={tabsRow} role="tablist" aria-label="Overlay source">
    <button
      type="button"
      role="tab"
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
        {library.length === 0 ? "The library is empty. Add one below or browse Iconify." : "Nothing matches that name."}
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
          <img src={libraryFileUrl(e.id)} alt="" width={56} height={56} draggable={false} style={tileImg} />
          <span style={tileLabel}>{e.names[0] ?? e.id}</span>
        </button>
      ))
    )}
  </div>
);

const OverlayTrayPreviewBox: React.FC<{ preview: PreviewState }> = ({ preview }) => (
  <div data-testid="overlay-tray-preview" style={previewBox}>
    {preview.status === "ok" ? (
      <>
        <div style={checker}>
          <img
            data-testid="overlay-tray-preview-img"
            src={`data:${preview.preview.mimeType};base64,${preview.preview.data}`}
            alt="preview"
            width={preview.preview.width ?? 120}
            height={preview.preview.height ?? 120}
            draggable={false}
            style={previewImg}
          />
        </div>
        <div data-testid="overlay-tray-preview-caption" style={previewCaptionStyle}>
          {previewCaption(preview.preview)}
        </div>
      </>
    ) : preview.status === "error" ? (
      <div data-testid="overlay-tray-preview-error" role="alert" style={{ ...errorStyle, marginTop: 0 }}>
        {preview.error}
      </div>
    ) : (
      <div data-testid="overlay-tray-preview-loading" style={muted}>
        Checking the image…
      </div>
    )}
  </div>
);

const TrayTextField: React.FC<{
  label: string;
  testId: string;
  value: string;
  placeholder?: string;
  onChange: (v: string) => void;
  onEnter: () => void;
}> = ({ label, testId, value, placeholder, onChange, onEnter }) => (
  <label style={fieldLabel}>
    {label}
    <input
      data-testid={testId}
      type="text"
      value={value}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") onEnter();
      }}
      style={textInput}
    />
  </label>
);

const OverlayTrayNewForm: React.FC<{
  name: string;
  aliases: string;
  kind: "logo" | "image" | "gif";
  busy: boolean;
  canAdd: boolean;
  onNameChange: (v: string) => void;
  onAliasesChange: (v: string) => void;
  onKindChange: (v: "logo" | "image" | "gif") => void;
  onAdd: () => void;
}> = ({ name, aliases, kind, busy, canAdd, onNameChange, onAliasesChange, onKindChange, onAdd }) => (
  <div data-testid="overlay-tray-new" style={newForm}>
    <TrayTextField label="Name" testId="overlay-tray-name" value={name} onChange={onNameChange} onEnter={onAdd} />
    <TrayTextField
      label="Aliases (comma-separated, optional)"
      testId="overlay-tray-aliases"
      value={aliases}
      placeholder="e.g. GDE, Google Developer Expert"
      onChange={onAliasesChange}
      onEnter={onAdd}
    />
    <label style={fieldLabel}>
      Kind
      <select
        data-testid="overlay-tray-kind"
        value={kind}
        onChange={(e) => onKindChange(e.target.value as "logo" | "image" | "gif")}
        style={textInput}
      >
        <option value="logo">logo</option>
        <option value="image">image</option>
        <option value="gif">gif</option>
      </select>
    </label>
    <button
      type="button"
      data-testid="overlay-tray-add"
      disabled={!canAdd || busy}
      onClick={onAdd}
      style={addButton}
    >
      {busy ? "Adding…" : "Add to library & place"}
    </button>
  </div>
);

const OverlayTrayPasteDrop: React.FC<{
  paste: string;
  pasteError: string | null;
  droppedFileName: string | null;
  dragOver: boolean;
  onPasteChange: (text: string) => void;
  onEnter: () => void;
  onDragOverChange: (over: boolean) => void;
  onDropFile: (file: File) => void;
}> = ({
  paste,
  pasteError,
  droppedFileName,
  dragOver,
  onPasteChange,
  onEnter,
  onDragOverChange,
  onDropFile,
}) => (
  <div style={{ marginTop: 18 }}>
    <label style={labelStyle} htmlFor="overlay-tray-paste">
      Add new: paste a URL or an absolute path, or drop a file
    </label>
    <input
      id="overlay-tray-paste"
      data-testid="overlay-tray-paste"
      type="text"
      placeholder="https://… or /Users/you/logo.png"
      value={paste}
      onChange={(e) => onPasteChange(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") onEnter();
      }}
      style={{ ...textInput, width: "100%", boxSizing: "border-box" }}
    />
    {pasteError !== null ? (
      <div data-testid="overlay-tray-paste-hint" style={hint}>
        {pasteError}
      </div>
    ) : null}
    <div
      data-testid="overlay-tray-drop"
      style={{ ...dropZone, ...(dragOver ? { borderColor: "#00E5A3", color: "#EDEDF2" } : {}) }}
      onDragOver={(e) => {
        e.preventDefault();
        onDragOverChange(true);
      }}
      onDragLeave={() => onDragOverChange(false)}
      onDrop={(e) => {
        e.preventDefault();
        onDragOverChange(false);
        const file = e.dataTransfer.files[0];
        if (file) onDropFile(file);
      }}
    >
      {droppedFileName ? `dropped: ${droppedFileName}` : "drop an image here (png, jpg, webp, svg, gif)"}
    </div>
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

const trayPanelStyle: React.CSSProperties = { maxHeight: "86vh", overflowY: "auto" };

const tabsRow: React.CSSProperties = {
  display: "flex",
  gap: 6,
  marginTop: 10,
  borderBottom: "1px solid #2C2C38",
  paddingBottom: 8,
};

const tabBtn: React.CSSProperties = {
  background: "transparent",
  border: "1px solid transparent",
  borderRadius: 6,
  color: "#8B8B9E",
  fontSize: 12,
  fontWeight: 600,
  padding: "5px 10px",
  cursor: "pointer",
};

const tabBtnActive: React.CSSProperties = {
  ...tabBtn,
  background: "#1A1A24",
  border: "1px solid #3A3A48",
  color: "#EDEDF2",
};

const textInput: React.CSSProperties = {
  background: "#1A1A24",
  border: "1px solid #2C2C38",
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
};

const tile: React.CSSProperties = {
  background: "#1A1A24",
  border: "1px solid #2C2C38",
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

const muted: React.CSSProperties = { fontSize: 12, color: "#8B8B9E", padding: "8px 0" };

const labelStyle: React.CSSProperties = { display: "block", fontSize: 12, color: "#C5C5D2", marginBottom: 6 };

const hint: React.CSSProperties = { fontSize: 11, color: "#F0B429", marginTop: 4 };

const dropZone: React.CSSProperties = {
  marginTop: 8,
  border: "1px dashed #3A3A48",
  borderRadius: 6,
  padding: "12px 10px",
  textAlign: "center",
  fontSize: 12,
  color: "#8B8B9E",
};

const previewBox: React.CSSProperties = {
  marginTop: 12,
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  gap: 6,
  padding: 10,
  background: "#16161F",
  border: "1px solid #2C2C38",
  borderRadius: 6,
};

const checker: React.CSSProperties = {
  width: "100%",
  maxHeight: 160,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: 8,
  boxSizing: "border-box",
  borderRadius: 4,
  backgroundImage:
    "linear-gradient(45deg, #252532 25%, transparent 25%), linear-gradient(-45deg, #252532 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #252532 75%), linear-gradient(-45deg, transparent 75%, #252532 75%)",
  backgroundSize: "16px 16px",
  backgroundPosition: "0 0, 0 8px, 8px -8px, -8px 0",
};

const previewImg: React.CSSProperties = {
  maxWidth: "100%",
  maxHeight: 140,
  width: "auto",
  height: "auto",
  objectFit: "contain",
};

const previewCaptionStyle: React.CSSProperties = { fontSize: 11, color: "#A5A5B6" };

const newForm: React.CSSProperties = { marginTop: 12, display: "flex", flexDirection: "column", gap: 8 };

const fieldLabel: React.CSSProperties = { display: "flex", flexDirection: "column", gap: 4, fontSize: 11, color: "#A5A5B6" };

const addButton: React.CSSProperties = {
  marginTop: 4,
  background: "#00E5A3",
  color: "#0B0B10",
  border: "none",
  borderRadius: 6,
  padding: "8px 12px",
  fontSize: 13,
  fontWeight: 600,
  cursor: "pointer",
};

const errorStyle: React.CSSProperties = { marginTop: 10, fontSize: 12, color: "#FF6B6B" };
