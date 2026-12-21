import { handleBlurBlockKey } from "./timelineDrag";
import React from "react";
import type { Redaction, ResolvedRedaction } from "@clipyk/core/browser";
import { removalSeams, type RemovalSeam } from "./cleanup";
import type { SfxMarker } from "./sfxLane";
import type { useEdits } from "./useEdits";
import { formatTimecode } from "./timing";
import {
  EMPTY_CLEANUP,
  EMPTY_REDACTIONS,
  EMPTY_RESOLVED_REDACTIONS,
  EMPTY_SPANS,
  type TimelineProps,
  type TimelineState,
} from "./timelineState";
import {
  BLUR_COLOR,
  blurBlock,
  blurBlockLabel,
  blurLane,
  clampPct,
  edgeHandle,
  keptBand,
  laneControls,
  laneStatus,
  markerChip,
  OVERLAY_COLOR,
  markerLane,
  SFX_COLOR,
  sfxDiamond,
  sfxLane,
  sfxMarkerHit,
  zoomBar,
  zoomButton,
  zoomHint,
  zoomLabel,
} from "./timelineStyles";

type MatchFn = NonNullable<TimelineProps["onFindOverlayMatches"]>;

const TimelineOverlayMatchControls: React.FC<{
  overlayMatching: boolean;
  setOverlayMatching: (v: boolean) => void;
  overlayMatchStatus: string | null;
  setOverlayMatchStatus: (v: string | null) => void;
  overlaySkippedRemoved: number;
  setOverlaySkippedRemoved: (v: number) => void;
  onFindOverlayMatches: MatchFn;
}> = ({
  overlayMatching,
  setOverlayMatching,
  overlayMatchStatus,
  setOverlayMatchStatus,
  overlaySkippedRemoved,
  setOverlaySkippedRemoved,
  onFindOverlayMatches,
}) => {
  const runMatch = async (includeRemoved: boolean) => {
    setOverlayMatching(true);
    try {
      const outcome = await onFindOverlayMatches(
        includeRemoved ? { includeRemoved: true } : undefined,
      );
      if (typeof outcome === "string") {
        setOverlayMatchStatus(outcome);
        setOverlaySkippedRemoved(0);
      } else {
        setOverlayMatchStatus(outcome.message);
        setOverlaySkippedRemoved(outcome.skippedRemoved);
      }
    } finally {
      setOverlayMatching(false);
    }
  };
  return (
    <>
      <button
        type="button"
        data-testid="overlay-find-matches"
        style={{
          ...zoomButton,
          width: "auto",
          padding: "0 6px",
          color: OVERLAY_COLOR,
          borderColor: OVERLAY_COLOR,
        }}
        disabled={overlayMatching}
        title="Place the first spoken mention of every library entry not already placed or removed"
        onClick={() => void runMatch(false)}
      >
        {overlayMatching ? "matching…" : "Find library matches"}
      </button>
      <span
        data-testid="overlay-match-status"
        role="status"
        style={
          overlayMatchStatus === null
            ? {
                ...laneStatus,
                position: "absolute",
                width: 1,
                height: 1,
                overflow: "hidden",
                clipPath: "inset(50%)",
                whiteSpace: "nowrap",
              }
            : laneStatus
        }
      >
        {overlayMatchStatus ?? ""}
      </span>
      {overlaySkippedRemoved > 0 ? (
        <button
          type="button"
          data-testid="overlay-rematch-removed"
          style={{
            ...zoomButton,
            width: "auto",
            padding: "0 6px",
            color: OVERLAY_COLOR,
            borderColor: OVERLAY_COLOR,
          }}
          disabled={overlayMatching}
          title="Re-match and restore library entries you previously removed from this timeline"
          onClick={() => void runMatch(true)}
        >
          Re-match removed ({overlaySkippedRemoved})
        </button>
      ) : null}
    </>
  );
};

const ZoomRegionButtons: React.FC<{
  onAddZoom?: () => void;
  onAutoZoom?: () => void;
}> = ({ onAddZoom, onAutoZoom }) => (
  <>
    {onAddZoom ? (
      <button
        type="button"
        data-testid="add-zoom-btn"
        style={{
          ...zoomButton,
          width: "auto",
          padding: "0 6px",
          color: "#60a5fa",
          borderColor: "#3b82f6",
        }}
        onClick={onAddZoom}
        title="Add a zoom region at the playhead"
      >
        + Zoom
      </button>
    ) : null}
    {onAutoZoom ? (
      <button
        type="button"
        data-testid="auto-zoom-btn"
        style={{
          ...zoomButton,
          width: "auto",
          padding: "0 6px",
          color: "#93c5fd",
          borderColor: "#2563eb",
        }}
        onClick={onAutoZoom}
        title="Auto-generate zoom regions at key moments"
      >
        Auto Zoom
      </button>
    ) : null}
  </>
);

