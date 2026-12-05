import React from "react";
import {
  LayoutSchema,
  scalarPropControls,
  SceneComponentIdSchema,
  type SceneCue,
} from "@ossclip/core/browser";
import {
  button,
  dangerButton,
  label,
  numberInput,
  pairGrid,
  row,
  section,
  textInput,
  type InspectorProps,
} from "./inspectorTypes";
import {
  blurActive,
  collectHiddenElements,
  commitSceneChunkCut,
  findRestorableScenes,
  resolveClockCallbacks,
} from "./inspectorHelpers";
import { NumberField, OverlayAddSection, SfxAddSection } from "./InspectorFields";
import { SceneVideoAudioSection } from "./InspectorSceneSections";

const SceneHiddenElementsSection: React.FC<{
  hiddenElements: Array<{ id: string; owningSceneId: string }>;
  edits: InspectorProps["edits"];
}> = ({ hiddenElements, edits }) => {
  if (hiddenElements.length === 0) return null;
  return (
    <div style={section}>
      <span style={label}>Hidden elements</span>
      {hiddenElements.map(({ id, owningSceneId }) => (
        <div
          key={id}
          style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}
        >
          <span style={{ fontSize: 13, fontFamily: "ui-monospace, monospace", color: "#C9C9D4" }}>
            {id}
          </span>
          <button
            data-testid={`restore-element-${id}`}
            style={{ ...button, color: "#5FBF77", border: "1px solid #24402c", padding: "4px 8px" }}
            onClick={() => {
              blurActive();
              edits.restoreElement(owningSceneId, id);
            }}
          >
            Restore
          </button>
        </div>
      ))}
    </div>
  );
};

const SceneTimingActionsSection: React.FC<{
  selection: NonNullable<InspectorProps["selection"]>;
  cue: NonNullable<InspectorProps["cue"]>;
  props: InspectorProps;
  isPlain: boolean;
  hiddenElements: Array<{ id: string; owningSceneId: string }>;
  fromLive: (sec: number) => number;
  hasOldClockPreimage: (liveSec: number) => boolean;
  toSourceSec: ((liveSec: number) => number) | null;
  onClockRefused: (message: string) => void;
}> = (p) => {
  const { selection, cue, isPlain, hiddenElements } = p;
  const { edits, anchorText } = p.props;
  const timingStatus = isPlain
    ? "Derived from the cut (not movable)"
    : cue.pinned
      ? "Pinned to these times"
      : "Tracking transcript";
  return (
    <>
      <div style={section}>
        <span style={label}>Timing</span>
        <div
          data-testid="timing-range"
          style={{ fontSize: 13, fontFamily: "ui-monospace, 'SF Mono', monospace" }}
        >
          {cue.startSec.toFixed(2)}s – {cue.endSec.toFixed(2)}s
          <span style={{ color: "#9A9AA3" }}>
            {"  "}({(cue.endSec - cue.startSec).toFixed(2)}s)
          </span>
        </div>
        <div style={{ fontSize: 12, color: cue.pinned ? "#FFE14D" : "#9A9AA3" }}>{timingStatus}</div>
        {!cue.pinned && anchorText ? (
          <div style={{ fontSize: 12, color: "#9A9AA3", fontStyle: "italic" }}>“{anchorText}”</div>
        ) : null}
        {cue.pinned ? (
          <button
            style={button}
            onClick={() => {
              blurActive();
              edits.clearTiming(selection.sceneId);
            }}
          >
            Un-pin (re-anchor to words)
          </button>
        ) : null}
      </div>
      {!isPlain ? (
        <div style={section}>
          <button
            data-testid="delete-scene"
            style={button}
            onClick={() => {
              blurActive();
              edits.hideScene(selection.sceneId);
            }}
          >
            Delete scene
          </button>
        </div>
      ) : null}
      <SceneHiddenElementsSection hiddenElements={hiddenElements} edits={edits} />
      <div style={section}>
        <div style={{ fontSize: 12, color: "#9A9AA3" }}>
          Removes this window from the output. The preview stops playing it immediately — Restore
          lives on the seam it leaves on the timeline.
        </div>
        <button
          data-testid="cut-chunk"
          style={button}
          onClick={() => {
            blurActive();
            commitSceneChunkCut({ cue, edits, fromLive: p.fromLive, hasOldClockPreimage: p.hasOldClockPreimage, toSourceSec: p.toSourceSec, onClockRefused: p.onClockRefused });
          }}
        >
          Delete this chunk
        </button>
      </div>
    </>
  );
};


