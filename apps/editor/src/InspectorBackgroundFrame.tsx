import React from "react";
import {
  defaultFrameStyle,
  FRAME_STYLE_DEFAULTS,
  parseCssColor,
  wallpaperFile,
  type Background,
  type FrameStyle,
} from "@ossclip/core/browser";
import type { useEdits } from "./useEdits";
import { button, label, row, section, textInput, type BackgroundKind } from "./inspectorTypes";
import { backgroundTabFor, blurActive, gradientPreviewCss } from "./inspectorHelpers";
import {
  FrameCard,
  GlyphBackground,
  GlyphBorder,
  GlyphPadding,
  GlyphShadow,
  SliderField,
} from "./InspectorFields";
import { BackgroundTabPanels } from "./InspectorBackgroundTabs";

const FrameStyleCards: React.FC<{
  base: FrameStyle;
  open: { background: boolean; padding: boolean; shadow: boolean; border: boolean };
  setCard: (id: "background" | "padding" | "shadow" | "border") => void;
  write: (patch: Partial<FrameStyle>, coalesce?: string) => void;
  colorRow: (title: string, css: string, apply: (v: string) => void, testId: string) => React.ReactNode;
  resetPadding: () => void;
  resetShadow: () => void;
  resetBorder: () => void;
  onRemove: () => void;
}> = ({ base, open, setCard, write, colorRow, resetPadding, resetShadow, resetBorder, onRemove }) => (
  <>
          <FrameCard
            testId="frame-card-padding"
            title="Padding"
            hint="Space around your video content"
            glyph={<GlyphPadding />}
            open={open.padding}
            onToggle={() => setCard("padding")}
            onReset={resetPadding}
          >
            <SliderField
              id="padding"
              label="Padding"
              value={base.padding}
              min={0}
              max={30}
              step={0.5}
              unit="%"
              dragStep={0.1}
              onCommit={(v) => write({ padding: v }, "frame:padding")}
            />
          </FrameCard>

          <FrameCard
            testId="frame-card-shadow"
            title="Shadow"
            hint="Add depth with drop shadows"
            glyph={<GlyphShadow />}
            open={open.shadow}
            onToggle={() => setCard("shadow")}
            onReset={resetShadow}
          >
            <SliderField
              id="shadowBlur"
              label="Blur"
              value={base.shadowBlur}
              min={0}
              max={200}
              step={1}
              unit="px"
              dragStep={1}
              onCommit={(v) => write({ shadowBlur: v }, "frame:shadowBlur")}
            />
            {/* Offset X/Y stacked, NOT the usual pairGrid: the sidebar is
                260px, so a two-up row leaves ~110px per cell and the label
                plus a 64px readout pushed the Y slider past the card edge
                (seen in the e2e screenshot, not predicted). */}
            <SliderField
              id="shadowOffsetX"
              label="Offset X"
              value={base.shadowOffsetX}
              min={-200}
              max={200}
              step={1}
              unit="px"
              dragStep={1}
              onCommit={(v) => write({ shadowOffsetX: v }, "frame:shadowOffsetX")}
            />
            <SliderField
              id="shadowOffsetY"
              label="Offset Y"
              value={base.shadowOffsetY}
              min={-200}
              max={200}
              step={1}
              unit="px"
              dragStep={1}
              onCommit={(v) => write({ shadowOffsetY: v }, "frame:shadowOffsetY")}
            />
            {colorRow("Color", base.shadowColor, (v) => write({ shadowColor: v }, "frame:shadowColor"), "frame-shadow-color")}
            {/* Stored 0..1, shown and scrubbed 0..100 like every other readout
                here: "80%" is what the reference design shows, and the /100
                keeps the schema's own bounds the only unit conversion. */}
            <SliderField
              id="shadowOpacity"
              label="Opacity"
              value={Math.round(base.shadowOpacity * 100)}
              min={0}
              max={100}
              step={1}
              unit="%"
              dragStep={1}
              onCommit={(v) => write({ shadowOpacity: v / 100 }, "frame:shadowOpacity")}
            />
          </FrameCard>

          <FrameCard
            testId="frame-card-border"
            title="Border"
            hint="Frame your video with a border"
            glyph={<GlyphBorder />}
            open={open.border}
            onToggle={() => setCard("border")}
            onReset={resetBorder}
          >
            <SliderField
              id="radius"
              label="Radius"
              value={base.radius}
              min={0}
              max={100}
              step={0.5}
              unit="px"
              dragStep={0.5}
              onCommit={(v) => write({ radius: v }, "frame:radius")}
            />
            <SliderField
              id="borderWidth"
              label="Thickness"
              value={base.borderWidth}
              min={0}
              max={20}
              step={0.5}
              unit="px"
              dragStep={0.1}
              onCommit={(v) => write({ borderWidth: v }, "frame:borderWidth")}
            />
            {colorRow("Color", base.borderColor, (v) => write({ borderColor: v }, "frame:borderColor"), "frame-border-color")}
          </FrameCard>

          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <button
              type="button"
              data-testid="frame-reset-background"
              style={{ ...button, borderColor: "#2A2A33", color: "#EDEDF2" }}
              onClick={() => write({ background: defaultFrameStyle().background })}
            >
              Reset background
            </button>
            <button
              type="button"
              data-testid="frame-reset-frame"
              style={{ ...button, borderColor: "#2A2A33", color: "#EDEDF2" }}
              onClick={() => write({ ...FRAME_STYLE_DEFAULTS })}
            >
              Reset frame
            </button>
            <button
              type="button"
              data-testid="frame-remove"
              style={{ ...button, borderColor: "#2A2A33", color: "#FFE14D" }}
              onClick={onRemove}
            >
              Remove
            </button>
          </div>
  </>
);