const SfxPreviewButton: React.FC<{
  sfxPreview: boolean;
  setSfxPreview: React.Dispatch<React.SetStateAction<boolean>>;
}> = ({ sfxPreview, setSfxPreview }) => (
  <button
    type="button"
    data-testid="sfx-preview-toggle"
    style={{
      ...zoomButton,
      width: "auto",
      padding: "0 6px",
      color: sfxPreview ? SFX_COLOR : "#9A9AA3",
      borderColor: sfxPreview ? SFX_COLOR : "#2A2A33",
    }}
    aria-pressed={sfxPreview}
    onClick={() => setSfxPreview((v) => !v)}
    title={
      sfxPreview
        ? "Sound effects play with the preview. Click to mute them."
        : "Sound effects are muted in the preview. Click to hear them."
    }
  >
    {sfxPreview ? "♪ sfx on" : "♪ sfx off"}
  </button>
);

const TimelineLaneControls: React.FC<{ props: TimelineProps; s: TimelineState }> = ({
  props,
  s,
}) => (
  <div style={laneControls}>
    {props.overlayMarkers != null && props.onFindOverlayMatches ? (
      <TimelineOverlayMatchControls
        overlayMatching={s.overlayMatching}
        setOverlayMatching={s.setOverlayMatching}
        overlayMatchStatus={s.overlayMatchStatus}
        setOverlayMatchStatus={s.setOverlayMatchStatus}
        overlaySkippedRemoved={s.overlaySkippedRemoved}
        setOverlaySkippedRemoved={s.setOverlaySkippedRemoved}
        onFindOverlayMatches={props.onFindOverlayMatches}
      />
    ) : null}
    <ZoomRegionButtons onAddZoom={props.onAddZoom} onAutoZoom={props.onAutoZoom} />
    {props.sfxMarkers == null ? null : (
      <SfxPreviewButton sfxPreview={s.sfxPreview} setSfxPreview={s.setSfxPreview} />
    )}
  </div>
);

export const TimelineZoomBar: React.FC<{ props: TimelineProps; s: TimelineState }> = ({
  props,
  s,
}) => {
  const { zoom, applyZoom } = s;
  return (
    <div style={zoomBar}>
      <TimelineLaneControls props={props} s={s} />
      {/* Zoom controls (R14 §53), always visible so the feature is
        discoverable — buttons anchor about the viewport centre,
        ctrl/cmd+wheel about the cursor. */}
      <span style={zoomHint}>ctrl+scroll to zoom</span>
      <button
        data-testid="zoom-out"
        style={zoomButton}
        onClick={() => applyZoom(zoom / 2)}
        disabled={zoom <= 1}
        title="Zoom out (ctrl/cmd + scroll on the timeline)"
      >
        −
      </button>
      <span data-testid="zoom-level" style={zoomLabel}>
        {Math.round(zoom * 10) / 10}×
      </span>
      <button
        data-testid="zoom-in"
        style={zoomButton}
        onClick={() => applyZoom(zoom * 2)}
        disabled={zoom >= 16}
        title="Zoom in (ctrl/cmd + scroll on the timeline)"
      >
        +
      </button>
      <button
        data-testid="zoom-fit"
        style={{ ...zoomButton, width: "auto", padding: "0 8px" }}
        onClick={() => applyZoom(1)}
        disabled={zoom <= 1}
        title="Fit the whole clip in view"
      >
        fit
      </button>
    </div>
  );
};

function removalSeamTitle(seam: RemovalSeam): string {
  if (seam.vetoed) return `${seam.label}: kept, playing in the preview (click to re-remove)`;
  if (seam.vetoable) return `${seam.label}: click to keep this (preview updates immediately)`;
  return seam.label;
}

