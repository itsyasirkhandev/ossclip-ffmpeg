import { z } from "zod/v4";
import { CaptionThemeIdSchema } from "../captions";
import { ColorGradeSchema } from "../color-grade";
import { GRADIENT_DIRECTIONS } from "../frame-style";
import { ElementTransformSchema } from "../overrides-scene-schema";
import { RedactionStyleSchema } from "../redactions";
import {
  EntrancePresetSchema,
  LayoutSchema,
  SceneComponentIdSchema,
  ScenePipOverrideSchema,
  SceneTransitionSchema,
  SceneVideoOverrideSchema,
  TextAnimationSchema,
} from "../scene-schema";
import { RemovalReasonSchema } from "../schema";
import { ScreenFocusKindSchema, HighlightStyleSchema } from "../screen-focus";
import { ZoomEasingSchema, ZoomSpeedSchema } from "../zoom-regions";

const makePropEntrySchema = () =>
  z.object({
    key: z.string().trim().min(1),
    valueJson: z.string(),
  });

const makeNormalizedRectSchema = (minW = 0.02, minH = 0.02) =>
  z.object({
    x: z.number().finite().min(0).max(1),
    y: z.number().finite().min(0).max(1),
    w: z.number().finite().min(minW).max(1),
    h: z.number().finite().min(minH).max(1),
  });

const makeTakeLookFields = () => ({
  layout: z.enum(LayoutSchema.options).optional(),
  video: z.object({ ...SceneVideoOverrideSchema.shape }).optional(),
  pip: z.object({ ...ScenePipOverrideSchema.shape }).optional(),
  captionY: z.number().min(0).max(1).optional(),
  captionScale: z.number().min(0.2).max(3).optional(),
});

const makeOverlayFields = () => ({
  look: z.enum(["overlay", "card"]).optional(),
  durationSec: z.number().min(0.5).max(6).optional(),
  rect: makeNormalizedRectSchema().optional(),
});

const makeComponentSchema = () => z.enum(SceneComponentIdSchema.options);

export const FeedbackPropEntrySchema = makePropEntrySchema();

const FeedbackScenePatchSchema = z.object({
  sceneId: z.string().trim().min(1),
  hidden: z.boolean().optional(),
  component: makeComponentSchema().optional(),
  timing: z
    .object({
      srcStart: z.number().finite().nonnegative(),
      srcEnd: z.number().finite().positive(),
    })
    .optional(),
  graphicRect: makeNormalizedRectSchema(0.08, 0.05).optional(),
  ...makeTakeLookFields(),
  entrance: z.enum(EntrancePresetSchema.options).optional(),
  transition: z.enum(SceneTransitionSchema.options).optional(),
  textAnimation: z.enum(TextAnimationSchema.options).optional(),
  elementPatches: z
    .array(
      z.object({
        elementId: z.string().trim().min(1),
        ...ElementTransformSchema.shape,
      }),
    )
    .default([]),
  propsEntries: z.array(makePropEntrySchema()).default([]),
});

const FeedbackZoomAddSchema = z.object({
  startSec: z.number().nonnegative(),
  endSec: z.number().positive(),
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  scale: z.number().min(1).max(3),
  speed: ZoomSpeedSchema.optional(),
  easing: ZoomEasingSchema.optional(),
});

const FeedbackRedactionAddSchema = z.object({
  srcStart: z.number().nonnegative(),
  srcEnd: z.number().positive(),
  rect: makeNormalizedRectSchema(),
  style: RedactionStyleSchema.optional(),
  label: z.string().max(120).optional(),
});

const FeedbackAddedSceneAddSchema = z.object({
  component: makeComponentSchema(),
  srcStart: z.number().nonnegative(),
  srcEnd: z.number().positive(),
  propsEntries: z.array(makePropEntrySchema()).default([]),
});

const FeedbackCaptionEditAddSchema = z.object({
  key: z.string().regex(/^w\d+$/),
  text: z.string().trim().min(1),
  was: z.string(),
});

const FeedbackCaptionHideAddSchema = z.object({
  key: z.string().regex(/^w\d+$/),
  was: z.string(),
});

const FeedbackCutAddSchema = z.object({
  startSec: z.number().nonnegative(),
  endSec: z.number().positive(),
  srcStart: z.number().nonnegative().optional(),
  srcEnd: z.number().positive().optional(),
});

const FeedbackSplitAddSchema = z.object({
  src: z.number().finite().nonnegative(),
  ownFraming: z.boolean().optional(),
});

const FeedbackCleanupPatchSchema = z.object({
  reasons: z
    .array(
      z.object({
        reason: z.enum(RemovalReasonSchema.options),
        keep: z.boolean(),
      }),
    )
    .default([]),
  keepRanges: z
    .array(z.object({ srcIn: z.number().nonnegative(), srcOut: z.number().nonnegative() }))
    .default([]),
  dismissRanges: z
    .array(z.object({ srcIn: z.number().nonnegative(), srcOut: z.number().nonnegative() }))
    .default([]),
});

const FeedbackColorGradePatchSchema = z.object({
  enabled: z.boolean(),
  preset: ColorGradeSchema.shape.preset,
  lut: ColorGradeSchema.shape.lut,
  intensity: ColorGradeSchema.shape.intensity,
  exposure: ColorGradeSchema.shape.exposure,
  temperature: ColorGradeSchema.shape.temperature,
  saturation: ColorGradeSchema.shape.saturation,
  contrast: ColorGradeSchema.shape.contrast,
});

