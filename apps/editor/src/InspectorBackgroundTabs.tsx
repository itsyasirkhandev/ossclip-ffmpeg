import React from "react";
import {
  GRADIENT_DIRECTIONS,
  WALLPAPER_COUNT,
  wallpaperFile,
  wallpaperThumb,
  type Background,
  type FrameStyle,
  type GradientDirection,
} from "@ossclip/core/browser";
import { button, label, row, section, textInput, type BackgroundKind } from "./inspectorTypes";
import {
  blurActive,
  COLOR_PRESETS,
  directionThumbnailCss,
  gradientPreviewCss,
} from "./inspectorHelpers";

const GradientStopSwatch: React.FC<{
  labelText: string;
  ariaLabel: string;
  testId: string;
  value: string;
  onChange: (value: string) => void;
}> = ({ labelText, ariaLabel, testId, value, onChange }) => (
  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
    <div
      style={{
        position: "relative",
        width: 28,
        height: 28,
        borderRadius: 6,
        background: value,
        border: "1px solid var(--border-default)",
        cursor: "pointer",
        overflow: "hidden",
        flexShrink: 0,
        boxShadow: "0 1px 2px rgba(0, 0, 0, 0.2)",
      }}
    >
      <input
        type="color"
        aria-label={ariaLabel}
        data-testid={testId}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        style={{ position: "absolute", inset: -8, width: "200%", height: "200%", opacity: 0, cursor: "pointer" }}
      />
    </div>
    <span style={{ fontSize: 12, fontWeight: 500, color: "var(--text-primary)" }}>{labelText}</span>
  </div>
);


export interface BackgroundTabProps {
  bg: Background;
  currentTab: BackgroundKind;
  dragging: boolean;
  setDragging: React.Dispatch<React.SetStateAction<boolean>>;
  swatch: (css: string) => string;
  write: (patch: Partial<FrameStyle>, coalesce?: string) => void;
  uploadBackground: (file: File) => void;
}

