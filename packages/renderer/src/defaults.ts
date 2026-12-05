import { defaultTheme } from "@ossclip/core";
import type { CoverCompProps } from "./CoverComposition";
import type { ProductionCompProps } from "./ProductionComposition";

export const defaultCoverProps: CoverCompProps = {
  frameFileName: "",
  text: "COVER",
  theme: defaultTheme,
  frame: { width: 1080, height: 1920 },
};

export const COVER_ID = "cover";

export const defaultProductionProps: ProductionCompProps = {
  videoFileName: "",
  spans: [],
  captionLines: [],
  sceneCues: [],
  theme: defaultTheme,
  settings: { width: 1080, height: 1920, fps: 30 },
  outputDurationSec: 1,
  face: null,
  zoomPlan: [],
};
