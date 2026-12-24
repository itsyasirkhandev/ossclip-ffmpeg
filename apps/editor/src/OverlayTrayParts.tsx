import React, { useRef } from "react";
import { onImeSafeEnter } from "./editorApi";
import { previewCaption } from "./overlayTrayModel";
import type { PreviewState } from "./useOverlayTrayController";

export const OverlayTrayPreviewBox: React.FC<{
  preview: PreviewState;
  testId?: string;
}> = ({ preview, testId = "overlay-tray-preview" }) => (
  <div data-testid={testId} style={previewBox}>
    {preview.status === "ok" ? (
      <>
        <div style={checker}>
          <img
            data-testid={`${testId}-img`}
            src={`data:${preview.preview.mimeType};base64,${preview.preview.data}`}
            alt="preview"
            width={preview.preview.width ?? 120}
            height={preview.preview.height ?? 120}
            draggable={false}
            style={previewImg}
          />
        </div>
        <div data-testid={`${testId}-caption`} style={previewCaptionStyle}>
          {previewCaption(preview.preview)}
        </div>
      </>
    ) : preview.status === "error" ? (
      <div data-testid={`${testId}-error`} role="alert" style={{ ...errorStyle, marginTop: 0 }}>
        {preview.error}
      </div>
    ) : (
      <div data-testid={`${testId}-loading`} style={muted}>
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
      onKeyDown={(e) => onImeSafeEnter(e, onEnter)}
      style={textInput}
    />
  </label>
);

export const OverlayTrayNewForm: React.FC<{
  name: string;
  aliases: string;
  kind: "logo" | "image" | "gif";
  busy: boolean;
  canAdd: boolean;
  submitLabel?: string;
  busyLabel?: string;
  testIdPrefix?: string;
  onNameChange: (v: string) => void;
  onAliasesChange: (v: string) => void;
  onKindChange: (v: "logo" | "image" | "gif") => void;
  onAdd: () => void;
}> = ({
  name,
  aliases,
  kind,
  busy,
  submitLabel = "Add to library & place",
  busyLabel = "Adding…",
  testIdPrefix = "overlay-tray",
  onNameChange,
  onAliasesChange,
  onKindChange,
  onAdd,
}) => (
  <div data-testid={`${testIdPrefix}-new`} style={newForm}>
    <TrayTextField
      label="Name"
      testId={`${testIdPrefix}-name`}
      value={name}
      onChange={onNameChange}
      onEnter={onAdd}
    />
    <TrayTextField
      label="Aliases (comma-separated, optional)"
      testId={`${testIdPrefix}-aliases`}
      value={aliases}
      placeholder="e.g. GDE, Google Developer Expert"
      onChange={onAliasesChange}
      onEnter={onAdd}
    />
    <label style={fieldLabel}>
      Kind
      <select
        data-testid={`${testIdPrefix}-kind`}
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
      data-testid={`${testIdPrefix}-add`}
      disabled={busy}
      onClick={onAdd}
      style={addButton}
    >
      {busy ? busyLabel : submitLabel}
    </button>
  </div>
);

export const OverlayTrayPasteDrop: React.FC<{
  paste: string;
  pasteError: string | null;
  droppedFileName: string | null;
  dragOver: boolean;
  showFilePicker?: boolean;
  testIdPrefix?: string;
  onPasteChange: (text: string) => void;
  onEnter: () => void;
  onDragOverChange: (over: boolean) => void;
  onDropFile: (file: File) => void;
}> = ({
  paste,
  pasteError,
  droppedFileName,
  dragOver,
  showFilePicker = false,
  testIdPrefix = "overlay-tray",
  onPasteChange,
  onEnter,
  onDragOverChange,
  onDropFile,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  return (
    <div style={{ marginTop: 18 }}>
      <label style={labelStyle} htmlFor={`${testIdPrefix}-paste`}>
        Add new: paste a URL or an absolute path, or drop a file
      </label>
      <input
        id={`${testIdPrefix}-paste`}
        data-testid={`${testIdPrefix}-paste`}
        type="text"
        placeholder="https://… or /Users/you/logo.png"
        value={paste}
        onChange={(e) => onPasteChange(e.target.value)}
        onKeyDown={(e) => onImeSafeEnter(e, onEnter)}
        style={{ ...textInput, width: "100%", boxSizing: "border-box" }}
      />
      {pasteError !== null ? (
        <div data-testid={`${testIdPrefix}-paste-hint`} style={hint}>
          {pasteError}
        </div>
      ) : null}
      <div
        data-testid={`${testIdPrefix}-drop`}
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
        <div>
          {droppedFileName
            ? `dropped: ${droppedFileName}`
            : "drop an image here (png, jpg, webp, svg, gif)"}
        </div>
        {showFilePicker ? (
          <>
            <button
              type="button"
              data-testid={`${testIdPrefix}-choose-file`}
              style={chooseFileBtn}
              onClick={() => fileInputRef.current?.click()}
            >
              Choose file…
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/svg+xml,image/gif,.png,.jpg,.jpeg,.webp,.svg,.gif"
              style={{ display: "none" }}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) onDropFile(file);
              }}
            />
          </>
        ) : null}
      </div>
    </div>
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
const muted: React.CSSProperties = { fontSize: 12, color: "var(--text-muted)", padding: "8px 0" };
const labelStyle: React.CSSProperties = {
  display: "block",
  fontSize: 12,
  color: "#C5C5D2",
  marginBottom: 6,
};
const hint: React.CSSProperties = { fontSize: 11, color: "#F0B429", marginTop: 4 };
const dropZone: React.CSSProperties = {
  marginTop: 8,
  border: "1px dashed #3A3A48",
  borderRadius: 6,
  padding: "12px 10px",
  textAlign: "center",
  fontSize: 12,
  color: "var(--text-muted)",
};
const chooseFileBtn: React.CSSProperties = {
  marginTop: 8,
  background: "#1A1A24",
  border: "1px solid var(--border-input)",
  borderRadius: 6,
  color: "#C5C5D2",
  fontSize: 12,
  padding: "5px 10px",
  cursor: "pointer",
};
const previewBox: React.CSSProperties = {
  marginTop: 12,
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  gap: 6,
  padding: 10,
  background: "var(--bg-modal)",
  border: "1px solid var(--border-input)",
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
const newForm: React.CSSProperties = {
  marginTop: 12,
  display: "flex",
  flexDirection: "column",
  gap: 8,
};
const fieldLabel: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 4,
  fontSize: 11,
  color: "#A5A5B6",
};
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