const SceneMarkedCutView: React.FC<{
  sceneId: string;
  isPlain: boolean;
  startSec: number;
  endSec: number;
  onRestore: () => void;
}> = ({ sceneId, isPlain, startSec, endSec, onRestore }) => (
  <div>
    <div style={section}>
      <span style={label}>{isPlain ? "Take" : "Scene"}</span>
      <div style={{ fontSize: 15, fontWeight: 700, fontFamily: "ui-monospace, monospace" }}>
        {sceneId} <span style={{ color: "#9A9AA3", fontWeight: 400 }}>(marked for removal)</span>
      </div>
      <div style={{ fontSize: 12, color: "#9A9AA3" }}>
        {startSec.toFixed(2)}s – {endSec.toFixed(2)}s ({(endSec - startSec).toFixed(2)}s) — dropped on
        the next produce/Render.
      </div>
    </div>
    <div style={section}>
      <button
        data-testid="restore-chunk"
        style={{ ...button, color: "#5FBF77", border: "1px solid #24402c" }}
        onClick={() => {
          blurActive();
          onRestore();
        }}
      >
        Restore chunk
      </button>
    </div>
  </div>
);


const SceneHeaderSection: React.FC<{
  sceneId: string;
  isPlain: boolean;
  cue: NonNullable<InspectorProps["cue"]>;
  playheadSec: InspectorProps["playheadSec"];
}> = ({ sceneId, isPlain, cue, playheadSec }) => {
  const ph = playheadSec?.();
  const outside = ph !== undefined && (ph < cue.startSec || ph >= cue.endSec);
  return (
    <div style={section}>
      <span style={label}>{isPlain ? "Take" : "Scene"}</span>
      <div style={{ fontSize: 15, fontWeight: 700, fontFamily: "ui-monospace, monospace" }}>
        {sceneId}
      </div>
      {outside ? (
        <div data-testid="playhead-outside-hint" style={{ fontSize: 12, color: "#FFE14D" }}>
          The playhead is outside this block. Edits here preview once
          playback enters its window.
        </div>
      ) : null}
      {isPlain ? (
        <div style={{ fontSize: 12, color: "#9A9AA3" }}>
          A continuous stretch of the talking head with no graphic. Frame it
          below; its window follows the cut.
        </div>
      ) : null}
    </div>
  );
};

const SceneRestorableList: React.FC<{
  restorableScenes: NonNullable<InspectorProps["deletedScenes"]>;
  edits: InspectorProps["edits"];
}> = ({ restorableScenes, edits }) => {
  if (restorableScenes.length === 0) return null;
  return (
    <div style={section}>
      <span style={label}>Deleted here</span>
      {restorableScenes.map((g) => (
        <React.Fragment key={g.id}>
          <div style={{ fontSize: 12, color: "#9A9AA3" }}>
            <span style={{ fontFamily: "ui-monospace, monospace" }}>{g.id}</span>
            {". Its graphic is off, so the window plays as this take."}
          </div>
          <button
            data-testid={`restore-scene-${g.id}`}
            style={{ ...button, color: "#5FBF77", border: "1px solid #24402c" }}
            onClick={() => {
              blurActive();
              edits.restoreScene(g.id);
            }}
          >
            Restore {g.id}
          </button>
        </React.Fragment>
      ))}
    </div>
  );
};

