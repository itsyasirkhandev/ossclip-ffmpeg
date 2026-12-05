// @vitest-environment jsdom
import React, { act } from "react";
import { vi } from "vitest";
import {
  applyOverrides,
  livePreviewMap,
  previewClockMappers,
  resolveSrcTimingPins,
  type OverrideDoc,
  type KeptSpan,
  type SceneCue,
  type Segment,
} from "@ossclip/core/browser";
import { Timeline } from "../src/Timeline";
import { useEdits } from "../src/useEdits";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

export const cue: SceneCue = {
  id: "scene-0",
  kind: "graphic",
  layout: "lower-third",
  component: "TitleCard",
  props: { title: "SHIP IT" },
  startSec: 0,
  endSec: 10,
};

export function Harness({
  cuts,
  spans,
  cues = [cue],
  playerRef = { current: null },
  onSelect = vi.fn(),
  toLive,
  durationSec = 10,
}: {
  cues?: SceneCue[];
  /** Loosely typed on purpose: tests hand in a tiny seekTo/eventing stub, not
   * a whole Remotion player. */
  playerRef?: { current: unknown };
  onSelect?: (sel: { sceneId: string; elementId: string | null } | null) => void;
  /** Pre-loaded into `edits.doc.cuts` before Timeline ever renders (mirrors
   * App.tsx's real wiring, `cuts={edits.doc.cuts}`) — NOT a static prop.
   * `restoreChunk`'s effect on the timeline can only be observed if
   * Timeline is fed the SAME reducer state the click mutates; a bare static
   * `cuts` prop would make the seam immortal no matter what the click does. */
  cuts?: { startSec: number; endSec: number; src?: { startSec: number; endSec: number } }[];
  spans?: KeptSpan[];
  /** The struck band's display mapping under a live cleanup veto (step 4
   * follow-up) — omitted everywhere else, so every pre-existing test pins
   * the identity-default (no-veto) path. */
  toLive?: (sec: number) => number;
  /** The ruler's own length — App passes `live.outputDurationSec`, which a
   * LIVE cut SHORTENS (cut-review rework). Defaults to 10, so every
   * pre-existing test keeps its hand-computed percentages. */
  durationSec?: number;
} = {}) {
  const edits = useEdits();
  React.useEffect(() => {
    if (cuts) {
      edits.load({ theme: {}, scenes: {}, captions: {}, splits: [], cuts });
    }
    // Re-loads whenever the TEST passes a new `cuts` array reference — some
    // tests re-render the Harness mid-test with a different `cuts` prop to
    // simulate "the doc changed"; a mount-once effect would miss that.
    // Internal state changes (e.g. a click dispatching `restoreChunk`)
    // re-render Harness with the SAME `cuts` prop reference, so this does
    // NOT fire again and clobber what the click just did.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cuts]);
  return React.createElement(
    "div",
    null,
    // A stand-in for the Inspector's own text field, focused independently
    // of Timeline — the fix under test is that ANY mousedown on the
    // timeline strip blurs whatever field currently has focus, wherever it
    // lives in the app, not just inside Timeline's own DOM.
    React.createElement("input", { "data-testid": "outside-field" }),
    React.createElement(Timeline, {
      cues,
      ghosts: [],
      cuts: edits.doc.cuts,
      spans,
      durationSec,
      fps: 30,
      playerRef: playerRef as never,
      selection: null,
      onSelect,
      edits,
      toLive,
    }),
  );
}