function removalSeamStyle(seam: RemovalSeam, leftPct: number): React.CSSProperties {
  const visual = seam.vetoed
    ? {
        background: "transparent",
        border: `1px dashed ${seam.color}`,
        color: seam.color,
        opacity: 0.7,
      }
    : { background: `${seam.color}30`, border: `1px solid ${seam.color}`, color: "#EDEDF2" };
  return {
    ...markerChip,
    ...(seam.vetoable ? { cursor: "pointer" } : {}),
    left: `${leftPct}%`,
    ...(leftPct > 90 ? { transform: "translateX(-100%)" } : {}),
    marginLeft: seam.stackIndex * 10,
    zIndex: 2 + seam.stackIndex,
    ...visual,
  };
}

const RemovalSeamChip: React.FC<{
  seam: RemovalSeam;
  durationSec: number;
  edits: ReturnType<typeof useEdits>;
  onRevived: TimelineProps["onRevived"];
  setChipMenu: TimelineState["setChipMenu"];
}> = ({ seam, durationSec, edits, onRevived, setChipMenu }) => {
  const leftPct = clampPct(seam.outSec, durationSec);
  const handlers = seam.vetoable
    ? {
        onMouseDown: (e: React.MouseEvent) => {
          if (e.button === 2) return;
          e.stopPropagation();
          e.preventDefault();
          edits.toggleKept(seam.srcIn, seam.srcOut);
          if (!seam.vetoed) onRevived?.(seam.srcIn, seam.srcOut);
        },
        onContextMenu: (e: React.MouseEvent) => {
          e.preventDefault();
          e.stopPropagation();
          setChipMenu({ x: e.clientX, y: e.clientY, seam });
        },
      }
    : {};
  return (
    <div
      data-testid={`timeline-removal-${seam.srcIn}-${seam.srcOut}`}
      {...(seam.vetoed ? { "data-vetoed": "true" } : {})}
      title={removalSeamTitle(seam)}
      {...handlers}
      style={removalSeamStyle(seam, leftPct)}
    >
      {seam.vetoed ? `kept · ${seam.label}` : seam.label}
    </div>
  );
};

export const TimelineRemovalLane: React.FC<{ props: TimelineProps; s: TimelineState }> = ({
  props,
  s,
}) => {
  const { cleanup = null, spans, edits, durationSec, onRevived } = props;
  const resolvedSpans = spans ?? EMPTY_SPANS;
  const { setChipMenu } = s;
  return (
    <>
      {(() => {
        // The removal marker lane (field report 2026-08-26): produce's
        // labelled removals — pauses, fillers, retakes, bloopers — as
        // readable chips in their OWN row above the ruler, the way NLEs
        // put markers above the timeline, instead of 6px ticks competing
        // with the track's seek/drag/trim surfaces. The contract is the
        // seams' own (cut review steps 2–4), unchanged: a chip present at
        // render time means the removal HAPPENS; clicking a vetoable chip
        // toggles the keep (`cleanup.kept` / the category switch), the
        // preview plays the change immediately, and a KEPT chip renders
        // hollow with a band spanning the revived material it now
        // occupies. `user`/`clip` chips stay hover-only disclosures —
        // `applyCleanupChoices` ignores vetoes on them by contract.
        const seams = removalSeams(cleanup ?? EMPTY_CLEANUP, resolvedSpans, edits.doc.cleanup);
        if (seams.length === 0) return null;
        return (
          <div data-testid="marker-lane" style={markerLane}>
            {seams.map((seam) => (
              <RemovalSeamChip
                key={`removal-${seam.srcIn}-${seam.srcOut}`}
                seam={seam}
                durationSec={durationSec}
                edits={edits}
                onRevived={onRevived}
                setChipMenu={setChipMenu}
              />
            ))}
            {seams
              .filter((seam) => seam.vetoed && durationSec > 0)
              .map((seam) => {
                const leftPct = Math.min(100, Math.max(0, (seam.outSec / durationSec) * 100));
                const widthPct = Math.min(
                  100 - leftPct,
                  ((seam.srcOut - seam.srcIn) / durationSec) * 100,
                );
                return (
                  <div
                    key={`kept-band-${seam.srcIn}-${seam.srcOut}`}
                    data-testid={`timeline-kept-band-${seam.srcIn}-${seam.srcOut}`}
                    style={{
                      ...keptBand,
                      left: `${leftPct}%`,
                      width: `${widthPct}%`,
                      borderColor: seam.color,
                    }}
                  />
                );
              })}
          </div>
        );
      })()}
    </>
  );
};

