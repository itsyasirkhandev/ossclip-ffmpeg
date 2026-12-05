import React from "react";
import { withStableKeys, type SceneCue } from "@ossclip/core/browser";
import { blurTypingElement } from "./overlayUtils";
import { overlayMediaUrl, type OverlayMarker } from "./overlayLane";
import { formatTimecode, sourceToOutputClamped, timeAtX } from "./timing";
import {
  EMPTY_CUTS,
  EMPTY_SPANS,
  IDENTITY_TO_LIVE,
  type CutEntry,
  type TimelineProps,
  type TimelineState,
} from "./timelineState";
import {
  block,
  blockLabel,
  cutOverlay,
  cutSeamHit,
  cutSeamLine,
  cutStrike,
  dragReadout,
  edgeHandle,
  keptBand,
  NO_SUGGESTIONS,
  OVERLAY_COLOR,
  overlayChip,
  overlayLane,
  overlayThumb,
  pinBadge,
  playhead,
  playheadGrab,
  ruler,
  rulerLabel,
  snapTick,
  suggestionChip,
  suggestionLabel,
  tickFmt,
  track,
} from "./timelineStyles";

interface RulerTick {
  key: string;
  left: string;
  isMajor: boolean;
  label: string | null;
  atZero: boolean;
}

function buildRulerTicks(durationSec: number, viewportW: number, zoom: number): RulerTick[] {
  const pxPerSec = (viewportW * zoom) / durationSec;
  const steps = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
  let major = steps.find((s) => s * pxPerSec >= 70) ?? 600;
  while (durationSec / (major / 5) > 600) major *= 2;
  const minor = major / 5;
  const out: RulerTick[] = [];
  for (let t = 0; t <= durationSec + 1e-6; t += minor) {
    const isMajor = Math.round(t / minor) % 5 === 0;
    out.push({
      key: t.toFixed(3),
      left: `${(t / durationSec) * 100}%`,
      isMajor,
      label: isMajor && t + minor <= durationSec ? tickFmt(t) : null,
      atZero: t === 0,
    });
  }
  return out;
}

const TimelineRulerTicks: React.FC<{
  durationSec: number;
  viewportW: number;
  zoom: number;
  fps: number;
}> = ({ durationSec, viewportW, zoom, fps }) => {
  if (durationSec <= 0) return <span style={rulerLabel}>0:00</span>;
  const ticks = buildRulerTicks(durationSec, viewportW, zoom);
  return (
    <>
      {ticks.map((tick) => (
        <React.Fragment key={tick.key}>
          <div
            style={{
              position: "absolute",
              left: tick.left,
              bottom: 0,
              width: 1,
              height: tick.isMajor ? 8 : 4,
              background: tick.isMajor ? "#3A3A44" : "#26262e",
              pointerEvents: "none",
            }}
          />
          {tick.label !== null ? (
            <span
              style={{
                ...rulerLabel,
                position: "absolute",
                left: tick.left,
                top: 0,
                transform: tick.atZero ? undefined : "translateX(-50%)",
                pointerEvents: "none",
              }}
            >
              {tick.label}
            </span>
          ) : null}
        </React.Fragment>
      ))}
      <span
        style={{
          ...rulerLabel,
          position: "absolute",
          right: 2,
          top: 0,
          pointerEvents: "none",
        }}
      >
        {formatTimecode(durationSec, fps)}
      </span>
    </>
  );
};

export const TimelineRuler: React.FC<{ props: TimelineProps; s: TimelineState }> = ({ props, s }) => {
  const { durationSec, fps } = props;
  const { seekTrack, scrubbingRef, scrollerRef, zoom } = s;
  return (
  <div
    role="presentation"
    data-testid="ruler"
    style={ruler}
    onMouseDown={(e) => {
      // The ruler seeks (PLAN Task 3) with the same press-and-drag scrub
      // as the track — one `timeAtX` mapping for every seek gesture — and
      // NEVER changes the selection: seeking near a scene boundary should
      // not require aiming at (and thereby selecting) a block.
      e.preventDefault();
      seekTrack(e.clientX);
      scrubbingRef.current = true;
    }}
  >
    <TimelineRulerTicks
      durationSec={durationSec}
      viewportW={scrollerRef.current?.clientWidth ?? 1200}
      zoom={zoom}
      fps={fps}
    />
  </div>
  );
};