const BackgroundColorGradientTab: React.FC<Pick<BackgroundTabProps, "bg" | "currentTab" | "swatch" | "write">> = ({
  bg,
  currentTab,
  swatch,
  write,
}) => (
  <>
            {currentTab === "color" && bg.type === "color" ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(6, 1fr)",
                    gap: 6,
                  }}
                >
                  {COLOR_PRESETS.map((hex) => {
                    const isSelected = bg.color.toLowerCase() === hex.toLowerCase();
                    const isWhite = hex === "#FFFFFF";
                    return (
                      <button
                        key={hex}
                        type="button"
                        data-testid={`frame-color-preset-${hex.replace("#", "")}`}
                        aria-label={`Color ${hex}`}
                        aria-pressed={isSelected}
                        onClick={() => write({ background: { type: "color", color: hex } }, "frame:bg-color")}
                        style={{
                          width: "100%",
                          aspectRatio: "1",
                          padding: 0,
                          borderRadius: 8,
                          background: hex,
                          border: isSelected
                            ? "2px solid var(--accent-select)"
                            : isWhite
                              ? "1px solid var(--border-strong)"
                              : "1px solid rgba(255, 255, 255, 0.1)",
                          boxShadow: isSelected
                            ? "0 0 0 2px var(--bg-panel), 0 0 0 4px var(--accent-select)"
                            : "0 1px 2px rgba(0, 0, 0, 0.2)",
                          cursor: "pointer",
                          transition: "transform 0.1s ease, box-shadow 0.15s ease",
                        }}
                      />
                    );
                  })}
                  {/* Custom color picker swatch with conic rainbow gradient and '+' */}
                  <label
                    title="Custom color"
                    style={{
                      position: "relative",
                      width: "100%",
                      aspectRatio: "1",
                      borderRadius: 8,
                      background: "conic-gradient(from 0deg, #f43f5e, #eab308, #22c55e, #0ea5e9, #8b5cf6, #f43f5e)",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      cursor: "pointer",
                      overflow: "hidden",
                      border: "1px solid rgba(255, 255, 255, 0.2)",
                      boxShadow: "0 1px 2px rgba(0, 0, 0, 0.2)",
                    }}
                  >
                    <span
                      style={{
                        color: "#ffffff",
                        fontSize: 18,
                        fontWeight: 600,
                        lineHeight: 1,
                        textShadow: "0 1px 2px rgba(0, 0, 0, 0.6)",
                        pointerEvents: "none",
                      }}
                    >
                      +
                    </span>
                    <input
                      type="color"
                      data-testid="frame-bg-color-swatch"
                      value={swatch(bg.color)}
                      onChange={(e) => write({ background: { type: "color", color: e.target.value } }, "frame:bg-color")}
                      style={{
                        position: "absolute",
                        inset: -8,
                        width: "200%",
                        height: "200%",
                        opacity: 0,
                        cursor: "pointer",
                      }}
                    />
                  </label>
                </div>
                <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                  <span style={label}>Hex</span>
                  <input
                    aria-label="Background hex color"
                    data-testid="frame-bg-color-text"
                    style={{ ...textInput, flex: 1 }}
                    value={bg.color}
                    onChange={(e) => write({ background: { type: "color", color: e.target.value } }, "frame:bg-color")}
                  />
                </div>
              </div>
            ) : null}

            {/* GRADIENT TAB */}
            {currentTab === "gradient" && bg.type === "gradient" ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                <div style={{ display: "flex", gap: 10, alignItems: "flex-start", justifyContent: "space-between", flexWrap: "wrap" }}>
                  {/* Left: COLORS */}
                  <div style={{ display: "flex", flexDirection: "column", gap: 6, flex: "1 1 auto", minWidth: 64 }}>
                    <span style={{ fontSize: 10, fontWeight: 700, color: "var(--text-muted)", letterSpacing: "0.06em", textTransform: "uppercase" }}>
                      Colors
                    </span>
                    <GradientStopSwatch
                      labelText="Start"
                      ariaLabel="Gradient start color"
                      testId="frame-grad-start"
                      value={swatch(bg.start)}
                      onChange={(v) => write({ background: { ...bg, start: v } }, "frame:grad-start")}
                    />
                    <GradientStopSwatch
                      labelText="End"
                      ariaLabel="Gradient end color"
                      testId="frame-grad-end"
                      value={swatch(bg.end)}
                      onChange={(v) => write({ background: { ...bg, end: v } }, "frame:grad-end")}
                    />
                  </div>

                  {/* Right: DIRECTION */}
                  <div style={{ display: "flex", flexDirection: "column", gap: 6, flex: "1 1 auto", minWidth: 140 }}>
                    <span style={{ fontSize: 10, fontWeight: 700, color: "var(--text-muted)", letterSpacing: "0.06em", textTransform: "uppercase" }}>
                      Direction
                    </span>
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(5, 1fr)", gap: 4 }}>
                      {GRADIENT_DIRECTIONS.map((dir) => {
                        const isSelected = bg.direction === dir;
                        return (
                          <button
                            key={dir}
                            type="button"
                            data-testid={`frame-grad-dir-${dir.replace(/\s+/g, "-")}`}
                            title={dir}
                            aria-label={dir}
                            aria-pressed={isSelected}
                            onClick={() => write({ background: { ...bg, direction: dir } }, "frame:grad-direction")}
                            style={{
                              width: "100%",
                              maxWidth: 28,
                              aspectRatio: "1",
                              padding: 0,
                              borderRadius: 6,
                              border: isSelected ? "2px solid var(--accent-select)" : "1px solid var(--border-default)",
                              background: directionThumbnailCss(dir),
                              cursor: "pointer",
                              boxShadow: isSelected ? "0 0 0 1px var(--accent-select)" : "none",
                              transition: "background 0.15s ease, color 0.15s ease, border-color 0.15s ease, box-shadow 0.15s ease",
                            }}
                          />
                        );
                      })}
                    </div>
                    {/* Kept hidden select for programmatic test access */}
                    <select
                      data-testid="frame-grad-direction"
                      style={{ display: "none" }}
                      value={bg.direction}
                      onChange={(e) =>
                        write({ background: { ...bg, direction: e.target.value as GradientDirection } }, "frame:grad-direction")
                      }
                    >
                      {GRADIENT_DIRECTIONS.map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Gradient preview bar */}
                <div
                  data-testid="frame-gradient-preview"
                  style={{
                    borderRadius: 8,
                    border: "1px solid var(--border-default)",
                    height: 38,
                    background: gradientPreviewCss(bg.start, bg.end, bg.direction),
                  }}
                />

                {/* Apply Colors button */}
                <button
                  type="button"
                  data-testid="frame-grad-apply"
                  onClick={() => write({ background: { ...bg, start: bg.start, end: bg.end, direction: bg.direction } }, "frame:grad-apply")}
                  style={{
                    width: "100%",
                    background: "var(--accent-select)",
                    color: "#ffffff",
                    border: "none",
                    borderRadius: 8,
                    padding: "9px 16px",
                    fontSize: 13,
                    fontWeight: 600,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 8,
                    cursor: "pointer",
                    boxShadow: "0 2px 4px rgba(0, 0, 0, 0.25)",
                  }}
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="m14 12-8.5 8.5a2.12 2.12 0 1 1-3-3L11 9" />
                    <path d="M15 13 9 7l4-4 6 6-4 4Z" />
                    <path d="m18 10 2-2" />
                  </svg>
                  Apply Colors
                </button>
              </div>
            ) : null}

            {/* WALLPAPER TAB */}
  </>
);