function sfxMarkerTitle(m: SfxMarker, word: number): string {
  const mutedPart = m.muted ? " · muted (restore it in the panel)" : "";
  const addedPart = m.kind === "added" ? " · added by you" : "";
  return `${m.soundId} · word ${word} · gain ${m.gain}${mutedPart}${addedPart}: drag to another word`;
}

function sfxDiamondStyle(m: SfxMarker, selected: boolean): React.CSSProperties {
  return {
    ...sfxDiamond,
    border: `1px solid ${selected ? "#5b8cff" : SFX_COLOR}`,
    background: m.muted ? "transparent" : SFX_COLOR,
    opacity: m.muted ? 0.45 : 1,
    ...(m.kind === "added" ? { borderStyle: "dashed" } : {}),
  };
}

const SfxMarkerChip: React.FC<{
  m: SfxMarker;
  sfxDrag: TimelineState["sfxDrag"];
  sfxSelected: TimelineProps["sfxSelected"];
  durationSec: number;
  onSelectSfx: TimelineProps["onSelectSfx"];
  sfxPressRef: TimelineState["sfxPressRef"];
}> = ({ m, sfxDrag, sfxSelected, durationSec, onSelectSfx, sfxPressRef }) => {
  const dragging = sfxDrag?.key === m.key;
  const atSec = dragging ? sfxDrag.atSec : m.atSec;
  const word = dragging ? sfxDrag.word : m.word;
  const leftPct = clampPct(atSec, durationSec);
  const selected = sfxSelected === m.key;
  return (
    <div
      role="presentation"
      data-testid={`sfx-marker-${m.key}`}
      {...(m.muted ? { "data-muted": "true" } : {})}
      {...(selected ? { "data-selected": "true" } : {})}
      title={sfxMarkerTitle(m, word)}
      onMouseDown={(e) => {
        if (e.button === 2) return;
        e.stopPropagation();
        e.preventDefault();
        onSelectSfx?.(m.key);
        sfxPressRef.current = { marker: m, startX: e.clientX, moved: false };
      }}
      style={{ ...sfxMarkerHit, left: `${leftPct}%`, zIndex: selected || dragging ? 3 : 2 }}
    >
      <div style={sfxDiamondStyle(m, selected)} />
    </div>
  );
};

export const TimelineSfxLane: React.FC<{ props: TimelineProps; s: TimelineState }> = ({
  props,
  s,
}) => {
  const { sfxMarkers = null, sfxSelected = null, onSelectSfx, durationSec } = props;
  const { sfxDrag, sfxPressRef } = s;
  return (
    <>
      {sfxMarkers === null ? null : (
        // The sound-effect lane (Phase 4): one diamond per placement at
        // the output instant its word lands on, in its own row above the
        // ruler — the removal lane's shape, for the same reason (a marker
        // belongs above the timeline, not fighting the track's
        // seek/drag/trim surfaces). Drawn from the PLAN + overrides merge,
        // never from render-props' `sfxCues` (sfxLane.ts's header owns the
        // argument): a muted placement has no cue and must still show as
        // a restorable ghost.
        <div data-testid="sfx-lane" style={sfxLane}>
          {sfxMarkers.map((m) => (
            <SfxMarkerChip
              key={m.key}
              m={m}
              sfxDrag={sfxDrag}
              sfxSelected={sfxSelected}
              durationSec={durationSec}
              onSelectSfx={onSelectSfx}
              sfxPressRef={sfxPressRef}
            />
          ))}
        </div>
      )}
    </>
  );
};

function resolveBlurBlockGeom(
  r: ResolvedRedaction,
  idx: number,
  blurDrag: TimelineState["blurDrag"],
  durationSec: number,
): { dragging: boolean; leftPct: number; widthPct: number } {
  const dragging = blurDrag?.id === r.id && blurDrag.idx === idx;
  const outStart = dragging ? blurDrag.outStart : r.outStart;
  const outEnd = dragging ? blurDrag.outEnd : r.outEnd;
  const leftPct = clampPct(outStart, durationSec);
  const widthPct =
    durationSec > 0
      ? Math.min(100 - leftPct, Math.max(0, ((outEnd - outStart) / durationSec) * 100))
      : 0;
  return { dragging, leftPct, widthPct };
}

