import React from "react";
import { withStableKeys } from "@clipyk/core/browser";
import { pieceSelection } from "./takeLookTarget";
import { formatTimecode } from "./timing";
import { TimelineCutItem } from "./TimelineCutItem";
import {
  EMPTY_CUTS,
  EMPTY_SPANS,
  IDENTITY_TO_LIVE,
  type TimelineProps,
  type TimelineState,
} from "./timelineState";
import {
  block,
  blockLabel,
  dragReadout,
  edgeHandle,
  footageStrip,
  grip,
  hatch,
  hatchLabel,
  laneDivider,
  pictureHidden,
  pinBadge,
  playhead,
  playheadGrab,
  ruler,
  rulerLabel,
  snapTick,
  tickFmt,
  track,
  V1_BOX,
  V2_BOX,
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

export const TimelineRuler: React.FC<{ props: TimelineProps; s: TimelineState }> = ({
  props,
  s,
}) => {
  const { durationSec, fps } = props;
  const { seekTrack, scrubbingRef, scrollerRef, zoom } = s;
  return (
    <div
      role="presentation"
      data-testid="ruler"
      style={ruler}
      onMouseDown={(e) => {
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

const TimelineGraphicBlockHandles: React.FC<{
  pinned: boolean;
  isSelected: boolean;
  onStartDrag: (e: React.MouseEvent) => void;
  onEndDrag: (e: React.MouseEvent) => void;
}> = ({ pinned, isSelected, onStartDrag, onEndDrag }) => {
  const edgeClass = isSelected ? "clipyk-edge is-selected" : "clipyk-edge";
  return (
    <>
      {pinned ? <span style={{ ...pinBadge, right: 8 }}>PIN</span> : null}
      <div
        role="presentation"
        className={edgeClass}
        onMouseDown={onStartDrag}
        style={{ ...edgeHandle, left: 0, cursor: "ew-resize" }}
      >
        <span className="clipyk-grip" style={{ ...grip, left: 2 }} />
      </div>
      <div
        role="presentation"
        className={edgeClass}
        onMouseDown={onEndDrag}
        style={{ ...edgeHandle, right: 0, cursor: "ew-resize" }}
      >
        <span className="clipyk-grip" style={{ ...grip, right: 2 }} />
      </div>
    </>
  );
};

const TimelineTakeTrimHandles: React.FC<{
  cueId: string;
  isSelected: boolean;
  onStartTrim: (e: React.MouseEvent) => void;
  onEndTrim: (e: React.MouseEvent) => void;
}> = ({ cueId, isSelected, onStartTrim, onEndTrim }) => {
  const edgeClass = isSelected ? "clipyk-edge is-selected" : "clipyk-edge";
  const tip = "Drag to trim this take: inward cuts, outward brings back a cut you made";
  return (
    <>
      <div
        role="presentation"
        data-testid={`take-trim-start-${cueId}`}
        className={edgeClass}
        onMouseDown={onStartTrim}
        title={tip}
        style={{ ...edgeHandle, left: 0, cursor: "ew-resize" }}
      >
        <span className="clipyk-grip" style={{ ...grip, left: 2 }} />
      </div>
      <div
        role="presentation"
        data-testid={`take-trim-end-${cueId}`}
        className={edgeClass}
        onMouseDown={onEndTrim}
        title={tip}
        style={{ ...edgeHandle, right: 0, cursor: "ew-resize" }}
      >
        <span className="clipyk-grip" style={{ ...grip, right: 2 }} />
      </div>
    </>
  );
};

function sceneBlockColors(
  isSelected: boolean,
  isKept: boolean,
  isPlain: boolean,
): React.CSSProperties {
  if (isSelected) return { border: "2px solid #5b8cff", backgroundColor: "#1c2333" };
  if (isKept) return { border: "1px dashed #B78CFF", backgroundColor: "#1a1524" };
  if (isPlain) return { border: "1px solid #22222a", backgroundColor: "#131318" };
  return {
    border: "1px solid #F472B6",
    backgroundColor: "#2c1828",
    backgroundImage: "linear-gradient(#3a1f33, #2c1828)",
  };
}

function sceneBlockThumbStyle(thumb: string | undefined): React.CSSProperties {
  if (!thumb) return {};
  return {
    backgroundImage: `linear-gradient(rgba(10,10,14,0.35), rgba(10,10,14,0.6)), url(${thumb})`,
    backgroundSize: "auto 100%, auto 100%",
    backgroundRepeat: "repeat-x",
  };
}

function sceneBlockVolumeBadge(vol: number | undefined): string | null {
  if (vol === undefined || vol === 1) return null;
  return vol === 0 ? "MUTE" : `${Math.round(vol * 100)}%`;
}

function activeBlockRange(
  cue: TimelineProps["cues"][number],
  dragPreview: TimelineState["dragPreview"],
  takeTrimPreview: TimelineState["takeTrimPreview"],
): { isDragging: boolean; startSec: number; endSec: number } {
  if (
    takeTrimPreview !== null &&
    takeTrimPreview.sceneId === cue.id &&
    Math.abs(takeTrimPreview.pieceStart - cue.startSec) < 1e-6
  ) {
    return { isDragging: true, startSec: takeTrimPreview.startSec, endSec: takeTrimPreview.endSec };
  }
  if (dragPreview?.sceneId === cue.id) {
    return { isDragging: true, startSec: dragPreview.startSec, endSec: dragPreview.endSec };
  }
  return { isDragging: false, startSec: cue.startSec, endSec: cue.endSec };
}

function resolveBlockLayout(
  cue: TimelineProps["cues"][number],
  durationSec: number,
  dragPreview: TimelineState["dragPreview"],
  takeTrimPreview: TimelineState["takeTrimPreview"],
) {
  const { isDragging, startSec, endSec } = activeBlockRange(cue, dragPreview, takeTrimPreview);
  if (durationSec <= 0) return { isDragging, left: 0, width: 0 };
  const left = (startSec / durationSec) * 100;
  const width = Math.max(0, ((endSec - startSec) / durationSec) * 100);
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

const GraphicBlockLabel: React.FC<{
  id: string;
  component: TimelineProps["cues"][number]["component"];
  isSelected: boolean;
  graphicBadges: number;
}> = ({ id, component, isSelected, graphicBadges }) => {
  const paddingInlineEnd = graphicBadges === 2 ? 76 : graphicBadges === 1 ? 44 : 8;
  const showComp = Boolean(component) && String(component) !== "ClipScene";
  return (
    <span className="clipyk-lane-label" style={{ ...blockLabel, paddingInlineEnd }}>
      <span
        style={{
          fontWeight: 600,
          textTransform: "none",
          color: isSelected ? "#dbe4ff" : "#FBCFE8",
        }}
      >
        {id}
      </span>
      {showComp ? (
        <span
          style={{
            marginInlineStart: 6,
            textTransform: "none",
            color: isSelected ? "#9fb0d8" : "#C9A3BA",
          }}
        >
          {component}
        </span>
      ) : null}
    </span>
  );
};

const TimelineBlockLabel: React.FC<{
  cue: TimelineProps["cues"][number];
  isPlain: boolean;
  isSelected: boolean;
  thumb: string | undefined;
  graphicBadges: number;
}> = ({ cue, isPlain, isSelected, thumb, graphicBadges }) => {
  if (!isPlain) {
    return (
      <GraphicBlockLabel
        id={cue.id}
        component={cue.component}
        isSelected={isSelected}
        graphicBadges={graphicBadges}
      />
    );
  }
  const style = thumb
    ? { ...blockLabel, color: "#D8D8DE", textShadow: "0 1px 2px rgba(0,0,0,0.9)" }
    : { ...blockLabel, color: "#85858F" };
  return <span style={style}>{cue.kept !== undefined ? "KEPT" : cue.id}</span>;
};

function buildSceneBlockBoxStyle(opts: {
  isPlain: boolean;
  isDragging: boolean;
  isSelected: boolean;
  isKept: boolean;
  left: number;
  width: number;
  thumb: string | undefined;
}): React.CSSProperties {
  const laneStyle = opts.isPlain
    ? { ...V1_BOX, cursor: "default" as const }
    : { ...V2_BOX, containerType: "inline-size" as const, cursor: "grab" as const };
  const zIndex = opts.isDragging ? 4 : opts.isSelected ? 3 : 1;
  return {
    ...block,
    ...laneStyle,
    left: `${opts.left}%`,
    width: `${opts.width}%`,
    zIndex,
    ...sceneBlockColors(opts.isSelected, opts.isKept, opts.isPlain),
    ...sceneBlockThumbStyle(opts.thumb),
  };
}

function computeSceneBlockView(
  cue: TimelineProps["cues"][number],
  props: TimelineProps,
  s: TimelineState,
) {
  const isPlain = cue.kind === "plain";
  const { isDragging, left, width } = resolveBlockLayout(
    cue,
    props.durationSec,
    s.dragPreview,
    s.takeTrimPreview,
  );
  const isSelected =
    s.lookPiece !== undefined ? s.lookPiece === cue : props.selection?.sceneId === cue.id;
  const volumeBadge = sceneBlockVolumeBadge(cue.video?.volume);
  const badgeCount = Number(volumeBadge !== null) + Number(Boolean(cue.pinned));
  const graphicBadges = isPlain ? 0 : badgeCount;
  const thumb = resolveBlockThumb(cue, props.toSourceSec, s.takeThumbs);
  const boxStyle = buildSceneBlockBoxStyle({
    isPlain,
    isDragging,
    isSelected,
    isKept: cue.kept !== undefined,
    left,
    width,
    thumb,
  });
  return { isPlain, isSelected, left, width, boxStyle, thumb, volumeBadge, graphicBadges };
}

const TimelineBlockHandles: React.FC<{
  cue: TimelineProps["cues"][number];
  isPlain: boolean;
  isSelected: boolean;
  pinSourceSec: TimelineProps["pinSourceSec"];
  beginEdgeDrag: TimelineState["beginEdgeDrag"];
  beginTakeTrim: TimelineState["beginTakeTrim"];
}> = ({ cue, isPlain, isSelected, pinSourceSec, beginEdgeDrag, beginTakeTrim }) => {
  if (!isPlain) {
    return (
      <TimelineGraphicBlockHandles
        pinned={Boolean(cue.pinned)}
        isSelected={isSelected}
        onStartDrag={beginEdgeDrag(cue, "start")}
        onEndDrag={beginEdgeDrag(cue, "end")}
      />
    );
  }
  if (!pinSourceSec) return null;
  return (
    <TimelineTakeTrimHandles
      cueId={cue.id}
      isSelected={isSelected}
      onStartTrim={beginTakeTrim(cue, "start")}
      onEndTrim={beginTakeTrim(cue, "end")}
    />
  );
};

const TimelineBlockHatch: React.FC<{
  cue: TimelineProps["cues"][number];
  left: number;
  width: number;
}> = ({ cue, left, width }) => (
  <div
    data-testid={`timeline-hatch-${cue.id}`}
    data-piece-start={cue.startSec.toFixed(3)}
    style={{ ...hatch, ...V1_BOX, left: `${left}%`, width: `${width}%` }}
  >
    <span className="clipyk-lane-label clipyk-hatch-label" style={hatchLabel}>
      {cue.video?.volume === 0 ? "no picture · muted" : "audio only"}
    </span>
  </div>
);

const TimelineSceneBlock: React.FC<{
  cue: TimelineProps["cues"][number];
  props: TimelineProps;
  s: TimelineState;
}> = ({ cue, props, s }) => {
  const { onSelect, pinSourceSec = null, cueClock = null } = props;
  const { trackRef, blockPressRef, beginEdgeDrag, beginTakeTrim, lookMode } = s;
  const { isPlain, isSelected, left, width, boxStyle, thumb, volumeBadge, graphicBadges } =
    computeSceneBlockView(cue, props, s);
  const showHatch = !isPlain && pictureHidden(cue.layout);
  return (
    <>
      <div
        role="presentation"
        data-testid={`timeline-block-${cue.id}`}
        data-piece-start={cue.startSec.toFixed(3)}
        data-lane={isPlain ? "footage" : "graphics"}
        title={isPlain ? undefined : cue.id}
        onMouseDown={(e) => {
          e.stopPropagation();
          e.preventDefault();
          onSelect(
            lookMode && isPlain
              ? pieceSelection(cue, cueClock)
              : { sceneId: cue.id, elementId: null },
          );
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
        <TimelineBlockLabel
          cue={cue}
          isPlain={isPlain}
          isSelected={isSelected}
          thumb={thumb}
          graphicBadges={graphicBadges}
        />
        {volumeBadge ? (
          <span
            data-testid={`volume-badge-${cue.id}`}
            style={isPlain ? pinBadge : { ...pinBadge, right: 8 }}
          >
            {volumeBadge}
          </span>
        ) : null}
        <TimelineBlockHandles
          cue={cue}
          isPlain={isPlain}
          isSelected={isSelected}
          pinSourceSec={pinSourceSec}
          beginEdgeDrag={beginEdgeDrag}
          beginTakeTrim={beginTakeTrim}
        />
      </div>
      {showHatch ? <TimelineBlockHatch cue={cue} left={left} width={width} /> : null}
    </>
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

export const TimelineTrack: React.FC<{
  props: TimelineProps;
  s: TimelineState;
  playheadPct: number;
}> = ({ props, s, playheadPct }) => {
  const {
    cues,
    durationSec,
    fps,
    edits,
    spans = EMPTY_SPANS,
    toLive = IDENTITY_TO_LIVE,
    cuts = EMPTY_CUTS,
  } = props;
  const { trackRef, seekTrack, scrubbingRef, dragPreview, seamTrimPreview, beginSeamTrim } = s;
  return (
    <div
      role="presentation"
      ref={trackRef}
      style={track}
      onMouseDown={(e) => {
        e.preventDefault();
        seekTrack(e.clientX);
        scrubbingRef.current = true;
      }}
    >
      <div data-testid="timeline-lane-divider" style={laneDivider} />
      <div data-testid="timeline-footage" style={footageStrip} />
      {cues.map((cue) => (
        <TimelineSceneBlock
          key={`${cue.id}:${cue.startSec.toFixed(3)}`}
          cue={cue}
          props={props}
          s={s}
        />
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
          seamTrimPreview={seamTrimPreview}
          beginSeamTrim={beginSeamTrim}
        />
      ))}
      {dragPreview ? (
        <TimelineDragIndicators dragPreview={dragPreview} durationSec={durationSec} fps={fps} />
      ) : null}
      <div data-testid="playhead" style={{ ...playhead, left: `${playheadPct}%` }}>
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
