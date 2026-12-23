import React, { useState } from "react";
import {
  ZOOM_EASING_LABELS,
  ZOOM_REGION_DEFAULTS,
  ZOOM_SPEED_LABELS,
  ZoomEasingSchema,
  ZoomSpeedSchema,
  type ZoomEasing,
  type ZoomRegion,
  type ZoomSpeed,
} from "@clipyk/core/browser";
import { button, label, numberInput, row, section, type InspectorProps } from "./inspectorTypes";
import { blurActive } from "./inspectorHelpers";

const cardContainer: React.CSSProperties = {
  border: "1px solid var(--border-input)",
  borderRadius: 12,
  padding: 12,
  background: "#17181d",
  display: "flex",
  flexDirection: "column",
  gap: 12,
};

const speedTabsTrack: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(4, minmax(0, 1fr))",
  gap: 4,
  padding: 4,
  borderRadius: 12,
  background: "#101115",
  border: "1px solid #24262e",
};

const speedTabBtn = (active: boolean): React.CSSProperties => ({
  border: active ? "1px solid #3a3d49" : "1px solid transparent",
  borderRadius: 7,
  padding: "6px 4px",
  fontSize: 12,
  fontWeight: active ? 700 : 500,
  background: active ? "#262832" : "transparent",
  color: active ? "#ffffff" : "#9a9aa3",
  cursor: "pointer",
});

const deleteRegionButton: React.CSSProperties = {
  width: "100%",
  padding: "10px 12px",
  borderRadius: 10,
  border: "1px solid rgba(239, 68, 68, 0.25)",
  background: "rgba(239, 68, 68, 0.12)",
  color: "#f87171",
  fontWeight: 700,
  fontSize: 13,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  gap: 8,
  cursor: "pointer",
};

const ZoomSecInput: React.FC<{
  fieldLabel: string;
  ariaLabel: string;
  min: number;
  value: number;
  onValid: (v: number) => void;
}> = ({ fieldLabel, ariaLabel, min, value, onValid }) => (
  <div style={row}>
    <span style={label}>{fieldLabel}</span>
    <input
      type="number"
      aria-label={ariaLabel}
      step={0.1}
      min={min}
      style={numberInput}
      value={value}
      onChange={(e) => {
        const raw = e.target.value.trim();
        if (!raw) return;
        const v = Number(raw);
        if (Number.isFinite(v)) onValid(Math.round(v * 100) / 100);
      }}
    />
  </div>
);

const ZOOM_ARROW_DELTAS: Record<string, readonly [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

function clampZoomCoord(v: number): number {
  return Math.round(Math.max(0, Math.min(1, v)) * 100) / 100;
}

function handleZoomFocusKeyDown(
  e: React.KeyboardEvent,
  region: { x: number; y: number },
  patch: (next: { x?: number; y?: number }) => void,
): void {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    patch({ x: 0.5, y: 0.5 });
    return;
  }
  const delta = ZOOM_ARROW_DELTAS[e.key];
  if (!delta) return;
  e.preventDefault();
  const step = e.shiftKey ? 0.1 : 0.02;
  patch({
    x: clampZoomCoord(region.x + delta[0] * step),
    y: clampZoomCoord(region.y + delta[1] * step),
  });
}

