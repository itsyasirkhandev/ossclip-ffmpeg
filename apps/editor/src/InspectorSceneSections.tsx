import React from "react";
import { clampGraphicRect, graphicSlotFor, layoutSlots } from "@clipyk/renderer/composition";
import {
  button,
  label,
  pairGrid,
  row,
  section,
  SLIDER_MOVE_KEYS,
  type InspectorProps,
} from "./inspectorTypes";
import { blurActive, readVideoFramingValues, type SceneLookWriters } from "./inspectorHelpers";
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
        <NumberField
          id="box-x"
          value={eff.x}
          min={0}
          max={1}
          dragStep={0.002}
          onCommit={boxPatch("x")}
        />
        <NumberField
          id="box-y"
          value={eff.y}
          min={0}
          max={1}
          dragStep={0.002}
          onCommit={boxPatch("y")}
        />
      </div>
      <div style={pairGrid}>
        <NumberField
          id="box-w"
          value={eff.w}
          min={0.08}
          max={1}
          dragStep={0.002}
          onCommit={boxPatch("w")}
        />
        <NumberField
          id="box-h"
          value={eff.h}
          min={0.05}
          max={1}
          dragStep={0.002}
          onCommit={boxPatch("h")}
        />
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
  cue: NonNullable<InspectorProps["cue"]>;
  frame: InspectorProps["frame"];
  writers: SceneLookWriters;
}> = ({ cue, frame, writers }) => {
  const autoAnchor = layoutSlots(cue.layout, undefined, [], frame).captionAnchor;
  const effY = cue.captionY ?? autoAnchor;
  const effScale = cue.captionScale ?? 1;
  const sceneDoc = writers.captionOverrideDoc;
  const hasCaptionOverride =
    sceneDoc?.captionY !== undefined || sceneDoc?.captionScale !== undefined;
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
          onChange={(e) => writers.writeCaptionY(Number(e.target.value))}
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
          onChange={(e) => writers.writeCaptionScale(Number(e.target.value))}
        />
      </div>
      <NumberField
        id="caption-scale"
        value={effScale}
        min={0.2}
        max={3}
        dragStep={0.01}
        onCommit={(v) => writers.writeCaptionScale(v)}
      />
      <button
        data-testid="caption-y-all"
        style={{ ...button, color: "#EDEDF2", border: "1px solid #2A2A33" }}
        title="Apply this scene's caption position and scale to every scene (one undo step)"
        onClick={() => {
          blurActive();
          writers.applyCaptionsToAll(effY, effScale);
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
            writers.clearCaptionStyle();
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
  captionsHiddenByFlag: InspectorProps["captionsHiddenByFlag"];
  isPlain: boolean;
  writers: SceneLookWriters;
}> = ({ selection, cue, edits, frame, captionsHiddenByFlag, isPlain, writers }) => (
  <>
    {!isPlain ? (
      <SceneGraphicBoxSection selection={selection} cue={cue} edits={edits} frame={frame} />
    ) : null}
    {captionsHiddenByFlag !== true && edits.doc.captionsHidden !== true ? (
      <SceneCaptionsSection cue={cue} frame={frame} writers={writers} />
    ) : null}
  </>
);

const SceneZoomSliderRow: React.FC<{
  scale: number;
  previewScale: (scale: number) => void;
  commitScale: (el: HTMLInputElement) => void;
}> = ({ scale, previewScale, commitScale }) => (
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
      onChange={(e) => previewScale(Number(e.target.value))}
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
  onVideoPreview: InspectorProps["onVideoPreview"];
  writers: SceneLookWriters;
}> = ({ sceneId, video, onVideoPreview, writers }) => {
  const { scale, dx, dy, autoZoom } = readVideoFramingValues(video);
  const commitScale = (el: HTMLInputElement) => {
    writers.writeVideo({ scale: Number(el.value) }, "framing", `video:${sceneId}:scale`);
    onVideoPreview(null);
  };
  return (
    <div style={section}>
      <span style={label}>Video framing</span>
      <SceneZoomSliderRow
        scale={scale}
        previewScale={(v) => writers.previewVideo({ scale: v })}
        commitScale={commitScale}
      />
      <label
        style={{
          display: "flex",
          gap: 8,
          alignItems: "center",
          fontSize: 12,
          color: "#9A9AA3",
          cursor: "pointer",
        }}
      >
        <input
          type="checkbox"
          data-testid="auto-zoom"
          checked={autoZoom}
          onChange={(e) => writers.writeVideo({ autoZoom: e.target.checked }, "autoZoom")}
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
        onCommit={(v) => writers.writeVideo({ scale: v }, "framing", `video:${sceneId}:scale`)}
      />
      <div style={pairGrid}>
        <NumberField
          id="dx"
          value={dx}
          dragStep={1}
          onCommit={(v) => writers.writeVideo({ dx: v }, "framing", `video:${sceneId}:dx`)}
        />
        <NumberField
          id="dy"
          value={dy}
          dragStep={1}
          onCommit={(v) => writers.writeVideo({ dy: v }, "framing", `video:${sceneId}:dy`)}
        />
      </div>
      {video ? (
        <button
          style={button}
          onClick={() => {
            blurActive();
            writers.clearVideo();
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
  writers: SceneLookWriters;
}> = ({ sceneId, volume, writers }) => (
  <div style={section}>
    <span style={label}>Audio</span>
    <div style={row}>
      <span style={label}>
        volume{"  "}
        <span style={{ color: "#EDEDF2" }}>
          {Math.round(volume * 100)}%{volume === 0 ? " · muted" : ""}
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
        writers.writeVideo({ volume: Number(e.target.value) }, "volume", `video:${sceneId}:volume`)
      }
    />
    <div style={{ fontSize: 12, color: "#9A9AA3" }}>
      This window only, for a clip recorded quieter than the rest. Above 100% amplifies (preview and
      render); very high boosts also raise the recording's noise floor.
    </div>
  </div>
);

const ScenePipBubbleSection: React.FC<{
  sceneId: string;
  cue: NonNullable<InspectorProps["cue"]>;
  frame: InspectorProps["frame"];
  writers: SceneLookWriters;
}> = ({ sceneId, cue, frame, writers }) => {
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
            writers.writePip(
              { cornerRadius: Number(e.target.value) },
              "cornerRadius",
              `pip:${sceneId}:cornerRadius`,
            )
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
          onCommit={(v) => writers.writePip({ x: v }, "pipPos", `pip:${sceneId}:x`)}
        />
        <NumberField
          id="pip-y"
          value={pip.y ?? slot.rect.y}
          min={0}
          max={1 - slot.rect.h}
          dragStep={0.002}
          onCommit={(v) => writers.writePip({ y: v }, "pipPos", `pip:${sceneId}:y`)}
        />
      </div>
      {cue.pip ? (
        <button
          data-testid="reset-pip"
          style={button}
          onClick={() => {
            blurActive();
            writers.clearPip();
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
  writers: SceneLookWriters;
}> = ({ selection, cue, props, isPlain, writers }) => {
  const { edits, frame, captionsHiddenByFlag, onVideoPreview } = props;
  return (
    <>
      <SceneVideoFramingSection
        sceneId={selection.sceneId}
        video={cue.video}
        onVideoPreview={onVideoPreview}
        writers={writers}
      />
      <SceneAudioSection
        sceneId={selection.sceneId}
        volume={cue.video?.volume ?? 1}
        writers={writers}
      />
      {cue.layout === "pip-bubble" ? (
        <ScenePipBubbleSection
          sceneId={selection.sceneId}
          cue={cue}
          frame={frame}
          writers={writers}
        />
      ) : null}
      <SceneGraphicAndCaptionsSection
        selection={selection}
        cue={cue}
        edits={edits}
        frame={frame}
        captionsHiddenByFlag={captionsHiddenByFlag}
        isPlain={isPlain}
        writers={writers}
      />
    </>
  );
};
