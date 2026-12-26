import { z } from "zod/v4";

export const STUDIO_GRAPHIC_KINDS = [
  "motion",
  "diagram",
  "takumi",
  "canvas",
  "video",
  "image",
  "scene-preset",
] as const;

export const StudioGraphicKindSchema = z.enum(STUDIO_GRAPHIC_KINDS);
export type StudioGraphicKind = z.infer<typeof StudioGraphicKindSchema>;

export const STUDIO_ASSET_KINDS = ["video", "thumbnail", "image"] as const;
export const StudioAssetKindSchema = z.enum(STUDIO_ASSET_KINDS);
export type StudioAssetKind = z.infer<typeof StudioAssetKindSchema>;

export const StudioSourceRootSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  localPath: z.string().min(1),
  lastScannedAt: z.string().min(1),
});
export type StudioSourceRoot = z.infer<typeof StudioSourceRootSchema>;

export const StudioIndexedAssetSchema = z.object({
  id: z.string().min(1),
  rootId: z.string().min(1),
  relativePath: z.string().min(1),
  kind: StudioAssetKindSchema,
  title: z.string().min(1),
  folderTags: z.array(z.string().trim().min(1)).default([]),
  mtimeMs: z.number().nonnegative(),
  sizeBytes: z.number().int().nonnegative(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  aspect: z.enum(["9:16", "16:9", "1:1", "other"]).optional(),
  fps: z.number().positive().optional(),
  durationSec: z.number().nonnegative().optional(),
  styleSheetFile: z.string().min(1).optional(),
  starred: z.boolean().default(false),
  linkedWorkdirVideoId: z.string().min(1).optional(),
});
export type StudioIndexedAsset = z.infer<typeof StudioIndexedAssetSchema>;

export const StudioGraphicMetaSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  kind: StudioGraphicKindSchema,
  tags: z.array(z.string().trim().min(1)).default([]),
  prompt: z.string().optional(),
  aspect: z.enum(["9:16", "16:9", "1:1"]).optional(),
  durationSec: z.number().nonnegative().optional(),
  sourceVideoId: z.string().min(1).optional(),
  sourceFiles: z.array(z.string().min(1)).default([]),
  renderFile: z.string().min(1).optional(),
  previewFile: z.string().min(1).optional(),
  createdAt: z.string().min(1),
});
export type StudioGraphicMeta = z.infer<typeof StudioGraphicMetaSchema>;

export const StudioOverrideDiffSchema = z.object({
  captionThemeChanged: z.string().min(1).optional(),
  colorGradeChanged: z.string().min(1).optional(),
  captionsHidden: z.boolean().optional(),
  graphicsHidden: z.boolean().optional(),
  removedSceneCount: z.number().int().nonnegative().default(0),
  editedSceneCount: z.number().int().nonnegative().default(0),
  addedSceneCount: z.number().int().nonnegative().default(0),
  removedSceneComponents: z.array(z.string().min(1)).default([]),
  addedSceneComponents: z.array(z.string().min(1)).default([]),
  themeOverrides: z.record(z.string(), z.string()).default({}),
  feedbackRules: z.array(z.string().min(1)).default([]),
});
export type StudioOverrideDiff = z.infer<typeof StudioOverrideDiffSchema>;