const FeedbackFrameStylePatchSchema = z.object({
  reset: z.boolean().optional(),
  padding: z.number().min(0).max(30).optional(),
  radius: z.number().min(0).max(100).optional(),
  borderWidth: z.number().min(0).max(20).optional(),
  borderColor: z.string().optional(),
  shadowBlur: z.number().min(0).max(200).optional(),
  shadowOpacity: z.number().min(0).max(1).optional(),
  backgroundType: z.enum(["none", "color", "gradient", "wallpaper"]).optional(),
  backgroundColor: z.string().optional(),
  gradientStart: z.string().optional(),
  gradientEnd: z.string().optional(),
  gradientDirection: z.enum(GRADIENT_DIRECTIONS).optional(),
  wallpaperNumber: z.number().int().min(1).max(17).optional(),
});

const FeedbackScreenFocusAddSchema = z.object({
  srcStart: z.number().finite().nonnegative(),
  srcEnd: z.number().finite().positive(),
  rect: makeNormalizedRectSchema(),
  kind: ScreenFocusKindSchema.optional(),
  zoomScale: z.number().finite().min(1).max(3).optional(),
  highlightStyle: HighlightStyleSchema.optional(),
  color: z.string().optional(),
  easeSec: z.number().finite().min(0).max(1.5).optional(),
  reason: z.string().max(160).optional(),
});

const FeedbackTakeLookAddSchema = z.object({
  srcIn: z.number().nonnegative(),
  srcOut: z.number().positive(),
  ...makeTakeLookFields(),
});

const FeedbackSfxAddSchema = z.object({
  soundId: z.string().trim().min(1),
  word: z.number().int().nonnegative(),
  gain: z.number().min(0).max(2).optional(),
});

const FeedbackSfxEditSchema = z.object({
  placementKey: z.string().trim().min(1),
  muted: z.boolean().optional(),
  gain: z.number().min(0).max(2).optional(),
  soundId: z.string().trim().min(1).optional(),
  word: z.number().int().nonnegative().optional(),
});

const FeedbackOverlayAddSchema = z.object({
  entryId: z.string().trim().min(1),
  word: z.number().int().nonnegative(),
  ...makeOverlayFields(),
});

const FeedbackOverlayEditSchema = z.object({
  placementId: z.string().trim().min(1),
  removed: z.boolean().optional(),
  ...makeOverlayFields(),
});

const FeedbackCaptionRangeEditAddSchema = z.object({
  fromKey: z.string().regex(/^w\d+$/),
  toKey: z.string().regex(/^w\d+$/),
  text: z.string().trim().min(1).max(400),
  was: z.string(),
});

const FeedbackCaptionLineTimingPatchSchema = z.object({
  lineKey: z.string().trim().min(1),
  lead: z.number().min(-30).max(30),
  tail: z.number().min(-30).max(30),
});

export const FeedbackRevisionPlanSchema = z.object({
  summary: z.string().trim().min(1),
  captionTheme: CaptionThemeIdSchema.optional(),
  captionsHidden: z.boolean().optional(),
  graphicsHidden: z.boolean().optional(),
  colorGrade: FeedbackColorGradePatchSchema.optional(),
  frameStylePatch: FeedbackFrameStylePatchSchema.optional(),
  themePatch: z
    .object({
      accent: z.string().optional(),
      accent2: z.string().optional(),
      fg: z.string().optional(),
      bg: z.string().optional(),
      fontDisplay: z.string().optional(),
      fontBody: z.string().optional(),
    })
    .optional(),
  scenePatches: z.array(FeedbackScenePatchSchema).default([]),
  zoomRegionsToAdd: z.array(FeedbackZoomAddSchema).default([]),
  zoomRegionIdsToRemove: z.array(z.string().trim().min(1)).default([]),
  redactionsToAdd: z.array(FeedbackRedactionAddSchema).default([]),
  hiddenRedactionsToAdd: z.array(z.string().trim().min(1)).default([]),
  screenFocusToAdd: z.array(FeedbackScreenFocusAddSchema).default([]),
  hiddenScreenFocusToAdd: z.array(z.string().trim().min(1)).default([]),
  addedScenesToAdd: z.array(FeedbackAddedSceneAddSchema).default([]),
  takeLooksToAdd: z.array(FeedbackTakeLookAddSchema).default([]),
  cutsToAdd: z.array(FeedbackCutAddSchema).default([]),
  cutsToRemoveIndices: z.array(z.number().int().nonnegative()).default([]),
  splitsToAdd: z.array(FeedbackSplitAddSchema).default([]),
  cleanupPatch: FeedbackCleanupPatchSchema.optional(),
  sfxAdded: z.array(FeedbackSfxAddSchema).default([]),
  sfxEdits: z.array(FeedbackSfxEditSchema).default([]),
  overlayAdded: z.array(FeedbackOverlayAddSchema).default([]),
  overlayEdits: z.array(FeedbackOverlayEditSchema).default([]),
  captionEditsToAdd: z.array(FeedbackCaptionEditAddSchema).default([]),
  captionWordsToHide: z.array(FeedbackCaptionHideAddSchema).default([]),
  captionRangeEditsToAdd: z.array(FeedbackCaptionRangeEditAddSchema).default([]),
  captionLineTimingPatches: z.array(FeedbackCaptionLineTimingPatchSchema).default([]),
  resolvedIds: z.array(z.string().trim().min(1)).default([]),
  unresolvedNotes: z
    .array(
      z.object({
        id: z.string().trim().min(1),
        reason: z.string().trim().min(1),
      }),
    )
    .default([]),
});

export type FeedbackRevisionPlan = z.infer<typeof FeedbackRevisionPlanSchema>;