function blurBlockStyle(
  leftPct: number,
  widthPct: number,
  selected: boolean,
  dragging: boolean,
): React.CSSProperties {
  return {
    ...blurBlock,
    left: `${leftPct}%`,
    width: `${widthPct}%`,
    borderColor: selected ? "#5b8cff" : BLUR_COLOR,
    background: selected ? "rgba(91, 140, 255, 0.28)" : "rgba(167, 139, 250, 0.22)",
    zIndex: selected || dragging ? 3 : 1,
  };
}

const BlurBlockItem: React.FC<{
  r: ResolvedRedaction;
  idx: number;
  blurDrag: TimelineState["blurDrag"];
  redactionSelected: TimelineProps["redactionSelected"];
  redactions: readonly Redaction[];
  durationSec: number;
  fps: number;
  pinSourceSec: TimelineProps["pinSourceSec"];
  edits: ReturnType<typeof useEdits>;
  onSelectRedaction: TimelineProps["onSelectRedaction"];
  blurPressRef: TimelineState["blurPressRef"];
}> = ({
  r,
  idx,
  blurDrag,
  redactionSelected,
  redactions,
  durationSec,
  fps,
  pinSourceSec,
  edits,
  onSelectRedaction,
  blurPressRef,
}) => {
  const { dragging, leftPct, widthPct } = resolveBlurBlockGeom(r, idx, blurDrag, durationSec);
  const selected = redactionSelected === r.id;
  const labelText = redactions.find((m) => m.id === r.id)?.label || r.id;
  const startDrag = (mode: "move" | "start" | "end") => (e: React.MouseEvent) => {
    if (e.button === 2) return;
    e.stopPropagation();
    e.preventDefault();
    onSelectRedaction?.(r.id);
    blurPressRef.current = {
      id: r.id,
      idx,
      mode,
      startX: e.clientX,
      origStart: r.outStart,
      origEnd: r.outEnd,
      moved: false,
    };
  };
  const onKeyDown = (mode: "move" | "start" | "end") => (e: React.KeyboardEvent) =>
    handleBlurBlockKey(e, r, mode, durationSec, redactions, pinSourceSec, edits, onSelectRedaction);
  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={`${labelText} (${r.style}), ${formatTimecode(r.outStart, fps)} to ${formatTimecode(r.outEnd, fps)}`}
      data-testid={`blur-block-${r.id}`}
      {...(selected ? { "data-selected": "true" } : {})}
      title={`${labelText} (${r.style}) · drag to move or trim edges`}
      onMouseDown={startDrag("move")}
      onKeyDown={onKeyDown("move")}
      style={blurBlockStyle(leftPct, widthPct, selected, dragging)}
    >
      <span style={blurBlockLabel}>
        {labelText} · {r.style}
      </span>
      <button
        type="button"
        aria-label={`Trim start of ${labelText} (${r.style})`}
        data-testid={`blur-edge-start-${r.id}`}
        onMouseDown={startDrag("start")}
        onKeyDown={onKeyDown("start")}
        style={{
          ...edgeHandle,
          border: "none",
          padding: 0,
          background: "transparent",
          left: 0,
          cursor: "ew-resize",
        }}
      />
      <button
        type="button"
        aria-label={`Trim end of ${labelText} (${r.style})`}
        data-testid={`blur-edge-end-${r.id}`}
        onMouseDown={startDrag("end")}
        onKeyDown={onKeyDown("end")}
        style={{
          ...edgeHandle,
          border: "none",
          padding: 0,
          background: "transparent",
          right: 0,
          cursor: "ew-resize",
        }}
      />
    </div>
  );
};

export const TimelineBlurLane: React.FC<{ props: TimelineProps; s: TimelineState }> = ({
  props,
  s,
}) => {
  const {
    redactions = EMPTY_REDACTIONS,
    resolvedRedactions = EMPTY_RESOLVED_REDACTIONS,
    redactionSelected = null,
    onSelectRedaction,
    durationSec,
    fps,
    pinSourceSec = null,
    edits,
  } = props;
  const { blurDrag, blurPressRef } = s;
  return (
    <>
      {resolvedRedactions.length === 0 ? null : (
        <div data-testid="blur-lane" style={blurLane}>
          {resolvedRedactions.map((r, idx) => (
            <BlurBlockItem
              key={`${r.id}:${r.outStart}:${r.outEnd}`}
              r={r}
              idx={idx}
              blurDrag={blurDrag}
              redactionSelected={redactionSelected}
              redactions={redactions}
              durationSec={durationSec}
              fps={fps}
              pinSourceSec={pinSourceSec}
              edits={edits}
              onSelectRedaction={onSelectRedaction}
              blurPressRef={blurPressRef}
            />
          ))}
        </div>
      )}
    </>
  );
};