const TimelineSceneBlockHandles: React.FC<{
  pinned: boolean;
  onStartDrag: (e: React.MouseEvent) => void;
  onEndDrag: (e: React.MouseEvent) => void;
}> = ({ pinned, onStartDrag, onEndDrag }) => (
  <>
    {pinned ? <span style={pinBadge}>PIN</span> : null}
    <div
      role="presentation"
      onMouseDown={onStartDrag}
      style={{ ...edgeHandle, left: 0, cursor: "ew-resize" }}
    />
    <div
      role="presentation"
      onMouseDown={onEndDrag}
      style={{ ...edgeHandle, right: 0, cursor: "ew-resize" }}
    />
  </>
);

function sceneBlockColors(isSelected: boolean, isKept: boolean, isPlain: boolean) {
  if (isSelected) return { border: "2px solid #5b8cff", backgroundColor: "#1c2333" };
  if (isKept) return { border: "1px dashed #B78CFF", backgroundColor: "#1a1524" };
  return isPlain
    ? { border: "1px solid #22222a", backgroundColor: "#131318" }
    : { border: "1px solid #2A2A33", backgroundColor: "#1A1A21" };
}

function sceneBlockThumbStyle(thumb: string | undefined): React.CSSProperties {
  if (!thumb) return {};
  return {
    backgroundImage:
      "linear-gradient(rgba(10,10,14,0.35), rgba(10,10,14,0.6)), " + `url(${thumb})`,
    backgroundSize: "auto 100%, auto 100%",
    backgroundRepeat: "repeat-x",
  };
}

function sceneBlockLabelStyle(isPlain: boolean, thumb: string | undefined): React.CSSProperties {
  if (!isPlain) return blockLabel;
  return thumb
    ? { ...blockLabel, color: "#D8D8DE", textShadow: "0 1px 2px rgba(0,0,0,0.9)" }
    : { ...blockLabel, color: "#85858F" };
}

function sceneBlockVolumeBadge(vol: number | undefined): string | null {
  if (vol === undefined || vol === 1) return null;
  return vol === 0 ? "MUTE" : `${Math.round(vol * 100)}%`;
}

function resolveBlockLayout(
  cue: TimelineProps["cues"][number],
  durationSec: number,
  dragPreview: TimelineState["dragPreview"],
) {
  const isDragging = dragPreview?.sceneId === cue.id;
  const startSec = isDragging ? dragPreview.startSec : cue.startSec;
  const endSec = isDragging ? dragPreview.endSec : cue.endSec;
  const left = durationSec > 0 ? (startSec / durationSec) * 100 : 0;
  const width = durationSec > 0 ? Math.max(0, ((endSec - startSec) / durationSec) * 100) : 0;
  return { isDragging, left, width };
}

function resolveBlockThumb(
  cue: TimelineProps["cues"][number],
  toSourceSec: TimelineProps["toSourceSec"],
  takeThumbs: Record<string, string>,
): string | undefined {
  if (cue.kind !== "plain" || !toSourceSec) return undefined;
  return takeThumbs[toSourceSec((cue.startSec + cue.endSec) / 2).toFixed(1)];
}

