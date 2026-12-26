import type { Command } from "commander";
import { z } from "zod/v4";
import { StudioAssetKindSchema, StudioGraphicKindSchema } from "@clipyk/core";
import {
  runStudioArchive,
  runStudioContext,
  runStudioCrop,
  runStudioGrab,
  runStudioGraphics,
  runStudioInspect,
  runStudioList,
  runStudioSaveGraphic,
  runStudioScan,
  runStudioStar,
  runStudioTaste,
} from "./studio";

const AspectOptSchema = z.enum(["9:16", "16:9", "1:1"]);

function registerArchive(studio: Command): void {
  studio
    .command("archive")
    .description(
      "archive a finished workdir, style sheet, 480p proxy, and optional final video into the studio directory",
    )
    .argument("<workdir>", "clipyk workdir containing render-props.json")
    .option("--studio <dir>", "studio directory (default: CLIPYK_STUDIO_DIR or ~/.clipyk/studio)")
    .option("--id <slug>", "custom video id slug")
    .option("--title <text>", "human-readable video title")
    .option("--intent <text>", "short description of what the video is about")
    .option("--speaker <text>", "speaker name")
    .option("--tags <csv>", "comma-separated topic tags")
    .option("--star", "mark this video as a starred reference for taste learning", false)
    .option("--video <path>", "final rendered video path to archive and proxy")
    .option("--no-proxy", "skip generating a lightweight 480p proxy.mp4")
    .option("--no-sheet", "skip generating a 4x2 style-sheet.jpg contact sheet")
    .option("--json", "print JSON summary to stdout", false)
    .action(async (workdir: string, opts) => {
      await runStudioArchive(workdir, {
        ...opts,
        star: opts.star === true,
        proxy: opts.proxy !== false,
        sheet: opts.sheet !== false,
        json: opts.json === true,
      });
    });
}

function registerListInspectStar(studio: Command): void {
  studio
    .command("list")
    .description("list archived videos from the portable studio catalog")
    .option("--studio <dir>", "studio directory")
    .option("--starred", "show only starred reference videos", false)
    .option("--tag <tag>", "filter by tag")
    .option("--limit <n>", "max results", (v: string) => Number.parseInt(v, 10))
    .option("--json", "print JSON to stdout", false)
    .action(async (opts) => {
      await runStudioList({ ...opts, starred: opts.starred === true, json: opts.json === true });
    });

  studio
    .command("inspect")
    .description("inspect an archived video's summary, override diff, and media paths")
    .argument("<id>", "archived video id")
    .option("--studio <dir>", "studio directory")
    .option("--json", "print JSON to stdout", false)
    .action(async (id: string, opts) => {
      await runStudioInspect(id, { studio: opts.studio, json: opts.json === true });
    });

  studio
    .command("star")
    .description("star or unstar an archived video for creator taste distillation")
    .argument("<id>", "archived video id")
    .option("--studio <dir>", "studio directory")
    .option("--unstar", "remove star from this video", false)
    .option("--json", "print JSON to stdout", false)
    .action(async (id: string, opts) => {
      await runStudioStar(id, {
        studio: opts.studio,
        unstar: opts.unstar === true,
        json: opts.json === true,
      });
    });
}

function registerSaveGraphic(studio: Command): void {
  studio
    .command("save-graphic")
    .description(
      "save an AI-generated graphic's source, optional render, and preview into the vault",
    )
    .argument("<source>", "path to .motion, diagram.json, script, image, or video source")
    .option("--studio <dir>", "studio directory")
    .option("--id <slug>", "custom graphic id")
    .option("--title <text>", "display title")
    .option("--kind <kind>", "motion | diagram | takumi | canvas | video | image | scene-preset")
    .option("--tags <csv>", "comma-separated tags")
    .option("--prompt <text>", "short description or prompt used to create this graphic")
    .option("--aspect <ratio>", "9:16 | 16:9 | 1:1")
    .option("--duration <sec>", "graphic duration in seconds", parseFloat)
    .option("--video-id <id>", "source archived video id")
    .option("--render <path>", "optional rendered clip (.mov/.mp4) to store alongside source")
    .option("--preview <path>", "optional preview image path")
    .option("--json", "print JSON to stdout", false)
    .action(async (source: string, opts) => {
      await runStudioSaveGraphic(source, {
        ...opts,
        kind: opts.kind ? StudioGraphicKindSchema.parse(opts.kind) : undefined,
        aspect: opts.aspect ? AspectOptSchema.parse(opts.aspect) : undefined,
        json: opts.json === true,
      });
    });
}