export const TimelineZoomRegionLane: React.FC<{ props: TimelineProps }> = ({ props }) => {
  const { zoomRegions = [], zoomRegionSelected = null, onSelectZoomRegion, durationSec } = props;
  if (zoomRegions.length === 0 || durationSec <= 0) return null;
  return (
    <div
      data-testid="zoom-region-lane"
      style={{ ...blurLane, borderColor: "rgba(59, 130, 246, 0.25)" }}
    >
      {zoomRegions.map((r) => {
        const leftPct = Math.max(0, Math.min(100, (r.startSec / durationSec) * 100));
        const widthPct = Math.max(
          1.5,
          Math.min(100 - leftPct, ((r.endSec - r.startSec) / durationSec) * 100),
        );
        const selected = zoomRegionSelected === r.id;
        return (
          <button
            key={r.id}
            type="button"
            data-testid={`zoom-region-block-${r.id}`}
            onClick={(e) => {
              e.stopPropagation();
              onSelectZoomRegion?.(r.id);
            }}
            title={`Zoom ${r.scale.toFixed(1)}x (${r.speed}, ${r.easing})`}
            style={{
              position: "absolute",
              left: `${leftPct}%`,
              width: `${widthPct}%`,
              top: 2,
              bottom: 2,
              borderRadius: 4,
              border: selected ? "1.5px solid #93c5fd" : "1px solid rgba(59, 130, 246, 0.65)",
              background: selected ? "rgba(59, 130, 246, 0.45)" : "rgba(59, 130, 246, 0.24)",
              color: "#e0f2fe",
              fontSize: 10,
              fontWeight: 700,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
              cursor: "pointer",
              padding: "0 4px",
              textAlign: "left",
            }}
          >
            {r.auto ? "Auto " : ""}
            {r.scale.toFixed(1)}x
          </button>
        );
      })}
    </div>
  );
};

const FOCUS_KIND_LABEL = {
  zoom: "Zoom",
  "zoom+highlight": "Focus",
} as const;

function screenFocusBlockMeta(
  cue: NonNullable<TimelineProps["screenFocus"]>[number],
  durationSec: number,
) {
  const leftPct = Math.max(0, Math.min(100, (cue.outStart / durationSec) * 100));
  const widthPct = Math.max(
    1.5,
    Math.min(100 - leftPct, ((cue.outEnd - cue.outStart) / durationSec) * 100),
  );
  const accent = /^#[0-9A-Fa-f]{6}$/.test(cue.color) ? cue.color : "#FACC15";
  const label =
    cue.kind === "highlight"
      ? `Highlight (${cue.highlightStyle})`
      : `${cue.zoomScale.toFixed(1)}x ${FOCUS_KIND_LABEL[cue.kind]}`;
  const title = cue.reason ? `${label}: ${cue.reason}` : `${label} (${cue.id})`;
  return { leftPct, widthPct, accent, label, title };
}

export const TimelineScreenFocusLane: React.FC<{ props: TimelineProps }> = ({ props }) => {
  const { screenFocus = [], durationSec, fps, playerRef } = props;
  if (screenFocus.length === 0 || durationSec <= 0) return null;
  return (
    <div
      data-testid="screen-focus-lane"
      style={{ ...blurLane, borderColor: "rgba(250, 204, 21, 0.28)" }}
    >
      {screenFocus.map((cue) => {
        const { leftPct, widthPct, accent, label, title } = screenFocusBlockMeta(cue, durationSec);
        return (
          <button
            key={`${cue.id}:${cue.outStart}:${cue.outEnd}`}
            type="button"
            data-testid={`screen-focus-block-${cue.id}`}
            onClick={(e) => {
              e.stopPropagation();
              playerRef.current?.seekTo(Math.round(cue.outStart * fps));
            }}
            title={title}
            style={{
              position: "absolute",
              left: `${leftPct}%`,
              width: `${widthPct}%`,
              top: 2,
              bottom: 2,
              borderRadius: 4,
              border: `1px solid ${accent}`,
              background: "rgba(250, 204, 21, 0.20)",
              color: "#fef9c3",
              fontSize: 10,
              fontWeight: 700,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
              cursor: "pointer",
              padding: "0 4px",
              textAlign: "left",
            }}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
};
