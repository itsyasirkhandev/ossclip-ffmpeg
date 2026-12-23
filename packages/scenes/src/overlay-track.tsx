import React from "react";
import { AbsoluteFill, Img, Sequence, useCurrentFrame, useVideoConfig } from "remotion";
import { Gif } from "@remotion/gif";
import { enterProgress, pop } from "./anim";
import { frameWindow } from "./frames";
import { cardRect, containedRect, overlayBoxForCue } from "./overlay-rect";
import {
  cardBackdropOpacity,
  isGifFile,
  overlayEntranceScale,
  overlayFadeOut,
  overlayImageStyle,
  overlaySrc,
  type OverlayCueProps,
} from "./overlay-track-utils";
import type { FrameSize, Rect } from "./stage";

/**
 * The element the editor grabs (overlay-transform): tagged with the
 * placement id and the ONLY hittable node of the track. Everything around
 * it stays `pointer-events: none` (the Watermark rule), so an overlay
 * blocks clicks only inside its own picture, only while it is on screen.
 * Irrelevant to a headless render, which has no pointer.
 */
const editTag = (id: string) => ({
  "data-edit-overlay": id,
  style: { pointerEvents: "auto" as const },
});

/**
 * The image itself, inside its max box. A file that fails to load renders
 * NOTHING and warns (spec anti-goal: "a blank or broken box in the output") —
 * which also keeps Remotion's own handling, a `cancelRender` that kills the
 * whole render, from turning one missing logo into a missing video.
 */
const OverlayImage: React.FC<{
  cue: OverlayCueProps;
  box: Rect;
  align: "bottom" | "center";
  frame: FrameSize;
  /** The entrance scale, applied about the image's own bottom edge (or its
   * centre for a hand-placed box, which hugs no caption). */
  scale?: number;
}> = ({ cue, box, align, frame, scale }) => {
  const [failed, setFailed] = React.useState(false);
  // The decoded aspect, so the positioned element IS the picture rather than
  // its max box (containedRect). GIFs need it to place their bottom edge;
  // stills draw the same pixels either way (object-fit contain), but the
  // editor's selection box is measured off this element, and a box the
  // width of the frame around a small square logo is a box nobody can aim.
  const [aspect, setAspect] = React.useState<number | null>(null);
  if (failed) return null;
  const origin = align === "bottom" ? "center bottom" : "center";
  const rect = aspect === null ? box : containedRect(box, aspect, frame, align);
  const tag = editTag(cue.id);
  const src = overlaySrc(cue.file);
  const onError = () => {
    console.warn(`overlay ${cue.id}: could not load ${cue.file} — skipped`);
    setFailed(true);
  };
  if (isGifFile(cue.file)) {
    return (
      <div
        data-edit-overlay={tag["data-edit-overlay"]}
        style={{ ...overlayImageStyle(rect, scale, origin), ...tag.style }}
      >
        <Gif
          src={src}
          fit="contain"
          // Loops over the overlay's window (spec §Rendering, GIF).
          loopBehavior="loop"
          style={{ width: "100%", height: "100%" }}
          onLoad={(info) => setAspect(info.width / info.height)}
          onError={onError}
        />
      </div>
    );
  }
  return (
    <div
      data-edit-overlay={tag["data-edit-overlay"]}
      style={{ ...overlayImageStyle(rect, scale, origin), ...tag.style }}
    >
      <Img
        src={src}
        onError={onError}
        onLoad={(e) => {
          const img = e.currentTarget;
          if (img.naturalWidth > 0 && img.naturalHeight > 0)
            setAspect(img.naturalWidth / img.naturalHeight);
        }}
        style={{
          width: "100%",
          height: "100%",
          // Ruling R2: the box is the MAX; contain keeps the aspect, and the
          // overlay hugs the box's caption-side edge.
          objectFit: "contain",
          objectPosition: align === "bottom" ? "center bottom" : "center",
        }}
      />
    </div>
  );
};

