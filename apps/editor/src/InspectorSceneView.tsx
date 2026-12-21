import React from "react";
import {
  ADDED_OFFERED,
  autoMatchSfxForCue,
  EntrancePresetSchema,
  SceneTransitionSchema,
  TextAnimationSchema,
  LayoutSchema,
  scalarPropControls,
  SceneComponentIdSchema,
  sceneKeyRoot,
  type EntrancePreset,
  type SceneTransition,
  type TextAnimation,
  type SceneCue,
} from "@clipyk/core/browser";
import { graphicDeleteFor } from "./deleteScene";
import { button, label, numberInput, row, section, type InspectorProps } from "./inspectorTypes";
import {
  blurActive,
  collectHiddenElements,
  commitSceneChunkCut,
  createSceneLookWriters,
  findRestorableScenes,
  resolveClockCallbacks,
} from "./inspectorHelpers";
import { InspectorIconPicker } from "./InspectorIconPicker";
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
            type="button"
            data-testid={`restore-element-${id}`}
            style={{ ...button, color: "#5FBF77", border: "1px solid #468757", padding: "4px 8px" }}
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
  const { edits, anchorText, onSelect } = p.props;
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
          style={{
            fontSize: 13,
            fontFamily: "ui-monospace, 'SF Mono', monospace",
            fontVariantNumeric: "tabular-nums",
          }}
        >
          {cue.startSec.toFixed(2)}s – {cue.endSec.toFixed(2)}s
          <span style={{ color: "#9A9AA3" }}>
            {"  "}({(cue.endSec - cue.startSec).toFixed(2)}s)
          </span>
        </div>
        <div style={{ fontSize: 12, color: cue.pinned ? "#FFE14D" : "#9A9AA3" }}>
          {timingStatus}
        </div>
        {!cue.pinned && anchorText ? (
          <div
            style={{
              fontSize: 12,
              color: "#9A9AA3",
              fontStyle: "italic",
              fontFamily: "var(--font-sans-arabic)",
            }}
          >
            “<bdi>{anchorText}</bdi>”
          </div>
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
              const del = graphicDeleteFor(selection.sceneId);
              if (del.kind === "removeAdded") {
                edits.removeAddedScene(del.id);
                if (sceneKeyRoot(selection.sceneId) === del.id) onSelect(null);
              } else {
                edits.hideScene(del.sceneId);
              }
            }}
          >
            Delete scene
          </button>
        </div>
      ) : null}
      <SceneHiddenElementsSection hiddenElements={hiddenElements} edits={edits} />
      <div style={section}>
        <div style={{ fontSize: 12, color: "#9A9AA3" }}>
          Removes this window from the output. The preview stops playing it immediately. Restore
          lives on the seam it leaves on the timeline.
        </div>
        <button
          data-testid="cut-chunk"
          style={button}
          onClick={() => {
            blurActive();
            commitSceneChunkCut({
              cue,
              edits,
              fromLive: p.fromLive,
              hasOldClockPreimage: p.hasOldClockPreimage,
              toSourceSec: p.toSourceSec,
              onClockRefused: p.onClockRefused,
            });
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
        {startSec.toFixed(2)}s – {endSec.toFixed(2)}s ({(endSec - startSec).toFixed(2)}s), dropped
        on the next render.
      </div>
    </div>
    <div style={section}>
      <button
        type="button"
        data-testid="restore-chunk"
        style={{ ...button, color: "#5FBF77", border: "1px solid #468757" }}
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
          The playhead is outside this block. Edits here preview once playback enters its window.
        </div>
      ) : null}
      {isPlain ? (
        <div style={{ fontSize: 12, color: "#9A9AA3" }}>
          A continuous stretch of the talking head with no graphic. Frame it below; its window
          follows the cut.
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
            type="button"
            data-testid={`restore-scene-${g.id}`}
            style={{ ...button, color: "#5FBF77", border: "1px solid #468757" }}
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
  const value =
    typeof rawValue === "string" || typeof rawValue === "number"
      ? String(rawValue)
      : (options[0] ?? "");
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

function canShowEditGraphicButton(
  props: InspectorProps,
  isPlain: boolean,
  cue: SceneCue,
  sceneId: string,
): boolean {
  if (props.onEditGraphic === undefined || isPlain || cue.component === undefined) return false;
  if (props.canEditGraphic !== undefined) return props.canEditGraphic(sceneId);
  return (ADDED_OFFERED as readonly string[]).includes(cue.component);
}

const SceneEntranceAndSfxControls: React.FC<{
  sceneId: string;
  cue: NonNullable<InspectorProps["cue"]>;
  edits: InspectorProps["edits"];
  sfxLibrary: InspectorProps["sfxLibrary"];
}> = ({ sceneId, cue, edits, sfxLibrary }) => (
  <>
    <div style={row}>
      <span style={label}>Entrance</span>
      <select
        style={numberInput}
        aria-label="Entrance animation"
        data-testid="entrance-select"
        value={cue.entrance ?? "default"}
        onChange={(e) => edits.patchEntrance(sceneId, e.target.value as EntrancePreset)}
      >
        {EntrancePresetSchema.options.map((preset) => (
          <option key={preset} value={preset}>
            {preset}
          </option>
        ))}
      </select>
    </div>
    <div style={row}>
      <span style={label}>Transition</span>
      <select
        style={numberInput}
        aria-label="Scene transition"
        data-testid="transition-select"
        value={cue.transition ?? "none"}
        onChange={(e) => edits.patchTransition(sceneId, e.target.value as SceneTransition)}
      >
        {SceneTransitionSchema.options.map((tr) => (
          <option key={tr} value={tr}>
            {tr}
          </option>
        ))}
      </select>
    </div>
    {cue.component === "TitleCard" ? (
      <div style={row}>
        <span style={label}>Text Animation</span>
        <select
          style={numberInput}
          aria-label="Title text animation"
          data-testid="text-animation-select"
          value={cue.textAnimation ?? "default"}
          onChange={(e) => edits.patchTextAnimation(sceneId, e.target.value as TextAnimation)}
        >
          {TextAnimationSchema.options.map((ta) => (
            <option key={ta} value={ta}>
              {ta}
            </option>
          ))}
        </select>
      </div>
    ) : null}
    {cue.anchor && sfxLibrary && sfxLibrary.length > 0 ? (
      <button
        type="button"
        data-testid="auto-match-sfx"
        style={button}
        onClick={() => {
          blurActive();
          const match = autoMatchSfxForCue(
            cue,
            sfxLibrary.map((s) => s.id),
          );
          if (match && cue.anchor) {
            edits.addSfx(match.soundId, cue.anchor.startWord, match.gain);
          }
        }}
      >
        Auto-match SFX
      </button>
    ) : null}
  </>
);

export const SceneInspectorView: React.FC<{
  selection: NonNullable<InspectorProps["selection"]>;
  cue: NonNullable<InspectorProps["cue"]>;
  props: InspectorProps;
}> = ({ selection, cue, props }) => {
  const { edits, deletedScenes = [], playheadSec, toSourceSec = null, onEditGraphic } = props;
  const { fromLive, hasOldClockPreimage, onClockRefused } = resolveClockCallbacks(props);
  const isPlain = cue.kind === "plain";
  const writers = createSceneLookWriters({
    selection,
    cue,
    edits,
    cueClock: props.cueClock ?? null,
    allSceneIds: props.allSceneIds,
    sceneCues: props.sceneCues ?? [],
    allTakeRanges: props.allTakeRanges ?? [],
    onVideoPreview: props.onVideoPreview,
    onClockRefused,
  });
  const restorableScenes = findRestorableScenes(isPlain, deletedScenes, cue);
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
  const hiddenElements = collectHiddenElements(cue.elements, selection.sceneId, edits.doc.scenes);
  const showEditGraphic = canShowEditGraphicButton(props, isPlain, cue, selection.sceneId);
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
        {showEditGraphic && onEditGraphic !== undefined ? (
          <button
            type="button"
            data-testid="edit-graphic"
            style={{ ...button, color: "#EDEDF2", borderColor: "#2A2A33" }}
            title="Edit this graphic's text and start timing"
            onClick={() => onEditGraphic(selection.sceneId)}
          >
            Edit graphic…
          </button>
        ) : null}
        {!isPlain && cue.component ? (
          <div style={row}>
            <span style={label}>Component</span>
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
        {!isPlain && cue.component
          ? scalarPropControls(cue.component).map((control) =>
              cue.component === "TechBadge" && control.key === "icon" ? (
                <InspectorIconPicker
                  key={control.key}
                  sceneId={selection.sceneId}
                  iconValue={
                    typeof cue.props?.icon === "string"
                      ? cue.props.icon
                      : typeof control.fallback === "string"
                        ? control.fallback
                        : "sparkles"
                  }
                  logoUrl={typeof cue.props?.logoUrl === "string" ? cue.props.logoUrl : ""}
                  edits={edits}
                />
              ) : (
                <SceneScalarPropControlRow
                  key={control.key}
                  sceneId={selection.sceneId}
                  control={control}
                  rawValue={cue.props?.[control.key]}
                  edits={edits}
                />
              ),
            )
          : null}
        <div style={row}>
          <span style={label}>Layout</span>
          <select
            style={numberInput}
            aria-label="Scene layout"
            data-testid="layout-select"
            value={cue.layout}
            onChange={(e) => writers.writeLayout(e.target.value as SceneCue["layout"])}
          >
            {LayoutSchema.options.map((id) => (
              <option key={id} value={id}>
                {id}
              </option>
            ))}
          </select>
        </div>
        {!isPlain ? (
          <SceneEntranceAndSfxControls
            sceneId={selection.sceneId}
            cue={cue}
            edits={edits}
            sfxLibrary={props.sfxLibrary}
          />
        ) : null}
      </div>
      <SceneVideoAudioSection
        selection={selection}
        cue={cue}
        props={props}
        isPlain={isPlain}
        writers={writers}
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
