import React from "react";
import { Composition } from "remotion";
import { ProductionComposition, type ProductionCompProps } from "./ProductionComposition";
import { CoverComposition, type CoverCompProps } from "./CoverComposition";
import { COVER_ID, defaultCoverProps, defaultProductionProps } from "./defaults";

const COMPOSITION_ID = "production";

function resolveCoverMetadata(p: CoverCompProps): { width: number; height: number } {
  if (!p.frame) return { width: 1080, height: 1920 };
  return { width: p.frame.width, height: p.frame.height };
}

export const RemotionRoot: React.FC = () => {
  return (
    <>
      <Composition
        id={COVER_ID}
        component={CoverComposition as unknown as React.FC<Record<string, unknown>>}
        defaultProps={defaultCoverProps}
        width={1080}
        height={1920}
        fps={30}
        durationInFrames={1}
        // The cover follows the OUTPUT frame (R16 §76). Without this it stayed
        // at the registered 1080×1920 while the production composition tracked
        // `settings` — so a landscape render shipped a portrait thumbnail, its
        // 16:9 still centre-cropped back to 9:16 by `objectFit: cover`.
        calculateMetadata={({ props }) => resolveCoverMetadata(props as unknown as CoverCompProps)}
      />
      <Composition
        id={COMPOSITION_ID}
        component={ProductionComposition as unknown as React.FC<Record<string, unknown>>}
        defaultProps={defaultProductionProps}
        width={1080}
        height={1920}
        fps={30}
        durationInFrames={30}
        calculateMetadata={({ props }) => {
          const p = props as unknown as ProductionCompProps;
          return {
            durationInFrames: Math.max(1, Math.round(p.outputDurationSec * p.settings.fps)),
            fps: p.settings.fps,
            width: p.settings.width,
            height: p.settings.height,
          };
        }}
      />
    </>
  );
};
