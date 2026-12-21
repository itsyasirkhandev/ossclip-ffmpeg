import React from "react";
import { overlayMediaUrl, type OverlayMarker } from "./overlayLane";
import { timeAtX } from "./timing";
import type { TimelineProps, TimelineState } from "./timelineState";
import {
  NO_SUGGESTIONS,
  OVERLAY_COLOR,
  overlayChip,
  overlayLane,
  overlayThumb,
  suggestionChip,
  suggestionLabel,
} from "./timelineStyles";

function overlayChipTitle(m: OverlayMarker, word: number): string {
  const suffix = [
    m.removed ? " · removed (restore it in the panel)" : "",
    m.added ? " · added by you" : "",
  ].join("");
  return `${m.name} · ${m.look} · word ${word}${suffix}. Drag to another word.`;
}

function overlayChipBounds(m: OverlayMarker, atSec: number, durationSec: number) {
  if (durationSec <= 0) return { leftPct: 0, widthPct: 0 };
  const leftPct = Math.min(100, Math.max(0, (atSec / durationSec) * 100));
  const widthPct = Math.min(100 - leftPct, ((m.endSec - m.atSec) / durationSec) * 100);
  return { leftPct, widthPct };
}

function overlayChipStyle(
  m: OverlayMarker,
  atSec: number,
  durationSec: number,
  selected: boolean,
  dragging: boolean,
): React.CSSProperties {
  const { leftPct, widthPct } = overlayChipBounds(m, atSec, durationSec);
  const dashed = m.removed || m.added;
  const elevated = selected || dragging;
  return {
    ...overlayChip,
    left: `${leftPct}%`,
    width: `${widthPct}%`,
    borderColor: selected ? "#5b8cff" : OVERLAY_COLOR,
    opacity: m.removed ? 0.4 : 1,
    borderStyle: dashed ? "dashed" : "solid",
    zIndex: elevated ? 3 : 2,
  };
}

const TimelineOverlayChip: React.FC<{
  m: OverlayMarker;
  durationSec: number;
  selected: boolean;
  drag: { id: string; word: number; atSec: number } | null;
  onSelectOverlay?: (id: string | null) => void;
  overlayPressRef: React.MutableRefObject<{
    marker: OverlayMarker;
    startX: number;
    moved: boolean;
  } | null>;
}> = ({ m, durationSec, selected, drag, onSelectOverlay, overlayPressRef }) => {
  const dragging = drag?.id === m.id;
  const atSec = dragging ? drag.atSec : m.atSec;
  return (
    <div
      role="presentation"
      data-testid={`overlay-chip-${m.id}`}
      data-removed={m.removed ? "true" : undefined}
      data-selected={selected ? "true" : undefined}
      title={overlayChipTitle(m, dragging ? drag.word : m.word)}
      onMouseDown={(e) => {
        if (e.button === 2) return;
        e.stopPropagation();
        e.preventDefault();
        onSelectOverlay?.(m.id);
        overlayPressRef.current = { marker: m, startX: e.clientX, moved: false };
      }}
      style={overlayChipStyle(m, atSec, durationSec, selected, dragging)}
    >
      <img
        src={overlayMediaUrl(m.file)}
        alt=""
        width={40}
        height={20}
        draggable={false}
        style={{ ...overlayThumb, outline: "1px solid oklch(1 0 0 / 0.1)", outlineOffset: -1 }}
      />
    </div>
  );
};

export const TimelineOverlayLane: React.FC<{ props: TimelineProps; s: TimelineState }> = ({
  props,
  s,
}) => {
  const {
    overlayMarkers = null,
    overlaySelected = null,
    onSelectOverlay,
    onAddOverlayAt,
    suggestionChips = NO_SUGGESTIONS,
    onOpenSuggestion,
    durationSec,
  } = props;
  const { overlayDrag, overlayPressRef, setOverlayMenu, trackRef } = s;
  if (overlayMarkers === null) return null;
  return (
    <div
      data-testid="overlay-lane"
      style={overlayLane}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        const r = trackRef.current?.getBoundingClientRect();
        if (!r || durationSec <= 0 || !onAddOverlayAt) return;
        setOverlayMenu({
          x: e.clientX,
          y: e.clientY,
          sec: timeAtX(e.clientX, r.left, r.width, durationSec),
        });
      }}
    >
      {overlayMarkers.map((m) => (
        <TimelineOverlayChip
          key={m.id}
          m={m}
          durationSec={durationSec}
          selected={overlaySelected === m.id}
          drag={overlayDrag}
          onSelectOverlay={onSelectOverlay}
          overlayPressRef={overlayPressRef}
        />
      ))}
      {suggestionChips.map((c) => {
        const leftPct =
          durationSec > 0 ? Math.min(100, Math.max(0, (c.atSec / durationSec) * 100)) : 0;
        return (
          <button
            type="button"
            key={`suggestion:${c.id}`}
            data-testid={`logo-suggestion-${c.id}`}
            title={`${c.name}? Not in your library. Click to pick a logo, skip, or paste your own.`}
            onMouseDown={(e) => {
              if (e.button === 2) return;
              e.stopPropagation();
              e.preventDefault();
            }}
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              onOpenSuggestion?.(c.id, { left: r.left, top: r.top });
            }}
            style={{ ...suggestionChip, left: `${leftPct}%` }}
          >
            <span style={suggestionLabel}>{c.name}</span>
            <span style={{ fontWeight: 700 }}>?</span>
          </button>
        );
      })}
    </div>
  );
};