export const StudioVideoSummarySchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  intent: z.string().optional(),
  speaker: z.string().optional(),
  aspect: z.enum(["9:16", "16:9"]),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  durationSec: z.number().nonnegative(),
  sourceDurationSec: z.number().nonnegative().optional(),
  cutRatio: z.number().min(0).max(1).optional(),
  captionTheme: z.string().min(1).optional(),
  colorGrade: z.string().min(1).optional(),
  sfxLevel: z.string().min(1).optional(),
  sfxCount: z.number().int().nonnegative().default(0),
  sceneCount: z.number().int().nonnegative().default(0),
  sceneComponents: z.record(z.string(), z.number().int().nonnegative()).default({}),
  tags: z.array(z.string().trim().min(1)).default([]),
  starred: z.boolean().default(false),
  archivedAt: z.string().min(1),
  workdirPath: z.string().optional(),
  styleSheetFile: z.string().min(1).optional(),
  proxyFile: z.string().min(1).optional(),
  finalVideoFile: z.string().min(1).optional(),
  scenesFile: z.string().min(1).optional(),
  overridesDiffFile: z.string().min(1).optional(),
  feedbackFile: z.string().min(1).optional(),
  graphicIds: z.array(z.string().min(1)).default([]),
});
export type StudioVideoSummary = z.infer<typeof StudioVideoSummarySchema>;

export const StudioCatalogSchema = z.object({
  version: z.literal(1),
  updatedAt: z.string().min(1),
  videos: z.array(StudioVideoSummarySchema).default([]),
  graphics: z.array(StudioGraphicMetaSchema).default([]),
  roots: z.array(StudioSourceRootSchema).default([]),
  assets: z.array(StudioIndexedAssetSchema).default([]),
});
export type StudioCatalog = z.infer<typeof StudioCatalogSchema>;

export const StudioTasteSchema = z.object({
  version: z.literal(1),
  generatedAt: z.string().min(1),
  basedOnVideoIds: z.array(z.string().min(1)).default([]),
  starredOnly: z.boolean().default(false),
  preferredAspect: z.enum(["9:16", "16:9"]).optional(),
  preferredCaptionTheme: z.string().min(1).optional(),
  preferredColorGrade: z.string().min(1).optional(),
  preferredSfxLevel: z.string().min(1).optional(),
  avgCutRatio: z.number().min(0).max(1).optional(),
  topSceneComponents: z
    .array(z.object({ component: z.string().min(1), count: z.number().int().positive() }))
    .default([]),
  avoidedSceneComponents: z.array(z.string().min(1)).default([]),
  themeTokens: z.record(z.string(), z.string()).default({}),
  feedbackRules: z.array(z.string().min(1)).default([]),
  scannedVideoCount: z.number().int().nonnegative().default(0),
  referenceThumbnailPaths: z.array(z.string().min(1)).default([]),
  styleNotes: z.array(z.string().min(1)).default([]),
});
export type StudioTaste = z.infer<typeof StudioTasteSchema>;

export const StudioContextVideoSchema = z.object({
  summary: StudioVideoSummarySchema,
  overridesDiff: StudioOverrideDiffSchema.optional(),
  styleSheetPath: z.string().optional(),
  proxyPath: z.string().optional(),
  finalVideoPath: z.string().optional(),
  scenesPath: z.string().optional(),
});
export type StudioContextVideo = z.infer<typeof StudioContextVideoSchema>;

export const StudioContextGraphicSchema = z.object({
  meta: StudioGraphicMetaSchema,
  previewPath: z.string().optional(),
  renderPath: z.string().optional(),
  sourcePaths: z.array(z.string()).default([]),
});
export type StudioContextGraphic = z.infer<typeof StudioContextGraphicSchema>;

export const StudioContextAssetSchema = z.object({
  asset: StudioIndexedAssetSchema,
  absolutePath: z.string().min(1),
  styleSheetPath: z.string().optional(),
});
export type StudioContextAsset = z.infer<typeof StudioContextAssetSchema>;

export const StudioContextPackSchema = z.object({
  studioDir: z.string().min(1),
  generatedAt: z.string().min(1),
  topic: z.string().optional(),
  tasteMarkdown: z.string().optional(),
  taste: StudioTasteSchema.optional(),
  videos: z.array(StudioContextVideoSchema).default([]),
  graphics: z.array(StudioContextGraphicSchema).default([]),
  assets: z.array(StudioContextAssetSchema).default([]),
  libraryDir: z.string().optional(),
});
export type StudioContextPack = z.infer<typeof StudioContextPackSchema>;
