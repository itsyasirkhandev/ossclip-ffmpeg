import type { Command } from "commander";
import { z } from "zod/v4";
import { StudioGraphicKindSchema } from "@clipyk/core";
import {
  runStudioArchive,
  runStudioContext,
  runStudioGraphics,
  runStudioInspect,
  runStudioList,
  runStudioSaveGraphic,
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
      "show or distill taste.md and taste.json from archived videos and manual overrides",
    )
    .option("--studio <dir>", "studio directory")
    .option("--learn", "recompute taste.json and taste.md from archived videos", false)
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
    .description("export a compact LLM-ready context pack (taste, matching videos, and graphics)")
    .option("--studio <dir>", "studio directory")
    .option("--topic <text>", "topic or intent to match relevant past videos and graphics")
    .option("--refs <csv>", "comma-separated video ids to prioritize")
    .option(
      "--limit <n>",
      "max videos and graphics to include",
      (v: string) => Number.parseInt(v, 10),
      5,
    )
    .option("--json", "print JSON to stdout", false)
    .action(async (opts) => {
      await runStudioContext({ ...opts, json: opts.json === true });
    });
}

export function registerStudioCommands(program: Command): void {
  const studio = program
    .command("memory")
    .description(
      "portable video memory, AI graphics vault, creator taste profile, and LLM context packs",
    );
  registerArchive(studio);
  registerListInspectStar(studio);
  registerSaveGraphic(studio);
  registerGraphicsTasteContext(studio);
}