const SceneScalarPropControlRow: React.FC<{
  sceneId: string;
  control: ReturnType<typeof scalarPropControls>[number];
  rawValue: unknown;
  edits: InspectorProps["edits"];
}> = ({ sceneId, control, rawValue, edits }) => {
  if (control.kind === "boolean") {
    const checked = typeof rawValue === "boolean" ? rawValue : control.fallback === true;
    return (
      <div style={row}>
        <span style={label}>{control.key}</span>
        <input
          type="checkbox"
          aria-label={control.key}
          data-testid={`prop-${control.key}`}
          checked={checked}
          onChange={(e) => edits.patchProps(sceneId, { [control.key]: e.target.checked })}
        />
      </div>
    );
  }
  const options = control.options ?? [];
  const value = String(rawValue ?? options[0] ?? "");
  return (
    <div style={row}>
      <span style={label}>{control.key}</span>
      <select
        aria-label={control.key}
        style={numberInput}
        data-testid={`prop-${control.key}`}
        value={value}
        onChange={(e) => edits.patchProps(sceneId, { [control.key]: e.target.value })}
      >
        {options.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    </div>
  );
};


export const SceneInspectorView: React.FC<{
  selection: NonNullable<InspectorProps["selection"]>;
  cue: NonNullable<InspectorProps["cue"]>;
  props: InspectorProps;
}> = ({ selection, cue, props }) => {
  const { edits, onSelect, deletedScenes = [], playheadSec, toSourceSec = null } = props;
  const { fromLive, hasOldClockPreimage, onClockRefused } = resolveClockCallbacks(props);
    const isPlain = cue.kind === "plain";
    // Deleted scenes whose window this cue covers (field report 2026-08-31,
    // second round): a hidden scene is not selectable anywhere any more —
    // App remaps such a selection to the take `fillPlainCues` minted, which
    // is the cue the player actually reads, so the framing/caption controls
    // WORK (edits keyed to the deleted id landed nowhere). Restore rides
    // this take's panel as a chip per covered scene.
    const restorableScenes = findRestorableScenes(isPlain, deletedScenes, cue);
    // A cut chunk, NOT YET APPLIED (PLAN 2026-08-04 Task 4c; keyed to
    // `src`-LESS cuts only per the review fix wave's finding 1): matched by
    // exact window equality against `cue`'s OWN startSec/endSec. Safe as
    // exact equality (not a tolerance) because both numbers trace back to
    // the SAME value with no arithmetic in between — `cutChunk` writes the
    // cue's window verbatim, and `live` (App.tsx) never reads `doc.cuts`, so
    // the cue's own window cannot have drifted out from under the match
    // within a session. Restore is the ONLY offer here, same reasoning as
    // the hidden-scene branch above: this UI exposes no way to edit a cut's
    // range, so there is nothing else this view needs to show.
    //
    // `c.src === undefined` is load-bearing, not incidental, and the
    // cut-review rework only widened what it excludes: once ANY writer
    // resolves `src` — a past produce, or "Delete this chunk" itself now —
    // `startSec`/`endSec` are a HISTORICAL record only (schema comment on
    // `OverrideDocSchema.cuts`, packages/core/src/overrides.ts) and the
    // material at that window is GONE from the output the user is watching
    // (produce removed it, or the live preview subtracted it). A live cue's
    // window landing on the same numbers by coincidence (a re-plan, a later
    // independent cut) is unrelated content, not "this block is still marked
    // for removal". So this branch — and the "marked for removal" copy under
    // it — now serves LEGACY src-less entries only; every applied cut's
    // Restore lives on its Timeline seam marker (`Timeline.tsx`'s
    // `cutSeamHit`), which this must never shadow.
    //
    // `findIndex`, not `find` (fix round 2, re-review): `restoreChunk` is
    // keyed by INDEX, not a window match, precisely because a src-anchored
    // and a src-less entry can share this exact window (the seam-
    // coincidence case `cutChunk`'s own comment in useEdits.ts documents) —
    // a window-filter restore would delete BOTH, including one this branch
    // never even matched. The index found here identifies exactly the
    // src-less entry this view is offering Restore for.
    const activeCutIndex = edits.doc.cuts.findIndex(
      (c) => c.src === undefined && c.startSec === cue.startSec && c.endSec === cue.endSec,
    );
    if (activeCutIndex !== -1) {
      return (
        <SceneMarkedCutView
          sceneId={selection.sceneId}
          isPlain={isPlain}
          startSec={cue.startSec}
          endSec={cue.endSec}
          onRestore={() => edits.restoreChunk(activeCutIndex)}
        />
      );
    }
    // Elements this scene's user hid one at a time (PLAN Task 2) — plain
    // takes have no `cue.elements` at all (no component, nothing to key an
    // id against), so this is naturally empty for them. Hidden elements are
    // unselectable on stage by construction (`display:none` drops them out
    // of `elementFromPoint`'s hit chain), so this list — mirroring the
    // scene-level ghost/Restore pattern above — is the ONLY way back to one
    // short of hand-editing overrides.json. Computed here, past both early
    // returns above — dead weight in either of those views, which never
    // render it (review fix wave, PLAN Task 2).
    const hiddenElements = collectHiddenElements(cue.elements, selection.sceneId, edits.doc.scenes);
    return (
      <div>
        <SceneHeaderSection
          sceneId={selection.sceneId}
          isPlain={isPlain}
          cue={cue}
          playheadSec={playheadSec}
        />
        <SceneRestorableList restorableScenes={restorableScenes} edits={edits} />
        <div style={section}>
          {!isPlain && cue.component ? (
            <div style={row}>
              <span style={label}>Component</span>
              {/* Swapping the component re-resolves props against the NEW
                  component's defaults (see `applyOverrides`) — the producer's
                  old props were shaped for a different schema and don't carry
                  over, so the swap renders something coherent instead of an
                  invalid scene. */}
              <select
                aria-label="Scene component"
                style={numberInput}
                value={cue.component}
                onChange={(e) =>
                  edits.patchComponent(
                    selection.sceneId,
                    e.target.value as NonNullable<SceneCue["component"]>,
                  )
                }
              >
                {SceneComponentIdSchema.options.map((id) => (
                  <option key={id} value={id}>
                    {id}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
          {/* Props the Text field cannot reach (§153): it renders only for
              string props, so a component's booleans had no control anywhere
              in the UI and were reachable only by hand-editing overrides.json.
              Derived from the component's own schema rather than listed here,
              so a component that gains one gets a control the day it lands —
              hand-wiring is what let ScreenshotFrame ship an edit id naming no
              prop at all. */}
          {!isPlain && cue.component
            ? scalarPropControls(cue.component).map((control) => (
                <SceneScalarPropControlRow
                  key={control.key}
                  sceneId={selection.sceneId}
                  control={control}
                  rawValue={cue.props?.[control.key]}
                  edits={edits}
                />
              ))
            : null}
          <div style={row}>
            <span style={label}>Layout</span>
            <select
              style={numberInput}
              aria-label="Scene layout"
              data-testid="layout-select"
              value={cue.layout}
              onChange={(e) => edits.patchLayout(selection.sceneId, e.target.value as SceneCue["layout"])}
            >
              {LayoutSchema.options.map((id) => (
                <option key={id} value={id}>
                  {id}
                </option>
              ))}
            </select>
          </div>
        </div>
        <SceneVideoAudioSection
          selection={selection}
          cue={cue}
          props={props}
          isPlain={isPlain}
        />
        <SceneTimingActionsSection
          selection={selection}
          cue={cue}
          props={props}
          isPlain={isPlain}
          hiddenElements={hiddenElements}
          fromLive={fromLive}
          hasOldClockPreimage={hasOldClockPreimage}
          toSourceSec={toSourceSec}
          onClockRefused={onClockRefused}
        />
      </div>
    );
};

