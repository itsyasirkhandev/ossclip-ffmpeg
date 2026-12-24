import React from "react";
import type { InspectorProps, RunInfo } from "./inspectorTypes";
import { RedactionInspectorView, SfxInspectorView } from "./InspectorRedactionAndSfx";
import { ZoomRegionInspectorView } from "./InspectorZoomView";
import { ElementInspectorView, OverlayInspectorView } from "./InspectorElementAndOverlay";
import { SceneInspectorView } from "./InspectorSceneView";
import { ProjectInspectorView } from "./InspectorProjectView";

export type { InspectorProps, RunInfo };

export const Inspector: React.FC<InspectorProps> = (props) => {
  const {
    selectedRedaction = null,
    selectedZoomRegion = null,
    onCloseZoomRegion,
    sfxMarker = null,
    overlayMarker = null,
    selection,
    cue,
  } = props;
  if (selectedZoomRegion) {
    return (
      <ZoomRegionInspectorView
        region={selectedZoomRegion}
        edits={props.edits}
        onClose={onCloseZoomRegion ?? (() => {})}
        onSeekSec={props.onSeekSec}
      />
    );
  }
  if (selectedRedaction) {
    return <RedactionInspectorView selectedRedaction={selectedRedaction} props={props} />;
  }
  if (sfxMarker) {
    return <SfxInspectorView sfxMarker={sfxMarker} props={props} />;
  }
  if (overlayMarker) {
    return <OverlayInspectorView overlayMarker={overlayMarker} props={props} />;
  }
  if (selection?.elementId && cue) {
    return (
      <ElementInspectorView
        selection={{ sceneId: selection.sceneId, elementId: selection.elementId }}
        cue={cue}
        props={props}
      />
    );
  }
  if (selection && cue) {
    return <SceneInspectorView selection={selection} cue={cue} props={props} />;
  }
  return <ProjectInspectorView props={props} />;
};
