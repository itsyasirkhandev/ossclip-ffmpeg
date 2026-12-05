import React from "react";
import type { SceneCue } from "@ossclip/core/browser";
import { clampGraphicRect, graphicSlotFor, layoutSlots } from "@ossclip/renderer/composition";
import {
  button,
  label,
  pairGrid,
  row,
  section,
  SLIDER_MOVE_KEYS,
  type InspectorProps,
} from "./inspectorTypes";
import { blurActive, readVideoFramingValues } from "./inspectorHelpers";
import { NumberField } from "./InspectorFields";

const SceneGraphicBoxSection: React.FC<{
  selection: NonNullable<InspectorProps["selection"]>;
  cue: NonNullable<InspectorProps["cue"]>;
  edits: InspectorProps["edits"];
  frame: InspectorProps["frame"];
}> = ({ selection, cue, edits, frame }) => {
  const eff = graphicSlotFor(cue, frame);
  const boxPatch = (key: "x" | "y" | "w" | "h") => (v: number) =>
    edits.patchGraphicRect(
      selection.sceneId,
      clampGraphicRect({ ...eff, [key]: v }, frame),
      `box:${selection.sceneId}:${key}`,
    );
  return (
    <div style={section}>
      <span style={label}>Graphic box</span>
      <div style={{ fontSize: 12, color: "#9A9AA3" }}>
        Frame fractions, or drag the handles on the stage.
      </div>
      <div style={pairGrid}>
        <NumberField id="box-x" value={eff.x} min={0} max={1} dragStep={0.002} onCommit={boxPatch("x")} />
        <NumberField id="box-y" value={eff.y} min={0} max={1} dragStep={0.002} onCommit={boxPatch("y")} />
      </div>
      <div style={pairGrid}>
        <NumberField id="box-w" value={eff.w} min={0.08} max={1} dragStep={0.002} onCommit={boxPatch("w")} />
        <NumberField id="box-h" value={eff.h} min={0.05} max={1} dragStep={0.002} onCommit={boxPatch("h")} />
      </div>
      {edits.doc.scenes[selection.sceneId]?.graphicRect ? (
        <button
          data-testid="reset-box"
          style={button}
          onClick={() => {
            blurActive();
            edits.clearGraphicRect(selection.sceneId);
          }}
        >
          Reset box
        </button>
      ) : null}
    </div>
  );
};

const SceneCaptionsSection: React.FC<{
  selection: NonNullable<InspectorProps["selection"]>;
  cue: NonNullable<InspectorProps["cue"]>;
  edits: InspectorProps["edits"];
  frame: InspectorProps["frame"];
  allSceneIds: InspectorProps["allSceneIds"];
}> = ({ selection, cue, edits, frame, allSceneIds }) => {
  const autoAnchor = layoutSlots(cue.layout, undefined, [], frame).captionAnchor;
  const effY = cue.captionY ?? autoAnchor;
  const effScale = cue.captionScale ?? 1;
  const sceneDoc = edits.doc.scenes[selection.sceneId];
  const hasCaptionOverride = sceneDoc?.captionY !== undefined || sceneDoc?.captionScale !== undefined;
  return (
    <div style={section}>
      <span style={label}>Captions</span>
      <div style={row}>
        <span style={label}>
          position{"  "}
          <span style={{ color: "#EDEDF2" }}>{effY.toFixed(2)}</span>
        </span>
        <input
          type="range"
          aria-label="Caption vertical position"
          data-testid="caption-y-slider"
          min={0.05}
          max={0.95}
          step={0.01}
          value={effY}
          onChange={(e) =>
            edits.patchCaptionY(selection.sceneId, Number(e.target.value), `captionY:${selection.sceneId}`)
          }
        />
      </div>
      <div style={row}>
        <span style={label}>
          scale{"  "}
          <span style={{ color: "#EDEDF2" }}>{effScale.toFixed(2)}×</span>
        </span>
        <input
          type="range"
          aria-label="Caption scale"
          data-testid="caption-scale-slider"
          min={0.2}
          max={3}
          step={0.01}
          value={effScale}
          onChange={(e) =>
            edits.patchCaptionScale(selection.sceneId, Number(e.target.value), `captionScale:${selection.sceneId}`)
          }
        />
      </div>
      <NumberField
        id="caption-scale"
        value={effScale}
        min={0.2}
        max={3}
        dragStep={0.01}
        onCommit={(v) => edits.patchCaptionScale(selection.sceneId, v, `captionScale:${selection.sceneId}`)}
      />
      <button
        data-testid="caption-y-all"
        style={{ ...button, color: "#EDEDF2", border: "1px solid #2A2A33" }}
        title="Apply this scene's caption position and scale to every scene (one undo step)"
        onClick={() => {
          blurActive();
          edits.patchCaptionStyleAll(allSceneIds, { y: effY, scale: effScale });
        }}
      >
        Apply to all scenes
      </button>
      {hasCaptionOverride ? (
        <button
          data-testid="reset-caption-y"
          style={button}
          onClick={() => {
            blurActive();
            edits.clearCaptionStyle(selection.sceneId);
          }}
        >
          Reset captions
        </button>
      ) : null}
    </div>
  );
};

