import React, { useMemo } from "react";
import { Player, type PlayerRef } from "@remotion/player";
import type { AnyZodObject } from "remotion";
import type { SceneCue } from "@clipyk/core/browser";
import { ProductionComposition } from "@clipyk/renderer/composition";
import { addPreviewCue } from "./addedGraphics";
import { GraphicEditorModal } from "./GraphicEditorModal";
import { previousGraphicEndSec } from "./graphicEditorModel";
import type { PlayerProductionProps } from "./appTypes";
import type { AppState, LiveProduction } from "./useAppController";

type RenderPreviewFn = (args: {
  cue: SceneCue;
  playerRef: React.RefObject<PlayerRef>;
}) => React.ReactNode;

const GraphicPreviewPlayer: React.FC<{
  cue: SceneCue;
  base: PlayerProductionProps;
  playerRef: React.RefObject<PlayerRef>;
}> = ({ cue, base, playerRef }) => {
  const fps = base.settings.fps;
  const total = Math.max(2, Math.round(base.outputDurationSec * fps));
  const inFrame = Math.min(Math.max(0, Math.floor(cue.startSec * fps)), total - 2);
  const outFrame = Math.min(Math.max(inFrame + 1, Math.ceil(cue.endSec * fps)), total - 1);
  const inputProps = useMemo<PlayerProductionProps>(() => {
    const { overlayCues: _images, ...rest } = base;
    return { ...rest, sceneCues: [cue] };
  }, [base, cue]);
  return (
    <Player<AnyZodObject, PlayerProductionProps>
      ref={playerRef}
      component={ProductionComposition}
      inputProps={inputProps}
      durationInFrames={total}
      fps={fps}
      compositionWidth={base.settings.width}
      compositionHeight={base.settings.height}
      style={{ width: "100%" }}
      controls
      loop
      inFrame={inFrame}
      outFrame={outFrame}
      initialFrame={inFrame}
      clickToPlay={false}
    />
  );
};

const AddGraphicModalView: React.FC<{
  s: AppState;
  live: LiveProduction;
  modal: Extract<NonNullable<AppState["graphicModal"]>, { mode: "add" }>;
  liveMap: NonNullable<AppState["liveRetimed"]>["cueClock"];
  renderPreview: RenderPreviewFn;
}> = ({ s, live, modal, liveMap, renderPreview }) => {
  const { check, words, baseIds, done } = modal;
  const close = (added: boolean): void => {
    s.setGraphicModal(null);
    done(added);
  };
  return (
    <GraphicEditorModal
      key="add"
      mode="add"
      words={s.sfxPlan.words}
      liveMap={liveMap}
      window={check.span}
      fps={live.settings.fps}
      prevGraphicEndSec={previousGraphicEndSec(live.sceneCues, check.at.startSec, null)}
      renderPreview={renderPreview}
      selectionText={words.map((w) => w.text).join(" ")}
      selectionWordCount={words.length}
      check={check}
      previewFor={(component, props) =>
        addPreviewCue({
          component,
          props,
          span: check.span,
          words: s.sfxPlan.words,
          map: liveMap,
          landscape: live.settings.width > live.settings.height,
        })
      }
      onAdd={(component, save) => {
        const scenePatch = save.timing !== undefined ? { timing: save.timing } : undefined;
        const id = s.edits.addAddedScene({
          component,
          props: save.props,
          ...check.span,
          baseIds,
          scenePatch,
        });
        s.selectScene({ sceneId: id, elementId: null });
        close(true);
      }}
      onClose={() => close(false)}
    />
  );
};

const EditGraphicModalView: React.FC<{
  s: AppState;
  live: LiveProduction;
  modal: Extract<NonNullable<AppState["graphicModal"]>, { mode: "edit" }>;
  editInput: NonNullable<AppState["graphicEditInput"]>;
  liveMap: NonNullable<AppState["liveRetimed"]>["cueClock"];
  renderPreview: RenderPreviewFn;
}> = ({ s, live, modal, editInput, liveMap, renderPreview }) => {
  const { rootId, opener } = modal;
  const close = (): void => {
    s.setGraphicModal(null);
    opener?.focus({ preventScroll: true });
  };
  return (
    <GraphicEditorModal
      key={`edit-${rootId}`}
      mode="edit"
      sceneId={rootId}
      component={editInput.component}
      props={editInput.props}
      timing={editInput.timing}
      liveCue={editInput.liveCue}
      words={s.sfxPlan.words}
      liveMap={liveMap}
      window={editInput.window}
      fps={live.settings.fps}
      prevGraphicEndSec={previousGraphicEndSec(live.sceneCues, editInput.liveCue.startSec, rootId)}
      renderPreview={renderPreview}
      onSave={(save) => {
        s.edits.patchProps(rootId, save.props, {
          clearKeys: save.clearKeys,
          ...(save.timing !== undefined ? { timing: save.timing } : {}),
        });
        close();
      }}
      onClose={close}
    />
  );
};

export const AppGraphicEditorHost: React.FC<{ s: AppState; live: LiveProduction }> = ({
  s,
  live,
}) => {
  const { graphicModal, liveRetimed, graphicEditInput } = s;
  if (graphicModal === null || liveRetimed === null) return null;
  const previewBase = s.playerProps ?? live;
  const renderPreview: RenderPreviewFn = ({ cue, playerRef }) => (
    <GraphicPreviewPlayer cue={cue} base={previewBase} playerRef={playerRef} />
  );
  if (graphicModal.mode === "add") {
    return (
      <AddGraphicModalView
        s={s}
        live={live}
        modal={graphicModal}
        liveMap={liveRetimed.cueClock}
        renderPreview={renderPreview}
      />
    );
  }
  if (graphicEditInput === null) return null;
  return (
    <EditGraphicModalView
      s={s}
      live={live}
      modal={graphicModal}
      editInput={graphicEditInput}
      liveMap={liveRetimed.cueClock}
      renderPreview={renderPreview}
    />
  );
};