export const ZoomRegionInspectorView: React.FC<{
  region: ZoomRegion;
  edits: InspectorProps["edits"];
  onClose: () => void;
  onSeekSec?: (sec: number) => void;
}> = ({ region, edits, onClose, onSeekSec }) => {
  const [expanded, setExpanded] = useState(true);

  const patch = (next: Partial<ZoomRegion>, coalesce?: string) => {
    edits.patchZoomRegion(region.id, next, coalesce);
  };

  const resetStyle = () => {
    patch({
      scale: ZOOM_REGION_DEFAULTS.scale,
      speed: ZOOM_REGION_DEFAULTS.speed,
      easing: ZOOM_REGION_DEFAULTS.easing,
    });
  };

  const pickFocusArea = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    patch({ x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100 });
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <span style={{ fontSize: 13, fontWeight: 700, color: "#ffffff" }}>Zoom region</span>
        <button type="button" style={button} onClick={onClose}>
          Done
        </button>
      </div>

      <div style={section}>
        <ZoomSecInput
          fieldLabel="Start (s)"
          ariaLabel="Zoom start seconds"
          min={0}
          value={region.startSec}
          onValid={(v) => {
            if (v >= 0 && v < region.endSec) patch({ startSec: v });
          }}
        />
        <ZoomSecInput
          fieldLabel="End (s)"
          ariaLabel="Zoom end seconds"
          min={0.2}
          value={region.endSec}
          onValid={(v) => {
            if (v > region.startSec) patch({ endSec: v });
          }}
        />
        {onSeekSec ? (
          <button
            type="button"
            style={button}
            onClick={() => {
              blurActive();
              onSeekSec(region.startSec);
            }}
          >
            Jump to Zoom Start
          </button>
        ) : null}
      </div>

      <div style={section}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span style={label}>Focus Area</span>
          <span style={{ fontSize: 11, color: "#9a9aa3" }}>
            {Math.round(region.x * 100)}%, {Math.round(region.y * 100)}%
          </span>
        </div>
        <div
          role="button"
          tabIndex={0}
          aria-label={`Select zoom focus area (${Math.round(region.x * 100)}%, ${Math.round(region.y * 100)}%)`}
          data-testid="zoom-focus-pad"
          onClick={pickFocusArea}
          onKeyDown={(e) => handleZoomFocusKeyDown(e, region, patch)}
          style={{
            position: "relative",
            width: "100%",
            aspectRatio: "16 / 9",
            borderRadius: 8,
            border: "1px solid #2e303b",
            background:
              "radial-gradient(circle at center, rgba(59,130,246,0.14), rgba(16,17,21,0.95))",
            cursor: "crosshair",
            overflow: "hidden",
          }}
        >
          <div
            style={{
              position: "absolute",
              left: `${region.x * 100}%`,
              top: `${region.y * 100}%`,
              width: 18,
              height: 18,
              borderRadius: "50%",
              border: "2px solid #3b82f6",
              background: "rgba(59,130,246,0.35)",
              transform: "translate(-50%, -50%)",
              pointerEvents: "none",
            }}
          />
        </div>
      </div>

      <div style={cardContainer} data-testid="zoom-animation-card">
        <div
          style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ color: "#3b82f6", fontSize: 16, fontWeight: 700 }} aria-hidden>
              ⇄
            </span>
            <div>
              <div style={{ fontSize: 13, fontWeight: 700, color: "#ffffff" }}>
                Animation &amp; level
              </div>
              <div style={{ fontSize: 11, color: "#9a9aa3" }}>Adjust transition and zoom level</div>
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <button
              type="button"
              data-testid="zoom-reset-style"
              style={{ ...button, padding: "2px 8px", fontSize: 11 }}
              onClick={resetStyle}
              title="Reset speed, easing, and zoom level to default"
            >
              Reset
            </button>
            <button
              type="button"
              data-testid="zoom-toggle-expand"
              aria-label={expanded ? "Collapse Animation & level" : "Expand Animation & level"}
              style={{ ...button, padding: "2px 7px", fontSize: 12 }}
              onClick={() => setExpanded((v) => !v)}
            >
              {expanded ? "▾" : "▸"}
            </button>
          </div>
        </div>

        {expanded ? (
          <>
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <span style={label}>Speed</span>
              <div
                style={speedTabsTrack}
                role="tablist"
                aria-label="Zoom animation speed"
                onKeyDown={(e) => {
                  const opts = ZoomSpeedSchema.options;
                  const idx = opts.indexOf(region.speed);
                  let nextIdx: number | null = null;
                  if (e.key === "ArrowRight") nextIdx = (idx + 1) % opts.length;
                  else if (e.key === "ArrowLeft") nextIdx = (idx - 1 + opts.length) % opts.length;
                  else if (e.key === "Home") nextIdx = 0;
                  else if (e.key === "End") nextIdx = opts.length - 1;
                  if (nextIdx === null) return;
                  e.preventDefault();
                  const nextSpeed = opts[nextIdx];
                  if (nextSpeed === undefined) return;
                  patch({ speed: nextSpeed });
                  e.currentTarget
                    .querySelector<HTMLElement>(`[data-testid="zoom-speed-${nextSpeed}"]`)
                    ?.focus();
                }}
              >
                {ZoomSpeedSchema.options.map((sp: ZoomSpeed) => {
                  const active = region.speed === sp;
                  return (
                    <button
                      key={sp}
                      type="button"
                      role="tab"
                      tabIndex={active ? 0 : -1}
                      aria-selected={active}
                      data-testid={`zoom-speed-${sp}`}
                      style={speedTabBtn(active)}
                      onClick={() => patch({ speed: sp })}
                    >
                      {ZOOM_SPEED_LABELS[sp]}
                    </button>
                  );
                })}
              </div>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <span style={label}>Style (Easing)</span>
              <select
                aria-label="Zoom easing style"
                data-testid="zoom-easing-select"
                style={{ ...numberInput, width: "100%", padding: "7px 10px" }}
                value={region.easing}
                onChange={(e) => patch({ easing: e.target.value as ZoomEasing })}
              >
                {ZoomEasingSchema.options.map((ez: ZoomEasing) => (
                  <option key={ez} value={ez}>
                    {ZOOM_EASING_LABELS[ez]}
                  </option>
                ))}
              </select>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <div
                style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}
              >
                <span style={label}>Zoom Level</span>
                <span
                  data-testid="zoom-level-readout"
                  style={{ fontSize: 12, fontWeight: 700, color: "#3b82f6" }}
                >
                  {region.scale.toFixed(1)}x
                </span>
              </div>
              <input
                type="range"
                aria-label="Zoom Level"
                data-testid="zoom-level-slider"
                min={1}
                max={3}
                step={0.1}
                value={region.scale}
                onChange={(e) =>
                  patch(
                    { scale: Math.round(Number(e.target.value) * 10) / 10 },
                    `zoom-scale:${region.id}`,
                  )
                }
                style={{ width: "100%", accentColor: "#3b82f6" }}
              />
            </div>
          </>
        ) : null}
      </div>

      <button
        type="button"
        data-testid="zoom-delete-region"
        style={deleteRegionButton}
        onClick={() => {
          edits.deleteZoomRegion(region.id);
          onClose();
        }}
      >
        <svg
          aria-hidden="true"
          width="13"
          height="13"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M3 6h18" />
          <path d="M8 6V4h8v2" />
          <path d="M19 6l-1 14H6L5 6" />
        </svg>
        <span>Delete region</span>
      </button>
    </div>
  );
};
