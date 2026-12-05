import React from "react";
import { vi } from "vitest";
import {
  defaultTheme,
  type OverrideDoc,
  type SceneCue,
} from "@ossclip/core/browser";
import { Inspector } from "../src/Inspector";
import { useEdits } from "../src/useEdits";

export const graphicCue: SceneCue = {
  id: "scene-0",
  kind: "graphic",
  layout: "lower-third",
  component: "TitleCard",
  props: { title: "SHIP IT", eyebrow: "BREAKING" },
  startSec: 0,
  endSec: 30,
  elements: { title: { scale: 1.4 } },
};

export const takeCue: SceneCue = {
  id: "take-0",
  kind: "plain",
  layout: "video-top",
  startSec: 30,
  endSec: 40,
};

/**
 * Wires a real `useEdits()` reducer to `Inspector` so a button's `onClick`
 * runs the ACTUAL dispatch/re-render cycle — this is what distinguishes
 * "Delete scene" (which switches the whole panel to the restore view,
 * unmounting the button) from "Reset element" (which re-renders the SAME
 * panel shape, keeping the button's DOM node and its focus). Both cases are
 * covered because the bug 4 fix (`blurActive` in Inspector.tsx) has to hold
 * for both, not just the one where an incidental unmount already helped.
 */
export function Harness({
  selection,
  cue = graphicCue,
  initialCuts,
  initialScenes,
  onSelect = () => {},
  onDocChange,
  fromLive,
  hasOldClockPreimage,
  toSourceSec,
  onClockRefused,
}: {
  selection: { sceneId: string; elementId: string | null };
  cue?: SceneCue;
  /** Pre-loads `doc.cuts` (like a workdir the editor re-opened) before the
   * Inspector ever mounts — for the "already cut" view, which the Harness's
   * own dispatch cycle can't reach any other way (there's no "select an
   * already-cut block" gesture to simulate; the match is on window). `src`
   * is settable so tests can cover the review fix wave's finding 1: an
   * ALREADY-APPLIED cut (src present) must NEVER trigger this view, even on
   * an exact window match. */
  initialCuts?: { startSec: number; endSec: number; src?: { startSec: number; endSec: number } }[];
  /**
   * Pre-loads `doc.scenes[id].elements` for one or more scene ids (PLAN
   * Task 2; keyed by id rather than fixed to "scene-0" per the review fix
   * wave — the split-half Restore test needs to preload the ROOT id, which
   * is a DIFFERENT scene than the half `selection.sceneId` points at) —
   * same mount-once-load shape as `initialCuts`. The `cue` prop this
   * Harness hands to `Inspector` is STATIC (it never re-derives from
   * `edits.doc` the way App.tsx's real `live` memo does), so a Restore
   * click's effect is only observable through `edits.doc` itself — this is
   * what gives that click a real entry to act on rather than a no-op
   * against an empty doc.
   */
  initialScenes?: Record<
    string,
    { elements: Record<string, { dx?: number; dy?: number; scale?: number; hidden?: boolean }> }
  >;
  onSelect?: (s: { sceneId: string; elementId: string | null } | null) => void;
  /** Fires on every render with the CURRENT `edits.doc` — the only way this
   * Harness exposes the real reducer state to a test's assertions. */
  onDocChange?: (doc: OverrideDoc) => void;
  /** The cut button's write boundary under a live cleanup veto (step 4
   * follow-up) — omitted everywhere else, so every pre-existing test pins
   * the identity-default (no-veto) path. `toSourceSec` omitted likewise
   * pins Inspector's null default: the no-source-mapper fallback, which is
   * the pre-rework flow verbatim. */
  fromLive?: (sec: number) => number;
  hasOldClockPreimage?: (sec: number) => boolean;
  toSourceSec?: ((sec: number) => number) | null;
  onClockRefused?: (message: string) => void;
}) {
  const edits = useEdits();
  React.useEffect(() => {
    if (initialCuts || initialScenes) {
      edits.load({
        theme: {},
        scenes: initialScenes
          ? Object.fromEntries(
              Object.entries(initialScenes).map(([id, s]) => [id, { props: {}, ...s }]),
            )
          : {},
        captions: {},
        splits: [],
        cuts: initialCuts ?? [],
      });
    }
    // Mount-once load, same shape as App.tsx's own `loadProduction` effect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Runs after every render (no dep array) — a plain effect, not a render-
  // time call, so it stays a side effect rather than breaking React's
  // render-must-be-pure rule just to hand a test its assertion data.
  React.useEffect(() => {
    onDocChange?.(edits.doc);
  });
  return React.createElement(Inspector, {
    selection,
    cue,
    frame: { width: 1080, height: 1920 },
    allSceneIds: ["scene-0"],
    edits,
    onSelect,
    resolvedTheme: defaultTheme,
    onVideoPreview: vi.fn(),
    fromLive,
    hasOldClockPreimage,
    toSourceSec,
    onClockRefused,
  });
}