function registerScanGrabCrop(studio: Command): void {
  studio
    .command("scan")
    .description(
      "recursively index a local folder of previous videos, thumbnails, and clipyk workdirs in place",
    )
    .argument("<dir>", "folder to scan recursively for previous videos, thumbnails, and images")
    .option("--studio <dir>", "studio directory")
    .option("--label <name>", "friendly display name for this source folder")
    .option("--max-depth <n>", "maximum recursion depth", (v: string) => Number.parseInt(v, 10), 6)
    .option("--no-sheets", "skip generating 4x2 style-sheet.jpg contact sheets for scanned videos")
    .option("--prune", "remove indexed entries for files deleted from this folder", false)
    .option("--json", "print JSON summary to stdout", false)
    .action(async (dir: string, opts) => {
      await runStudioScan(dir, {
        studio: opts.studio,
        label: opts.label,
        maxDepth: opts.maxDepth,
        sheets: opts.sheets !== false,
        prune: opts.prune === true,
        json: opts.json === true,
      });
    });

  studio
    .command("grab")
    .description("extract a still frame (--at) or trimmed clip (--from/--to) from a past video")
    .argument("<source>", "indexed studio asset id, archived video id, or direct video path")
    .option("--studio <dir>", "studio directory")
    .option("--at <time>", "timestamp (seconds or HH:MM:SS) to extract a single still frame")
    .option("--from <time>", "start timestamp (seconds or HH:MM:SS) for clip extraction")
    .option("--to <time>", "end timestamp (seconds or HH:MM:SS) for clip extraction")
    .option("--reencode", "re-encode clip for frame-accurate cuts instead of stream copy", false)
    .requiredOption("-o, --output <path>", "output image or video file path")
    .option("--json", "print JSON result to stdout", false)
    .action(async (source: string, opts) => {
      await runStudioGrab(source, {
        studio: opts.studio,
        at: opts.at,
        from: opts.from,
        to: opts.to,
        reencode: opts.reencode === true,
        output: opts.output,
        json: opts.json === true,
      });
    });

  studio
    .command("crop")
    .description("crop a region from a previous thumbnail, image, or grabbed frame")
    .argument("<source>", "indexed studio asset id or direct image path")
    .option("--studio <dir>", "studio directory")
    .option("--box <x,y,w,h>", "normalized 0..1 crop rectangle (x,y,w,h)")
    .option("--px <x,y,w,h>", "pixel crop rectangle (x,y,w,h)")
    .option("--pad <ratio>", "uniform margin expansion ratio around the crop box", parseFloat, 0)
    .requiredOption("-o, --output <path>", "output cropped image path")
    .option("--json", "print JSON result to stdout", false)
    .action(async (source: string, opts) => {
      await runStudioCrop(source, {
        studio: opts.studio,
        box: opts.box,
        px: opts.px,
        pad: opts.pad,
        output: opts.output,
        json: opts.json === true,
      });
    });
}

function registerGraphicsTasteContext(studio: Command): void {
  studio
    .command("graphics")
    .description("list or search reusable AI-generated graphics in the studio vault")
    .option("--studio <dir>", "studio directory")
    .option("--query <text>", "filter by keyword")
    .option("--kind <kind>", "motion | diagram | takumi | canvas | video | image | scene-preset")
    .option("--json", "print JSON to stdout", false)
    .action(async (opts) => {
      await runStudioGraphics({
        studio: opts.studio,
        query: opts.query,
        kind: opts.kind ? StudioGraphicKindSchema.parse(opts.kind) : undefined,
        json: opts.json === true,
      });
    });

  studio
    .command("taste")
    .description(
      "show or distill taste.md and taste.json from archived videos, scanned folders, and manual overrides",
    )
    .option("--studio <dir>", "studio directory")
    .option("--learn", "recompute taste.json and taste.md from studio memory", false)
    .option("--json", "print JSON to stdout", false)
    .action(async (opts) => {
      await runStudioTaste({
        studio: opts.studio,
        learn: opts.learn === true,
        json: opts.json === true,
      });
    });

  studio
    .command("context")
    .description(
      "export a compact LLM-ready context pack (taste, matching videos, graphics, and scanned assets)",
    )
    .option("--studio <dir>", "studio directory")
    .option("--from <dir>", "incrementally scan this local folder and prioritize its assets")
    .option("--topic <text>", "topic or intent to match relevant past videos, assets, and graphics")
    .option("--refs <csv>", "comma-separated video or asset ids to prioritize")
    .option("--kind <kind>", "filter scanned assets by kind: video | thumbnail | image")
    .option(
      "--limit <n>",
      "max videos, graphics, and scanned assets to include",
      (v: string) => Number.parseInt(v, 10),
      5,
    )
    .option("--json", "print JSON to stdout", false)
    .action(async (opts) => {
      await runStudioContext({
        studio: opts.studio,
        from: opts.from,
        topic: opts.topic,
        refs: opts.refs,
        kind: opts.kind ? StudioAssetKindSchema.parse(opts.kind) : undefined,
        limit: opts.limit,
        json: opts.json === true,
      });
    });
}

export function registerStudioCommands(program: Command): void {
  const studio = program
    .command("memory")
    .description(
      "portable video memory, folder scanner, AI graphics vault, creator taste profile, and LLM context packs",
    );
  registerArchive(studio);
  registerListInspectStar(studio);
  registerSaveGraphic(studio);
  registerScanGrabCrop(studio);
  registerGraphicsTasteContext(studio);
}