export const BackgroundFrameSection: React.FC<{ edits: ReturnType<typeof useEdits> }> = ({ edits }) => {
  const [open, setOpen] = React.useState({
    background: true,
    padding: false,
    shadow: false,
    border: false,
  });
  const setCard = (id: keyof typeof open): void => setOpen((o) => ({ ...o, [id]: !o[id] }));

  const fs = edits.doc.frameStyle;
  const active = fs !== undefined;
  const base: FrameStyle = fs ?? defaultFrameStyle();
  const write = (patch: Partial<FrameStyle>, coalesce?: string): void =>
    edits.setFrameStyle({ ...base, ...patch }, coalesce);
  const bg = base.background;

  const [selectedTab, setSelectedTab] = React.useState<BackgroundKind | null>(null);
  const [dragging, setDragging] = React.useState(false);

  const currentTab: BackgroundKind = selectedTab ?? backgroundTabFor(bg.type);

  // `<input type="color">` only speaks #rrggbb, but borderColor and
  // shadowColor are stored as `rgba(...)` — fall back to white rather
  // than an invalid value the control would silently ignore.
  const swatch = (css: string): string => {
    const c = parseCssColor(css);
    if (!c) return "#ffffff";
    const h = (n: number) => n.toString(16).padStart(2, "0");
    return `#${h(c.r)}${h(c.g)}${h(c.b)}`;
  };
  const seedBackground = (kind: "color" | "gradient" | "wallpaper"): Background => {
    switch (kind) {
      case "color":
        return { type: "color", color: "#ffffff" };
      case "gradient":
        return { type: "gradient", start: "#6366f1", end: "#9ca9ff", direction: "to bottom" };
      case "wallpaper":
        return { type: "wallpaper", file: wallpaperFile(1) };
    }
  };
  // A tab click turns the feature ON or switches what it shows; the footer's
  // Remove is the way back to a plain full-bleed video.
  const selectBackground = (kind: BackgroundKind): void => {
    setSelectedTab(kind);
    if (kind === "image") {
      if (!active) {
        edits.setFrameStyle(defaultFrameStyle());
      }
      return;
    }
    edits.setFrameStyle({
      ...(active ? base : defaultFrameStyle()),
      background: seedBackground(kind),
    });
  };
  const uploadBackground = (file: File): void => {
    const reader = new FileReader();
    reader.onerror = () => console.warn(`ossclip: could not read ${file.name}`);
    reader.onload = () => {
      void (async () => {
        const res = await fetch("/api/frame-background", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: file.name, data: String(reader.result) }),
        });
        if (!res.ok) {
          console.warn(`ossclip: background upload failed (${res.status})`);
          return;
        }
        const { file: stored } = (await res.json()) as { file: string };
        write({ background: { type: "image", file: stored } });
      })();
    };
    reader.readAsDataURL(file);
  };
  const TABS: ReadonlyArray<readonly [BackgroundKind, string]> = [
    ["wallpaper", "Wallpaper"],
    ["color", "Color"],
    ["gradient", "Gradient"],
    ["image", "Image"],
  ];
  const colorRow = (
    title: string,
    css: string,
    apply: (v: string) => void,
    testId: string,
  ): React.ReactNode => (
    <div style={row}>
      <span style={label}>{title}</span>
      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <input
          type="color"
          aria-label={`${title} color`}
          data-testid={`${testId}-swatch`}
          value={swatch(css)}
          onChange={(e) => apply(e.target.value)}
          style={{
            width: 28,
            height: 28,
            border: "1px solid #2A2A33",
            borderRadius: 6,
            padding: 0,
            background: "none",
            flexShrink: 0,
          }}
        />
        <input
          aria-label={`${title} color value`}
          data-testid={`${testId}-text`}
          style={{ ...textInput, flex: 1, minWidth: 0 }}
          value={css}
          onChange={(e) => apply(e.target.value)}
        />
      </div>
    </div>
  );
  const resetPadding = (): void => write({ padding: FRAME_STYLE_DEFAULTS.padding });
  const resetShadow = (): void =>
    write({
      shadowBlur: FRAME_STYLE_DEFAULTS.shadowBlur,
      shadowOffsetX: FRAME_STYLE_DEFAULTS.shadowOffsetX,
      shadowOffsetY: FRAME_STYLE_DEFAULTS.shadowOffsetY,
      shadowColor: FRAME_STYLE_DEFAULTS.shadowColor,
      shadowOpacity: FRAME_STYLE_DEFAULTS.shadowOpacity,
    });
  const resetBorder = (): void =>
    write({
      radius: FRAME_STYLE_DEFAULTS.radius,
      borderWidth: FRAME_STYLE_DEFAULTS.borderWidth,
      borderColor: FRAME_STYLE_DEFAULTS.borderColor,
    });

  return (
    <div style={section} data-testid="frame-section">
      <span style={label}>Background &amp; frame</span>

      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "2px 0",
        }}
      >
        <span style={{ fontSize: 13, fontWeight: 500, color: "var(--text-primary)" }}>
          Enable background
        </span>
        <label className="ossclip-switch" data-testid="frame-enable-switch">
          <input
            type="checkbox"
            role="switch"
            {...({ switch: "" } as Record<string, string>)}
            data-testid="frame-enable-toggle"
            aria-checked={active}
            checked={active}
            onChange={(e) => {
              if (e.target.checked) {
                edits.setFrameStyle(defaultFrameStyle());
              } else {
                setSelectedTab(null);
                edits.setFrameStyle(undefined);
              }
            }}
          />
          <span
            className="ossclip-switch-track"
            style={{
              background: active ? "var(--accent-select)" : "var(--bg-input)",
              borderColor: active ? "var(--accent-select)" : "var(--border-default)",
            }}
          >
            <span
              className="ossclip-switch-thumb"
              style={{
                transform: active ? "translateX(16px)" : "translateX(0px)",
                background: active ? "#ffffff" : "var(--text-muted)",
              }}
            />
          </span>
        </label>
      </div>

      {!active ? (
        <div style={{ fontSize: 12, color: "var(--text-muted)", lineHeight: 1.4 }} data-testid="frame-off-hint">
          Turn on to frame your video with wallpapers, solid colors, gradients, padding, shadows, and borders.
        </div>
      ) : (
        <>
          <FrameCard
            testId="frame-card-background"
            title="Background"
            hint="Choose how your video background looks"
            glyph={<GlyphBackground />}
            open={open.background}
            onToggle={() => setCard("background")}
          >
            {/* Responsive intrinsic pill tabs */}
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: 4,
                background: "var(--bg-input)",
                padding: 3,
                borderRadius: 8,
                border: "1px solid var(--border-default)",
              }}
            >
              {TABS.map(([id, text]) => {
                const isSelected = active && currentTab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    data-testid={`frame-tab-${id}`}
                    style={{
                      flex: "1 1 auto",
                      minWidth: "fit-content",
                      borderRadius: 9999,
                      padding: "5px 10px",
                      fontSize: 12,
                      fontWeight: isSelected ? 600 : 500,
                      textAlign: "center",
                      whiteSpace: "nowrap",
                      background: isSelected ? "var(--bg-elevated)" : "transparent",
                      color: isSelected ? "var(--text-primary)" : "var(--text-muted)",
                      border: isSelected ? "1px solid var(--border-strong)" : "1px solid transparent",
                      boxShadow: isSelected ? "0 1px 3px rgba(0, 0, 0, 0.4)" : "none",
                      cursor: "pointer",
                      transition: "background 0.15s ease, color 0.15s ease, border-color 0.15s ease, box-shadow 0.15s ease",
                    }}
                    onClick={() => selectBackground(id)}
                  >
                    {text}
                  </button>
                );
              })}
            </div>

            <input
              id="frame-image-input"
              data-testid="frame-image-input"
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif"
              style={{ display: "none" }}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) uploadBackground(file);
              }}
            />

            {/* COLOR TAB */}
            <BackgroundTabPanels
              bg={bg}
              currentTab={currentTab}
              dragging={dragging}
              setDragging={setDragging}
              swatch={swatch}
              write={write}
              uploadBackground={uploadBackground}
            />
          </FrameCard>

          <FrameStyleCards
            base={base}
            open={open}
            setCard={setCard}
            write={write}
            colorRow={colorRow}
            resetPadding={resetPadding}
            resetShadow={resetShadow}
            resetBorder={resetBorder}
            onRemove={() => edits.setFrameStyle(undefined)}
          />
        </>
      )}
    </div>
  );
};