const BackgroundMediaTab: React.FC<Pick<BackgroundTabProps, "bg" | "currentTab" | "dragging" | "setDragging" | "write" | "uploadBackground">> = ({
  bg,
  currentTab,
  dragging,
  setDragging,
  write,
  uploadBackground,
}) => (
  <>
            {currentTab === "wallpaper" && bg.type === "wallpaper" ? (
              <div data-testid="frame-wallpaper-grid" style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 6 }}>
                {Array.from({ length: WALLPAPER_COUNT }, (_, i) => i + 1).map((n) => {
                  const selected = bg.file === wallpaperFile(n);
                  return (
                    <button
                      key={n}
                      type="button"
                      data-testid={`frame-wallpaper-${n}`}
                      aria-pressed={selected}
                      onClick={() => write({ background: { type: "wallpaper", file: wallpaperFile(n) } })}
                      style={{
                        padding: 0,
                        background: "none",
                        border: selected ? "2px solid #FFE14D" : "1px solid #2A2A33",
                        borderRadius: 6,
                        overflow: "hidden",
                        cursor: "pointer",
                      }}
                    >
                      <img
                        src={`/${wallpaperThumb(n)}`}
                        alt={`Wallpaper ${n}`}
                        style={{ display: "block", width: "100%", aspectRatio: "16 / 9", objectFit: "cover" }}
                      />
                    </button>
                  );
                })}
              </div>
            ) : null}

            {/* IMAGE TAB */}
            {currentTab === "image" ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                {bg.type === "image" && bg.file ? (
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    <img
                      src={`/media/${bg.file}`}
                      alt="Current background preview"
                      style={{
                        width: "100%",
                        height: 120,
                        objectFit: "cover",
                        borderRadius: 8,
                        border: "1px solid var(--border-default)",
                      }}
                    />
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, minWidth: 0 }}>
                      <span
                        data-testid="frame-image-note"
                        style={{
                          fontSize: 12,
                          color: "var(--text-muted)",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                          flex: 1,
                          minWidth: 0,
                        }}
                      >
                        {bg.file}
                      </span>
                      <button
                        type="button"
                        className="ossclip-btn"
                        onClick={() => document.getElementById("frame-image-input")?.click()}
                        style={{ padding: "4px 10px", fontSize: 12, flexShrink: 0 }}
                      >
                        Replace Image
                      </button>
                    </div>
                  </div>
                ) : null}

                {/* Upload dropzone from image.png */}
                <div
                  role="button"
                  tabIndex={0}
                  aria-label="Upload background image"
                  data-testid="frame-image-dropzone"
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      (e.currentTarget.querySelector('input[type="file"]') as HTMLInputElement | null)?.click();
                    }
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragging(true);
                  }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragging(false);
                    const file = e.dataTransfer.files?.[0];
                    if (file) uploadBackground(file);
                  }}
                  onClick={() => document.getElementById("frame-image-input")?.click()}
                  style={{
                    border: dragging ? "2px dashed var(--accent-select)" : "2px dashed rgba(91, 140, 255, 0.4)",
                    borderRadius: 12,
                    padding: "24px 16px",
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 8,
                    cursor: "pointer",
                    background: dragging ? "rgba(91, 140, 255, 0.12)" : "rgba(91, 140, 255, 0.04)",
                    transition: "background 0.15s ease, color 0.15s ease, border-color 0.15s ease, box-shadow 0.15s ease",
                  }}
                >
                  <div
                    style={{
                      width: 44,
                      height: 44,
                      borderRadius: "50%",
                      background: "rgba(91, 140, 255, 0.15)",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <svg
                      width="24"
                      height="24"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="var(--accent-select)"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242" />
                      <path d="M12 12v9" />
                      <path d="m16 16-4-4-4 4" />
                    </svg>
                  </div>
                  <span style={{ fontSize: 13, fontWeight: 600, color: "var(--text-primary)" }}>
                    Upload Image
                  </span>
                  <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
                    PNG, JPG, GIF up to 10MB
                  </span>
                </div>
              </div>
            ) : null}
  </>
);

export const BackgroundTabPanels: React.FC<BackgroundTabProps> = (props) => (
  <>
    <BackgroundColorGradientTab
      bg={props.bg}
      currentTab={props.currentTab}
      swatch={props.swatch}
      write={props.write}
    />
    <BackgroundMediaTab
      bg={props.bg}
      currentTab={props.currentTab}
      dragging={props.dragging}
      setDragging={props.setDragging}
      write={props.write}
      uploadBackground={props.uploadBackground}
    />
  </>
);

