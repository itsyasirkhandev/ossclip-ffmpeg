import type React from "react";
import { chipMenuLabels } from "./cleanup";
import { ContextMenu } from "./ContextMenu";
import { blurTypingElement } from "./overlayUtils";
import { useTimelineState, type TimelineProps } from "./timelineState";
import { scroller, strip } from "./timelineStyles";
import {
  TimelineBlurLane,
  TimelineRemovalLane,
  TimelineSfxLane,
  TimelineZoomBar,
  TimelineScreenFocusLane,
  TimelineZoomRegionLane,
} from "./TimelineAuxLanes";
import { TimelineOverlayLane } from "./TimelineOverlayLane";
import { TimelineRuler, TimelineTrack } from "./TimelineTrackView";

export type { TimelineProps };

export const Timeline: React.FC<TimelineProps> = (props) => {
  const s = useTimelineState(props);
  const { edits, durationSec, fps, onRevived } = props;
  const { chipMenu, setChipMenu, overlayMenu, setOverlayMenu, scrollerRef, zoom, frame } = s;
  const playheadPct = durationSec > 0 ? Math.min(1, frame / fps / durationSec) * 100 : 0;

  return (
    <div style={strip} onMouseDownCapture={blurTypingElement}>
      {overlayMenu !== null ? (
        <ContextMenu
          x={overlayMenu.x}
          y={overlayMenu.y}
          onClose={() => setOverlayMenu(null)}
          items={[
            {
              label: "Add logo/image here…",
              onPick: () => props.onAddOverlayAt?.(overlayMenu.sec),
            },
          ]}
        />
      ) : null}
      {chipMenu !== null
        ? (() => {
            const labels = chipMenuLabels(chipMenu.seam);
            const { srcIn, srcOut } = chipMenu.seam;
            return (
              <ContextMenu
                x={chipMenu.x}
                y={chipMenu.y}
                onClose={() => setChipMenu(null)}
                items={[
                  {
                    label: labels.keep,
                    onPick: () => {
                      edits.toggleKept(srcIn, srcOut);
                      // The chip's own rule: this item RE-REMOVES an already
                      // vetoed seam, and only the keep direction revives
                      // material worth re-decoding (`onRevived`).
                      if (!chipMenu.seam.vetoed) onRevived?.(srcIn, srcOut);
                    },
                  },
                  {
                    label: labels.dismiss,
                    onPick: () => {
                      edits.dismissRemoval(srcIn, srcOut);
                      // A dismissal ("not a retake") always keeps the
                      // material — there is no direction to guard here.
                      onRevived?.(srcIn, srcOut);
                    },
                  },
                ]}
              />
            );
          })()
        : null}
      <TimelineZoomBar props={props} s={s} />
      <div ref={scrollerRef} data-testid="timeline-scroller" style={scroller}>
        <div style={{ width: `${zoom * 100}%`, minWidth: "100%", paddingBottom: 6 }}>
          <TimelineRemovalLane props={props} s={s} />
          <TimelineSfxLane props={props} s={s} />
          <TimelineOverlayLane props={props} s={s} />
          <TimelineBlurLane props={props} s={s} />
          <TimelineZoomRegionLane props={props} />
          <TimelineScreenFocusLane props={props} />
          <TimelineRuler props={props} s={s} />
          <TimelineTrack props={props} s={s} playheadPct={playheadPct} />
        </div>
      </div>
    </div>
  );
};