function computeSceneBlockView(
  cue: TimelineProps["cues"][number],
  props: TimelineProps,
  s: TimelineState,
) {
  const isPlain = cue.kind === "plain";
  const { isDragging, left, width } = resolveBlockLayout(cue, props.durationSec, s.dragPreview);
  const isSelected = props.selection?.sceneId === cue.id;
  const thumb = resolveBlockThumb(cue, props.toSourceSec, s.takeThumbs);
  const boxStyle: React.CSSProperties = {
    ...block,
    left: `${left}%`,
    width: `${width}%`,
    zIndex: isDragging ? 4 : isSelected ? 3 : 1,
    ...sceneBlockColors(isSelected, cue.kept !== undefined, isPlain),
    ...sceneBlockThumbStyle(thumb),
  };
  return {
    isPlain,
    boxStyle,
    labelStyle: sceneBlockLabelStyle(isPlain, thumb),
    labelText: cue.kept !== undefined ? "KEPT" : cue.id,
    volumeBadge: sceneBlockVolumeBadge(cue.video?.volume),
  };
}

const TimelineSceneBlock: React.FC<{
  cue: TimelineProps["cues"][number];
  props: TimelineProps;
  s: TimelineState;
}> = ({ cue, props, s }) => {
  const { onSelect } = props;
  const { trackRef, blockPressRef, beginEdgeDrag } = s;
  const { isPlain, boxStyle, labelStyle, labelText, volumeBadge } = computeSceneBlockView(
    cue,
    props,
    s,
  );
  return (
    <div
      role="presentation"
      data-testid={`timeline-block-${cue.id}`}
      onMouseDown={(e) => {
        e.stopPropagation();
        e.preventDefault();
        onSelect({ sceneId: cue.id, elementId: null });
        blockPressRef.current = {
          sceneId: cue.id,
          startX: e.clientX,
          startContentX: e.clientX - (trackRef.current?.getBoundingClientRect().left ?? 0),
          moved: false,
          scrub: isPlain,
        };
      }}
      style={boxStyle}
    >
      <span style={labelStyle}>{labelText}</span>
      {volumeBadge ? (
        <span data-testid={`volume-badge-${cue.id}`} style={pinBadge}>
          {volumeBadge}
        </span>
      ) : null}
      {!isPlain ? (
        <TimelineSceneBlockHandles
          pinned={Boolean(cue.pinned)}
          onStartDrag={beginEdgeDrag(cue, "start")}
          onEndDrag={beginEdgeDrag(cue, "end")}
        />
      ) : null}
    </div>
  );
};

const TimelineCutItem: React.FC<{
  cut: NonNullable<TimelineProps["cuts"]>[number];
  index: number;
  durationSec: number;
  spans: NonNullable<TimelineProps["spans"]>;
  toLive: (sec: number) => number;
  onRestore: (index: number) => void;
}> = ({ cut, index, durationSec, spans, toLive, onRestore }) => {
  const pct = (t: number): number =>
    durationSec > 0 ? Math.min(100, Math.max(0, (t / durationSec) * 100)) : 0;

  if (!cut.src) {
    const clampedStart = Math.min(Math.max(toLive(cut.startSec), 0), durationSec);
    const clampedEnd = Math.min(Math.max(toLive(cut.endSec), 0), durationSec);
    const width =
      durationSec > 0 ? Math.max(0, ((clampedEnd - clampedStart) / durationSec) * 100) : 0;
    return (
      <div
        data-testid={`timeline-cut-${cut.startSec}-${cut.endSec}`}
        style={{ ...cutOverlay, left: `${pct(clampedStart)}%`, width: `${width}%` }}
      >
        <div style={cutStrike} />
      </div>
    );
  }
  if (spans.length === 0) return null;
  const seamPct = pct(sourceToOutputClamped(spans, cut.src.startSec));
  return (
    <div
      role="presentation"
      data-testid={`timeline-cut-seam-${cut.startSec}-${cut.endSec}`}
      title="Restore cut (material returns on the next render)"
      onMouseDown={(e) => {
        e.stopPropagation();
        e.preventDefault();
        onRestore(index);
      }}
      style={{ ...cutSeamHit, left: `${seamPct}%` }}
    >
      <div style={cutSeamLine} />
    </div>
  );
};