const SceneGraphicAndCaptionsSection: React.FC<{
  selection: NonNullable<InspectorProps["selection"]>;
  cue: NonNullable<InspectorProps["cue"]>;
  edits: InspectorProps["edits"];
  frame: InspectorProps["frame"];
  allSceneIds: InspectorProps["allSceneIds"];
  captionsHiddenByFlag: InspectorProps["captionsHiddenByFlag"];
  isPlain: boolean;
}> = ({ selection, cue, edits, frame, allSceneIds, captionsHiddenByFlag, isPlain }) => (
  <>
    {!isPlain ? <SceneGraphicBoxSection selection={selection} cue={cue} edits={edits} frame={frame} /> : null}
    {captionsHiddenByFlag !== true && edits.doc.captionsHidden !== true ? (
      <SceneCaptionsSection
        selection={selection}
        cue={cue}
        edits={edits}
        frame={frame}
        allSceneIds={allSceneIds}
      />
    ) : null}
  </>
);

const SceneZoomSliderRow: React.FC<{
  sceneId: string;
  scale: number;
  onVideoPreview: InspectorProps["onVideoPreview"];
  commitScale: (el: HTMLInputElement) => void;
}> = ({ sceneId, scale, onVideoPreview, commitScale }) => (
  <div style={row}>
    <span style={label}>
      zoom{"  "}
      <span style={{ color: "#EDEDF2" }}>{scale.toFixed(2)}×</span>
    </span>
    <input
      type="range"
      aria-label="Video zoom"
      data-testid="zoom-slider"
      min={0.5}
      max={3}
      step={0.01}
      value={scale}
      onChange={(e) => onVideoPreview({ sceneId, patch: { scale: Number(e.target.value) } })}
      onPointerUp={(e) => commitScale(e.target as HTMLInputElement)}
      onKeyUp={(e) => {
        if (SLIDER_MOVE_KEYS.has(e.key)) commitScale(e.target as HTMLInputElement);
      }}
    />
  </div>
);


const SceneVideoFramingSection: React.FC<{
  sceneId: string;
  video: NonNullable<InspectorProps["cue"]>["video"];
  edits: InspectorProps["edits"];
  onVideoPreview: InspectorProps["onVideoPreview"];
}> = ({ sceneId, video, edits, onVideoPreview }) => {
  const { scale, dx, dy, autoZoom } = readVideoFramingValues(video);
  const commitScale = (el: HTMLInputElement) => {
    edits.patchVideo(sceneId, { scale: Number(el.value) }, `video:${sceneId}:scale`);
    onVideoPreview(null);
  };
  return (
    <div style={section}>
      <span style={label}>Video framing</span>
      <SceneZoomSliderRow sceneId={sceneId} scale={scale} onVideoPreview={onVideoPreview} commitScale={commitScale} />
      <label
        style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 12, color: "#9A9AA3", cursor: "pointer" }}
      >
        <input
          type="checkbox"
          data-testid="auto-zoom"
          checked={autoZoom}
          onChange={(e) => edits.patchVideo(sceneId, { autoZoom: e.target.checked })}
        />
        auto zoom (the slow push composes on top of your zoom)
      </label>
      <div style={{ fontSize: 12, color: "#9A9AA3" }}>Pan: drag the picture on the stage.</div>
      <NumberField
        id="scale"
        value={scale}
        min={0.05}
        max={4}
        dragStep={0.01}
        onCommit={(v) => edits.patchVideo(sceneId, { scale: v }, `video:${sceneId}:scale`)}
      />
      <div style={pairGrid}>
        <NumberField
          id="dx"
          value={dx}
          dragStep={1}
          onCommit={(v) => edits.patchVideo(sceneId, { dx: v }, `video:${sceneId}:dx`)}
        />
        <NumberField
          id="dy"
          value={dy}
          dragStep={1}
          onCommit={(v) => edits.patchVideo(sceneId, { dy: v }, `video:${sceneId}:dy`)}
        />
      </div>
      {video ? (
        <button
          style={button}
          onClick={() => {
            blurActive();
            edits.clearVideo(sceneId);
          }}
        >
          Reset framing
        </button>
      ) : null}
    </div>
  );
};

