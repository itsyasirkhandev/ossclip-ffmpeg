import React from "react";
import { sourceToOutputClamped } from "./timing";
import type { TimelineProps, TimelineState } from "./timelineState";
import {
  cutOverlay,
  cutSeamHit,
  cutSeamLine,
  cutStrikeV1,
  cutStrikeV2,
  seamGrip,
  seamTrimBand,
  seamTrimLabel,
} from "./timelineStyles";

const SeamTrimPreviewBand: React.FC<{
  index: number;
  live: NonNullable<TimelineState["seamTrimPreview"]>;
  durationSec: number;
  pct: (t: number) => number;
}> = ({ index, live, durationSec, pct }) => {
  if (live.mode === null) return null;
  const bandFrom = Math.min(live.seamSec, live.seamSec + live.deltaSec);
  const bandTo = Math.max(live.seamSec, live.seamSec + live.deltaSec);
  const widthPct = durationSec > 0 ? ((bandTo - bandFrom) / durationSec) * 100 : 0;
  return (
    <div
      data-testid={`timeline-cut-seam-trim-${index}`}
      style={{
        ...seamTrimBand,
        left: `${pct(bandFrom)}%`,
        width: `${widthPct}%`,
        background: live.mode === "cut" ? "#FF5C5C55" : "#3DDC8455",
        borderColor: live.mode === "cut" ? "#FF5C5C" : "#3DDC84",
      }}
    >
      <span style={seamTrimLabel}>
        {live.mode === "cut" ? "cut" : "bring back"} {Math.abs(live.deltaSec).toFixed(2)}s
      </span>
    </div>
  );
};

export const TimelineCutItem: React.FC<{
  cut: NonNullable<TimelineProps["cuts"]>[number];
  index: number;
  durationSec: number;
  spans: NonNullable<TimelineProps["spans"]>;
  toLive: (sec: number) => number;
  onRestore: (index: number) => void;
  seamTrimPreview: TimelineState["seamTrimPreview"];
  beginSeamTrim: TimelineState["beginSeamTrim"];
}> = ({ cut, index, durationSec, spans, toLive, onRestore, seamTrimPreview, beginSeamTrim }) => {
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
        <div style={cutStrikeV2} />
        <div style={cutStrikeV1} />
      </div>
    );
  }
  if (spans.length === 0) return null;
  const seamSec = sourceToOutputClamped(spans, cut.src.startSec);
  const seamPct = pct(seamSec);
  const live = seamTrimPreview !== null && seamTrimPreview.index === index ? seamTrimPreview : null;
  return (
    <>
      {live ? (
        <SeamTrimPreviewBand index={index} live={live} durationSec={durationSec} pct={pct} />
      ) : null}
      <div
        role="presentation"
        data-testid={`timeline-cut-seam-start-${index}`}
        title="Drag: left cuts more before this cut, right brings its start back"
        onMouseDown={beginSeamTrim(index, "start", cut.src, spans, seamSec)}
        style={{ ...seamGrip, left: `calc(${seamPct}% - 15px)`, borderRadius: "3px 0 0 3px" }}
      >
        ‹
      </div>
      <div
        role="presentation"
        data-testid={`timeline-cut-seam-end-${index}`}
        title="Drag: right cuts more after this cut, left brings its end back"
        onMouseDown={beginSeamTrim(index, "end", cut.src, spans, seamSec)}
        style={{ ...seamGrip, left: `calc(${seamPct}% + 6px)`, borderRadius: "0 3px 3px 0" }}
      >
        ›
      </div>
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
    </>
  );
};
