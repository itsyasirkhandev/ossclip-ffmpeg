import React from "react";
import type { EditDraft } from "./useLibraryManager";

import {
  SVG_BG_SWATCHES as BG_PRESETS,
  SVG_TINT_SWATCHES as TINT_PRESETS,
} from "./overlayTrayStyles";

export const LibraryEditSvgColors: React.FC<{
  draft: EditDraft;
  onChange: (next: EditDraft) => void;
}> = ({ draft, onChange }) => {
  if (draft.format !== "svg") return null;
  return (
    <div data-testid="library-edit-svg-colors" style={wrapStyle}>
      <div style={rowStyle} role="group" aria-label="SVG background color">
        <span style={labelStyle}>SVG background</span>
        <button
          type="button"
          data-testid="library-edit-bg-keep"
          aria-pressed={draft.bg === undefined}
          onClick={() => onChange({ ...draft, bg: undefined })}
          style={draft.bg === undefined ? chipActive : chipBtn}
        >
          Keep
        </button>
        <button
          type="button"
          data-testid="library-edit-bg-none"
          aria-pressed={draft.bg === null}
          onClick={() => onChange({ ...draft, bg: null })}
          style={draft.bg === null ? chipActive : chipBtn}
        >
          None
        </button>
        {BG_PRESETS.map((s) => (
          <button
            key={s.hex}
            type="button"
            data-testid={`library-edit-bg-${s.label.toLowerCase()}`}
            aria-label={`${s.label} SVG background`}
            aria-pressed={typeof draft.bg === "string" && draft.bg.toUpperCase() === s.hex}
            title={`${s.label} (${s.hex})`}
            onClick={() => onChange({ ...draft, bg: s.hex })}
            style={{
              ...swatchBtn,
              background: s.hex,
              outline:
                typeof draft.bg === "string" && draft.bg.toUpperCase() === s.hex
                  ? "2px solid #00E5A3"
                  : "1px solid #3A3A48",
              outlineOffset:
                typeof draft.bg === "string" && draft.bg.toUpperCase() === s.hex ? 1 : 0,
            }}
          />
        ))}
        <input
          type="color"
          data-testid="library-edit-bg-custom"
          aria-label="Custom SVG background color"
          value={typeof draft.bg === "string" ? draft.bg : "#ffffff"}
          onChange={(e) => onChange({ ...draft, bg: e.target.value })}
          style={colorInput}
        />
      </div>
      <div style={rowStyle} role="group" aria-label="SVG icon color">
        <span style={labelStyle}>SVG icon color</span>
        <button
          type="button"
          data-testid="library-edit-tint-keep"
          aria-pressed={draft.tint === undefined}
          onClick={() => onChange({ ...draft, tint: undefined })}
          style={draft.tint === undefined ? chipActive : chipBtn}
        >
          Keep
        </button>
        {TINT_PRESETS.map((s) => (
          <button
            key={s.hex}
            type="button"
            data-testid={`library-edit-tint-${s.label.toLowerCase()}`}
            aria-label={`${s.label} SVG icon color`}
            aria-pressed={draft.tint?.toUpperCase() === s.hex}
            title={`${s.label} (${s.hex})`}
            onClick={() => onChange({ ...draft, tint: s.hex })}
            style={{
              ...swatchBtn,
              background: s.hex,
              outline:
                draft.tint?.toUpperCase() === s.hex ? "2px solid #00E5A3" : "1px solid #3A3A48",
              outlineOffset: draft.tint?.toUpperCase() === s.hex ? 1 : 0,
            }}
          />
        ))}
        <input
          type="color"
          data-testid="library-edit-tint-custom"
          aria-label="Custom SVG icon color"
          value={draft.tint ?? "#ffffff"}
          onChange={(e) => onChange({ ...draft, tint: e.target.value })}
          style={colorInput}
        />
      </div>
    </div>
  );
};

const wrapStyle: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 6,
  paddingTop: 2,
};
const rowStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  flexWrap: "wrap",
  gap: 5,
};
const labelStyle: React.CSSProperties = { fontSize: 11, color: "#9A9AB0", minWidth: 92 };
const chipBtn: React.CSSProperties = {
  background: "#1A1A24",
  border: "1px solid #2C2C38",
  borderRadius: 4,
  color: "#A5A5B6",
  fontSize: 10,
  padding: "2px 6px",
  cursor: "pointer",
};
const chipActive: React.CSSProperties = {
  ...chipBtn,
  border: "1px solid #00E5A3",
  color: "#EDEDF2",
};
const swatchBtn: React.CSSProperties = {
  width: 16,
  height: 16,
  borderRadius: 999,
  border: "none",
  padding: 0,
  cursor: "pointer",
};
const colorInput: React.CSSProperties = {
  width: 20,
  height: 18,
  padding: 0,
  border: "1px solid #3A3A48",
  borderRadius: 4,
  background: "transparent",
  cursor: "pointer",
};