const SceneAudioSection: React.FC<{
  sceneId: string;
  volume: number;
  edits: InspectorProps["edits"];
}> = ({ sceneId, volume, edits }) => (
  <div style={section}>
    <span style={label}>Audio</span>
    <div style={row}>
      <span style={label}>
        volume{"  "}
        <span style={{ color: "#EDEDF2" }}>
          {Math.round(volume * 100)}%
          {volume === 0 ? " · muted" : ""}
        </span>
      </span>
    </div>
    <input
      type="range"
      aria-label="Video volume"
      data-testid="volume-slider"
      min={0}
      max={4}
      step={0.05}
      value={volume}
      onChange={(e) =>
        edits.patchVideo(sceneId, { volume: Number(e.target.value) }, `video:${sceneId}:volume`)
      }
    />
    <div style={{ fontSize: 12, color: "#9A9AA3" }}>
      This window only, for a clip recorded quieter than the rest. Above 100% amplifies (preview
      and render); very high boosts also raise the recording's noise floor.
    </div>
  </div>
);

const ScenePipBubbleSection: React.FC<{
  sceneId: string;
  cue: NonNullable<InspectorProps["cue"]>;
  frame: InspectorProps["frame"];
  edits: InspectorProps["edits"];
}> = ({ sceneId, cue, frame, edits }) => {
  const slot = layoutSlots("pip-bubble", undefined, [], frame).video;
  const pip = cue.pip ?? {};
  const roundness = pip.cornerRadius ?? slot.cornerRadius;
  return (
    <div style={section}>
      <span style={label}>PiP bubble</span>
      <div style={row}>
        <span style={label}>
          roundness{"  "}
          <span style={{ color: "#EDEDF2" }}>{roundness.toFixed(2)}</span>
        </span>
        <input
          type="range"
          aria-label="PiP roundness"
          data-testid="pip-roundness"
          min={0}
          max={1}
          step={0.01}
          value={roundness}
          onChange={(e) =>
            edits.patchPip(sceneId, { cornerRadius: Number(e.target.value) }, `pip:${sceneId}:cornerRadius`)
          }
        />
      </div>
      <div style={pairGrid}>
        <NumberField
          id="pip-x"
          value={pip.x ?? slot.rect.x}
          min={0}
          max={1 - slot.rect.w}
          dragStep={0.002}
          onCommit={(v) => edits.patchPip(sceneId, { x: v }, `pip:${sceneId}:x`)}
        />
        <NumberField
          id="pip-y"
          value={pip.y ?? slot.rect.y}
          min={0}
          max={1 - slot.rect.h}
          dragStep={0.002}
          onCommit={(v) => edits.patchPip(sceneId, { y: v }, `pip:${sceneId}:y`)}
        />
      </div>
      {cue.pip ? (
        <button
          data-testid="reset-pip"
          style={button}
          onClick={() => {
            blurActive();
            edits.clearPip(sceneId);
          }}
        >
          Reset bubble
        </button>
      ) : null}
    </div>
  );
};

export const SceneVideoAudioSection: React.FC<{
  selection: NonNullable<InspectorProps["selection"]>;
  cue: NonNullable<InspectorProps["cue"]>;
  props: InspectorProps;
  isPlain: boolean;
}> = ({ selection, cue, props, isPlain }) => {
  const { edits, frame, allSceneIds, captionsHiddenByFlag, onVideoPreview } = props;
  return (
    <>
      <SceneVideoFramingSection
        sceneId={selection.sceneId}
        video={cue.video}
        edits={edits}
        onVideoPreview={onVideoPreview}
      />
      <SceneAudioSection sceneId={selection.sceneId} volume={cue.video?.volume ?? 1} edits={edits} />
      {cue.layout === "pip-bubble" ? (
        <ScenePipBubbleSection sceneId={selection.sceneId} cue={cue} frame={frame} edits={edits} />
      ) : null}
      <SceneGraphicAndCaptionsSection
        selection={selection}
        cue={cue}
        edits={edits}
        frame={frame}
        allSceneIds={allSceneIds}
        captionsHiddenByFlag={captionsHiddenByFlag}
        isPlain={isPlain}
      />
    </>
  );
};