const OverlayLook: React.FC<{
  cue: OverlayCueProps;
  durationInFrames: number;
  captionTopAt: (tSec: number) => number | null;
  captionBottomAt: (tSec: number) => number | null;
  graphicRectAt: (tSec: number) => Rect | undefined;
}> = ({ cue, durationInFrames, captionTopAt, captionBottomAt, graphicRectAt }) => {
  const local = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const frame = { width, height };
  const p = enterProgress(local, fps);
  const out = overlayFadeOut(local, durationInFrames, fps);
  const entrance = pop(p);
  // Memoised, and ahead of the card branch to keep the hook order: the box
  // is constant over the cue's window (overlayBoxForCue), and sampling every
  // frame of the window on every rendered frame was pure waste.
  const { look, rect: cueRect, atSec, endSec } = cue;
  const box = React.useMemo(
    () =>
      look === "overlay" && !cueRect
        ? overlayBoxForCue(
            { atSec, endSec },
            fps,
            { width, height },
            captionTopAt,
            graphicRectAt,
            captionBottomAt,
          )
        : null,
    [
      look,
      cueRect,
      atSec,
      endSec,
      fps,
      width,
      height,
      captionTopAt,
      captionBottomAt,
      graphicRectAt,
    ],
  );
  // A hand-placed box (overlay-transform) is drawn where the user put it and
  // dodges nothing: they moved it, so the caption-clearing placement no
  // longer speaks for them. Centred in its box, popping about its centre.
  if (cue.look === "overlay" && cue.rect) {
    return (
      <AbsoluteFill style={{ pointerEvents: "none", opacity: p * out }}>
        <OverlayImage
          cue={cue}
          box={cue.rect}
          align="center"
          frame={frame}
          scale={overlayEntranceScale(p)}
        />
      </AbsoluteFill>
    );
  }
  if (cue.look === "card" || box === null) {
    return (
      <AbsoluteFill style={{ pointerEvents: "none", opacity: out }}>
        <AbsoluteFill
          style={{ backgroundColor: "black", opacity: cardBackdropOpacity(local, fps) }}
        />
        <AbsoluteFill style={{ opacity: p, transform: entrance.transform }}>
          {/* The card's black stays full-frame; a hand-placed box moves
              only the picture on it (overlay-transform). */}
          <OverlayImage cue={cue} box={cue.rect ?? cardRect(frame)} align="center" frame={frame} />
        </AbsoluteFill>
      </AbsoluteFill>
    );
  }
  return (
    <AbsoluteFill style={{ pointerEvents: "none", opacity: p * out }}>
      {/* The scale goes to the image's own element (overlayImageStyle), never
          to a full-frame layer — see there for the caption overlap that cost. */}
      <OverlayImage
        cue={cue}
        box={box}
        align="bottom"
        frame={frame}
        scale={overlayEntranceScale(p)}
      />
    </AbsoluteFill>
  );
};

/**
 * Library logos, images and GIFs on cue (overlay-library spec §Rendering):
 * one `<Sequence>` per cue, mounted after the captions so an overlay is
 * painted above them — which is why its PLACEMENT, not the stacking order,
 * is what keeps it off them.
 *
 * Invisible to the editor's hit-test EXCEPT the picture itself, which is
 * tagged `data-edit-overlay` (overlay-transform: the user asked for the
 * move/resize every other on-canvas thing has, reversing the original spec's
 * "no drag-to-move" non-goal). The layers around it stay `pointer-events:
 * none`, the Watermark/CoverInVideo rule.
 */
export const OverlayTrack: React.FC<{
  cues: OverlayCueProps[];
  captionTopAt: (tSec: number) => number | null;
  /** The lowest caption bottom on screen — the band below a high caption (ruling R19). */
  captionBottomAt: (tSec: number) => number | null;
  graphicRectAt: (tSec: number) => Rect | undefined;
}> = ({ cues, captionTopAt, captionBottomAt, graphicRectAt }) => {
  const { fps, durationInFrames: total } = useVideoConfig();
  return (
    <>
      {cues.map((cue) => {
        // §115: the end frame from the end TIME. A cue past the last frame
        // is dropped, `visibleSfxCues`' rule.
        const { from, durationInFrames } = frameWindow(cue.atSec, cue.endSec, fps);
        if (from >= total) return null;
        return (
          <Sequence
            key={`${cue.id}:${cue.atSec}:${cue.endSec}`}
            from={from}
            durationInFrames={durationInFrames}
            layout="none"
          >
            <OverlayLook
              cue={cue}
              durationInFrames={durationInFrames}
              captionTopAt={captionTopAt}
              captionBottomAt={captionBottomAt}
              graphicRectAt={graphicRectAt}
            />
          </Sequence>
        );
      })}
    </>
  );
};
