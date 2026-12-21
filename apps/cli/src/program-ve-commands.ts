import type { Command } from "commander";
import { z } from "zod/v4";
import { AudioEnhancePresetSchema } from "@clipyk/core";
import { runAudioCommand } from "./audio";
import { writeFile } from "node:fs/promises";
import { runDiagramCommand } from "./diagram";
import {
  runMotionCheck,
  runMotionRender,
  runMotionSheet,
  runMotionSound,
  runMotionStill,
} from "./motion";
import { fetchIconifySvg, searchIconify } from "./iconify";
import { runFeedbackCommand } from "./edit-routes-feedback";
import { resolveWorkdirArgument } from "./program-helpers";
import { runSchemaCommand } from "./schema-cmd";
import { runQaCommand } from "./qa";
import { runScreenAuditCommand } from "./screen-audit";
import { runSyncCommand } from "./sync";

export function registerVeCommands(program: Command): void {
  program
    .command("sync")
    .description("deterministically sync external audio to video via GCC-PHAT cross-correlation")
    .argument("<video>", "source video file (with scratch audio)")
    .argument("<audio>", "external recorded audio file (wav/mp3/m4a)")
    .option("-o, --out <path>", "output synced video path")
    .option("--max-offset <sec>", "maximum offset search window in seconds", parseFloat)
    .option("--dry-run", "compute offset and confidence without muxing", false)
    .option("--audio-enhance <preset>", "off | clean | studio")
    .option("--json", "print JSON result to stdout", false)
    .action(async (video: string, audio: string, opts) => {
      const enhance =
        opts.audioEnhance !== undefined
          ? AudioEnhancePresetSchema.parse(opts.audioEnhance)
          : undefined;
      await runSyncCommand(video, audio, {
        out: opts.out,
        maxOffset: opts.maxOffset,
        dryRun: opts.dryRun === true,
        audioEnhance: enhance,
        json: opts.json === true,
      });
    });

  program
    .command("audio")
    .description(
      "deterministic audio mastering: denoise, EQ, de-ess, and EBU R128 loudness normalization",
    )
    .argument("<input>", "input audio or video file")
    .option("-o, --out <path>", "output mastered file path")
    .option("--preset <preset>", "off | clean | studio", "studio")
    .option("--json", "print JSON result to stdout", false)
    .action(async (input: string, opts) => {
      const preset = AudioEnhancePresetSchema.parse(opts.preset);
      await runAudioCommand(input, {
        out: opts.out,
        preset,
        json: opts.json === true,
      });
    });

  program
    .command("schema")
    .description("print machine-readable JSON schemas and component limits for agent authoring")
    .argument(
      "[topic]",
      "schema topic: scenes | caption-choreography | sfx-plan | screen-plan",
      "scenes",
    )
    .option("--json", "output raw JSON schema document", false)
    .action((topic: string, opts) => {
      runSchemaCommand(topic, { json: opts.json === true });
    });

  program
    .command("feedback")
    .description("list or resolve spatial frame-pinned review comments from the web editor")
    .argument("<action>", "list | resolve | apply")
    .argument("[target]", "comment id (for resolve) or workdir (for list)")
    .argument("[workdir]", "workdir path (for resolve; default: current directory)")
    .option("--json", "output JSON to stdout", false)
    .action(
      async (action: string, target: string | undefined, workdir: string | undefined, opts) => {
        const parsedAction = z.enum(["list", "resolve", "apply"]).parse(action);
        if (parsedAction === "list") {
          const resolved = await resolveWorkdirArgument(target ?? ".", "feedback list");
          await runFeedbackCommand(resolved, { action: "list", json: opts.json === true });
          return;
        }
        if (parsedAction === "apply") {
          const resolved = await resolveWorkdirArgument(target ?? ".", "feedback apply");
          await runFeedbackCommand(resolved, { action: "apply", json: opts.json === true });
          return;
        }
        if (!target)
          throw new Error(
            "Missing comment ID. Run `clipyk feedback list` to find an ID, then pass `clipyk feedback resolve <id> [workdir]`.",
          );
        const resolved = await resolveWorkdirArgument(workdir ?? ".", "feedback resolve");
        await runFeedbackCommand(resolved, {
          action: "resolve",
          id: target,
          json: opts.json === true,
        });
      },
    );

  program
    .command("diagram")
    .description("render a dark-mode animated isometric 3D technical diagram from JSON spec")
    .argument("<spec>", "path to isometric diagram JSON spec")
    .option("-o, --out <path>", "output MP4 or PNG path (default: <spec>.mp4)")
    .option("--preview-png <path>", "also write a single mid-animation preview PNG")
    .action(async (spec: string, opts) => {
      const result = await runDiagramCommand(spec, {
        out: opts.out,
        previewPng: opts.previewPng,
      });
      if (result.previewPngPath) console.log(`✓ diagram preview → ${result.previewPngPath}`);
      if (result.outPath) console.log(`✓ diagram rendered → ${result.outPath}`);
    });

  const motion = program
    .command("motion")
    .description(
      "declarative .motion DSL: check, still, contact sheet, procedural SFX, and render",
    );

  motion
    .command("check")
    .description("parse and validate a .motion file with line-numbered errors")
    .argument("<file>", "path to .motion file")
    .option("--json", "print JSON result to stdout", false)
    .action(async (file: string, opts) => {
      const result = await runMotionCheck(file);
      if (opts.json) {
        process.stdout.write(`${JSON.stringify(result)}\n`);
      } else if (result.ok) {
        console.log(
          `✓ ${result.width}x${result.height}@${result.fps}fps (${result.duration}s) · ${result.elements} elements · ${result.sfx} sfx`,
        );
      } else {
        for (const err of result.errors ?? []) {
          console.error(`line ${err.line}: ${err.message}`);
        }
      }
      if (!result.ok) process.exitCode = 1;
    });

  motion
    .command("still")
    .description("render a single preview PNG frame from a .motion file")
    .argument("<file>", "path to .motion file")
    .argument("<time>", "timestamp in seconds", parseFloat)
    .option("-o, --out <path>", "output PNG path")
    .action(async (file: string, time: number, opts) => {
      const out = await runMotionStill(file, time, opts.out);
      console.log(`✓ motion still → ${out}`);
    });

  motion
    .command("sheet")
    .description("render a contact sheet PNG of a .motion scene")
    .argument("<file>", "path to .motion file")
    .option("-o, --out <path>", "output PNG path")
    .option(
      "--frames <n>",
      "number of frames (default: 16)",
      (v: string) => Number.parseInt(v, 10),
      16,
    )
    .option("--cols <n>", "grid columns (default: 4)", (v: string) => Number.parseInt(v, 10), 4)
    .action(async (file: string, opts) => {
      const out = await runMotionSheet(file, {
        out: opts.out,
        frames: opts.frames,
        cols: opts.cols,
      });
      console.log(`✓ motion sheet → ${out}`);
    });

  motion
    .command("sound")
    .description("synthesize procedural 48 kHz WAV SFX from a .motion file")
    .argument("<file>", "path to .motion file")
    .option("-o, --out <path>", "output WAV path")
    .action(async (file: string, opts) => {
      const out = await runMotionSound(file, opts.out);
      console.log(`✓ motion sound → ${out}`);
    });

  motion
    .command("render")
    .description("render a .motion scene to MP4 or transparent ProRes 4444 MOV via FFmpeg")
    .argument("<file>", "path to .motion file")
    .option("-o, --out <path>", "output video path")
    .option("--alpha", "render transparent ProRes 4444 .mov for overlay compositing", false)
    .option("--no-sfx", "skip synthesizing and muxing sfx cues")
    .action(async (file: string, opts) => {
      const out = await runMotionRender(file, {
        out: opts.out,
        alpha: opts.alpha === true,
        sfx: opts.sfx !== false,
      });
      console.log(`✓ motion rendered → ${out}`);
    });

  program
    .command("iconify")
    .description("search Iconify for brand logos and developer icons")
    .argument("<query>", "search query (e.g. typescript, docker, github)")
    .option("--scope <scope>", "logos | all", "logos")
    .option("--limit <n>", "max results (1-64)", (v: string) => Number.parseInt(v, 10), 10)
    .option("--json", "print JSON result to stdout", false)
    .action(async (query: string, opts) => {
      const scope = z.enum(["logos", "all"]).parse(opts.scope);
      const res = await searchIconify(query, { scope, limit: opts.limit });
      if (opts.json) {
        process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
        return;
      }
      for (const icon of res.icons) {
        console.log(`${icon.id} — ${icon.displayName} (${icon.collectionName})`);
      }
    });

  program
    .command("iconify-fetch")
    .description("download an Iconify SVG logo or icon to a local file")
    .argument("<id>", "Iconify icon id (e.g. logos:typescript-icon)")
    .option("-o, --out <path>", "output SVG file path")
    .option("--color <hex>", "optional foreground hex color (e.g. #ffffff)")
    .option("--bg <hex>", "optional background badge hex color")
    .option("--height <px>", "SVG height in px", (v: string) => Number.parseInt(v, 10), 256)
    .action(async (id: string, opts) => {
      const bytes = await fetchIconifySvg(id, {
        color: opts.color,
        bg: opts.bg,
        height: opts.height,
      });
      const outPath = opts.out ?? `${id.replace(/[^a-z0-9-]+/gi, "-")}.svg`;
      await writeFile(outPath, bytes);
      console.log(`✓ iconify saved → ${outPath} (${bytes.byteLength} bytes)`);
    });

  program
    .command("screen-audit")
    .description("verify screen-plan or render-props focus cues stay stationary from START to END")
    .argument("<video>", "source or rendered video file")
    .option("--screen-plan <path>", "screen-plan.json path (uses srcStart/srcEnd)")
    .option("--render-props <path>", "render-props.json path (uses outStart/outEnd)")
    .option("--strict", "exit non-zero if any cue has scroll or transition drift", false)
    .option("--json", "print JSON audit results to stdout", false)
    .action((video: string, opts) => {
      runScreenAuditCommand(video, {
        screenPlan: opts.screenPlan,
        renderProps: opts.renderProps,
        strict: opts.strict === true,
        json: opts.json === true,
      });
    });

  program
    .command("qa")
    .description(
      "run 5-pillar broadcast QA (luminance, borders, audio, captions, screen cues, scene sheet)",
    )
    .argument("<video>", "rendered video file")
    .option("--workdir <dir>", "clipyk workdir containing render-props.json and subtitles.ass")
    .option("--sheet <path>", "write a PNG contact sheet of every non-plain graphic card")
    .option("--report <path>", "write qa-report.json to this path")
    .option(
      "--auto-patch",
      "apply safe surgical fixes (multi-word emphasis) and write qa-patches.json",
      false,
    )
    .option("--strict", "exit non-zero if any error-severity finding is reported", false)
    .option("--json", "print JSON QA report to stdout", false)
    .action((video: string, opts) => {
      runQaCommand(video, {
        workdir: opts.workdir,
        sheet: opts.sheet,
        reportOut: opts.report,
        autoPatch: opts.autoPatch,
        strict: opts.strict,
        json: opts.json,
      });
    });
}
