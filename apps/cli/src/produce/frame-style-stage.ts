import { existsSync } from "node:fs";
import { basename, isAbsolute, join, resolve } from "node:path";
import { wallpaperFile, wallpaperIndex, type OverrideDoc } from "@clipyk/core";
import { resolveEditorPageDir } from "../edit-http";
import { SIDE_IMAGE_SUBDIR } from "../paths";
import { frameWallpaperSource } from "./flag-resolvers";
import { copyIfChanged, isRemoteScreenshotSrc } from "./fs-helpers";

function stageWallpaperBackground(
  bg: Extract<NonNullable<OverrideDoc["frameStyle"]>["background"], { type: "wallpaper" }>,
  renderPublicDirPath: string,
  silent = false,
): NonNullable<OverrideDoc["frameStyle"]>["background"] {
  const n = wallpaperIndex(bg.file);
  const source = frameWallpaperSource(bg.file, resolveEditorPageDir());
  if (source === undefined || !existsSync(source)) {
    if (!silent) {
      console.log(
        `  ⚠ frame background: wallpaper #${n} not bundled — using the theme backdrop instead`,
      );
    }
    return { type: "none" };
  }
  copyIfChanged(source, join(renderPublicDirPath, bg.file));
  return { ...bg, file: wallpaperFile(n) };
}

function stageImageBackground(
  bg: Extract<NonNullable<OverrideDoc["frameStyle"]>["background"], { type: "image" }>,
  work: string,
  renderPublicDirPath: string,
  silent = false,
): NonNullable<OverrideDoc["frameStyle"]>["background"] {
  if (isRemoteScreenshotSrc(bg.file)) return bg;
  const source = isAbsolute(bg.file) ? bg.file : resolve(work, bg.file);
  if (!existsSync(source)) {
    if (!silent) {
      console.log(`  ⚠ frame background: ${bg.file} not found — using the theme backdrop instead`);
    }
    return { type: "none" };
  }
  const destRel = `${SIDE_IMAGE_SUBDIR}/${basename(source)}`;
  copyIfChanged(source, join(renderPublicDirPath, destRel));
  return { ...bg, file: destRel };
}

export function stageFrameStyleAssets(
  overrideDoc: OverrideDoc,
  work: string,
  renderPublicDirPath: string,
  silent = false,
): OverrideDoc["frameStyle"] | undefined {
  if (!overrideDoc.frameStyle) return undefined;
  const frameStyle = { ...overrideDoc.frameStyle };
  if (frameStyle.background.type === "wallpaper") {
    frameStyle.background = stageWallpaperBackground(
      frameStyle.background,
      renderPublicDirPath,
      silent,
    );
  } else if (frameStyle.background.type === "image") {
    frameStyle.background = stageImageBackground(
      frameStyle.background,
      work,
      renderPublicDirPath,
      silent,
    );
  }
  return frameStyle;
}