const TimelineDragIndicators: React.FC<{
  dragPreview: NonNullable<TimelineState["dragPreview"]>;
  durationSec: number;
  fps: number;
}> = ({ dragPreview, durationSec, fps }) => {
  const pct = durationSec > 0 ? (dragPreview.startSec / durationSec) * 100 : 0;
  const flipRight = durationSec > 0 && dragPreview.startSec / durationSec > 0.85;
  return (
    <>
      <div
        data-testid="drag-readout"
        style={{
          ...dragReadout,
          left: `${pct}%`,
          transform: flipRight ? "translateX(-100%)" : dragReadout.transform,
        }}
      >
        {formatTimecode(dragPreview.startSec, fps)} – {formatTimecode(dragPreview.endSec, fps)}
      </div>
      {dragPreview.snapped !== null && dragPreview.snapped !== undefined ? (
        <div
          data-testid="snap-tick"
          style={{
            ...snapTick,
            left: `${durationSec > 0 ? (dragPreview.snapped / durationSec) * 100 : 0}%`,
          }}
        />
      ) : null}
    </>
  );
};

export const TimelineTrack: React.FC<{ props: TimelineProps; s: TimelineState; playheadPct: number }> = ({
  props,
  s,
  playheadPct,
}) => {
  const { cues, durationSec, fps, edits, spans = EMPTY_SPANS, toLive = IDENTITY_TO_LIVE, cuts = EMPTY_CUTS } = props;
  const { trackRef, seekTrack, scrubbingRef, dragPreview } = s;
  return (
  <div
    role="presentation"
    ref={trackRef}
    style={track}
    onMouseDown={(e) => {
      // A press on a block or its edge handles is dealt with by that
      // block's own handler (which stops propagation); this fires only
      // for the bare track background. Seek immediately AND begin a
      // scrub, so press-and-drag follows the pointer like any player's
      // seek bar (Task 3).
      e.preventDefault();
      seekTrack(e.clientX);
      scrubbingRef.current = true;
    }}
  >
    {cues.map((cue) => (
      <TimelineSceneBlock key={cue.id} cue={cue} props={props} s={s} />
    ))}
    {withStableKeys(cuts, (c) => `cut-${c.startSec}-${c.endSec}`).map(({ key, item: cut }, i) => (
      <TimelineCutItem
        key={key}
        cut={cut}
        index={i}
        durationSec={durationSec}
        spans={spans}
        toLive={toLive}
        onRestore={edits.restoreChunk}
      />
    ))}
    {dragPreview ? (
      <TimelineDragIndicators dragPreview={dragPreview} durationSec={durationSec} fps={fps} />
    ) : null}
    <div data-testid="playhead" style={{ ...playhead, left: `${playheadPct}%` }}>
      {/* The playhead itself is grabbable (Task 3): pressing it starts
          the same scrub as the track, WITHOUT the initial jump-seek —
          grabbing the needle shouldn't move it until the hand does. The
          hit zone is wider than the 2px needle so it's actually
          catchable. */}
      <div
        role="presentation"
        data-testid="playhead-grab"
        onMouseDown={(e) => {
          e.stopPropagation();
          e.preventDefault();
          scrubbingRef.current = true;
        }}
        style={playheadGrab}
      />
    </div>
  </div>
  );
};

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
  const dashed = Boolean(m.removed || m.added);
  const elevated = Boolean(selected || dragging);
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
  overlayPressRef: React.MutableRefObject<{ marker: OverlayMarker; startX: number; moved: boolean } | null>;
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
      <img src={overlayMediaUrl(m.file)} alt="" width={40} height={20} draggable={false} style={overlayThumb} />
    </div>
  );
};

export const TimelineOverlayLane: React.FC<{ props: TimelineProps; s: TimelineState }> = ({ props, s }) => {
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
        setOverlayMenu({ x: e.clientX, y: e.clientY, sec: timeAtX(e.clientX, r.left, r.width, durationSec) });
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
        const leftPct = durationSec > 0 ? Math.min(100, Math.max(0, (c.atSec / durationSec) * 100)) : 0;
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

