import type { Command } from "commander";
import { z } from "zod/v4";
import { AudioEnhancePresetSchema } from "@clipyk/core";
import { runAudioCommand } from "./audio";
import { runRelightCommand } from "./relight";
import { writeFile } from "node:fs/promises";
import { runDiagramCommand } from "./diagram";
import {
  runMotionCheck,
  runMotionInspect,
  runMotionRender,
  runMotionSheet,
  runMotionSound,
  runMotionStill,
} from "./motion";
import { fetchIconifySvg, searchIconify } from "./iconify";
import { runFeedbackCommand } from "./edit-routes-feedback";
import { resolveWorkdirArgument } from "./program-helpers";
import { runSchemaCommand } from "./schema-cmd";
import { runBeatsCommand } from "./beats";
import { runOtioExportCommand } from "./otio";
import { runQaCommand } from "./qa";
import { renderBeforeAfterComparisonPng } from "./qa-compare";
import { runScreenAuditCommand } from "./screen-audit";
import { runSyncCommand } from "./sync";
import { runTtsCommand } from "./tts";
import { registerStudioCommands } from "./studio-commands";
import { runSkillsCommand } from "./skills";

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
    .command("relight")
    .description(
      "local RVM virtual studio relighting (Tier 1 Pro): golden-hour, two-tone, or studio-portrait",
    )
    .argument("<input>", "input video file")
    .option("-o, --out <path>", "output relit MP4 path")
    .option("--preset <preset>", "golden-hour | two-tone | studio-portrait", "studio-portrait")
    .option("--intensity <0..1>", "overall blend between raw footage and relit output", parseFloat)
    .option("--background-dim <0..1>", "background darkening strength", parseFloat)
    .option("--rim-strength <0..1>", "directional silhouette rim light strength", parseFloat)
    .option("--dsr <ratio>", "RVM downsample ratio (default: 0.4)", parseFloat)
    .option("--json", "print JSON result to stdout", false)
    .action(async (input: string, opts) => {
      await runRelightCommand(input, {
        out: opts.out,
        preset: opts.preset,
        intensity: opts.intensity,
        backgroundDim: opts.backgroundDim,
        rimStrength: opts.rimStrength,
        dsr: opts.dsr,
        json: opts.json === true,
      });
    });

  program
    .command("schema")
    .description("print machine-readable JSON schemas and component limits for agent authoring")
    .argument(
      "[topic]",
      "schema topic: scenes | caption-choreography | caption-themes | theme | sfx-plan | screen-plan | cuts | chapters | transcribe | all",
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
    .command("inspect")
    .description(
      "inspect a .motion file for element lifecycles, ASCII Gantt, dead zones, collisions, and pacing",
    )
    .argument("<file>", "path to .motion file")
    .option("--json", "print animation-map JSON to stdout", false)
    .action(async (file: string, opts) => {
      const report = await runMotionInspect(file);
      if (opts.json) {
        process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
        return;
      }
      console.log(report.asciiGantt);
      if (report.flags.length === 0) {
        console.log("✓ no inspection flags");
      } else {
        for (const f of report.flags) {
          console.log(`[${f.severity}:${f.kind}] ${f.message}`);
        }
      }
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
    .option("--sheet <path>", "write an annotated PNG telemetry contact sheet of scene cards")
    .option("--dashboard <path>", "write an interactive HTML QA telemetry dashboard")
    .option("--compare-before <path>", "optional before MP4/PNG for side-by-side comparison")
    .option("--compare-out <path>", "output PNG path for side-by-side before/after comparison")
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
        dashboard: opts.dashboard,
        compareBefore: opts.compareBefore,
        compareOut: opts.compareOut,
        reportOut: opts.report,
        autoPatch: opts.autoPatch,
        strict: opts.strict,
        json: opts.json,
      });
    });

  program
    .command("qa-compare")
    .description("render a side-by-side Before vs. After comparison PNG from two videos or images")
    .requiredOption("--before <path>", "before video or PNG path")
    .requiredOption("--after <path>", "after video or PNG path")
    .requiredOption("-o, --out <path>", "output comparison PNG path")
    .option("--at <sec>", "timestamp in seconds when comparing videos", Number, 1.0)
    .option("--before-label <text>", "left panel header", "BEFORE")
    .option("--after-label <text>", "right panel header", "AFTER")
    .action((opts) => {
      const ok = renderBeforeAfterComparisonPng({
        beforePath: opts.before,
        afterPath: opts.after,
        outPath: opts.out,
        atSec: opts.at,
        beforeLabel: opts.beforeLabel,
        afterLabel: opts.afterLabel,
      });
      if (!ok) {
        process.exitCode = 1;
        return;
      }
      console.log(`✓ comparison PNG saved → ${opts.out}`);
    });

  program
    .command("otio")
    .description(
      "export a clipyk workdir timeline to OpenTimelineIO (.otio) JSON with round-trip verification",
    )
    .argument("<workdir>", "clipyk workdir containing render-props.json")
    .option("-o, --out <path>", "output .otio file path")
    .option("--verify-roundtrip", "parse back and verify round-trip spans", false)
    .option("--json", "print JSON summary to stdout", false)
    .action((workdir: string, opts) => {
      runOtioExportCommand(workdir, {
        out: opts.out,
        verifyRoundtrip: opts.verifyRoundtrip,
        json: opts.json,
      });
    });

  program
    .command("beats")
    .description("detect BPM and beat onsets from audio/video and optionally snap scene entrances")
    .argument("<media>", "input audio or video file")
    .option("-o, --out <path>", "write beat analysis JSON to this path")
    .option("--snap-scenes <path>", "snap startSec of scenes JSON array to nearest beat")
    .option("--max-delta <sec>", "maximum snap distance in seconds", Number, 0.25)
    .option("--json", "print JSON beat analysis to stdout", false)
    .action((media: string, opts) => {
      runBeatsCommand(media, {
        out: opts.out,
        snapScenes: opts.snapScenes,
        maxDelta: opts.maxDelta,
        json: opts.json,
      });
    });

  program
    .command("skills")
    .description(
      "install bundled clipyk creator skills globally for coding agents (Claude Code, Codex, Gemini CLI, Cursor, Windsurf, OpenCode, Antigravity)",
    )
    .option(
      "-y, --yes",
      "install non-interactively to default targets (~/.agents/skills and ~/.claude/skills)",
      false,
    )
    .option("--agent <ids...>", "target agent IDs (agents, claude-code, cursor, windsurf)")
    .option("--skill <names...>", "install only specific creator skills")
    .option("--copy", "write independent copies instead of symlinking from ~/.agents/skills", false)
    .option("--list", "list bundled creator skills and supported agent paths", false)
    .option("--check", "check whether installed skills are outdated vs. this clipyk version", false)
    .option("--json", "print JSON output", false)
    .action(async (opts) => {
      try {
        await runSkillsCommand({
          yes: opts.yes,
          agent: opts.agent,
          skill: opts.skill,
          copy: opts.copy,
          list: opts.list,
          check: opts.check,
          json: opts.json,
        });
      } catch (err) {
        console.error(err instanceof Error ? err.message : String(err));
        process.exitCode = 1;
      }
    });

  program
    .command("tts")
    .description(
      "synthesize narration audio via local CLI (kokoro-tts/espeak-ng/say), OpenAI, ElevenLabs, or synthetic fallback",
    )
    .argument("<text>", "narration script text")
    .option("-o, --out <path>", "output audio path", "narration.wav")
    .option("--provider <provider>", "auto | local | openai | elevenlabs | synthetic", "auto")
    .option("--voice <voice>", "voice name or ID")
    .option("--model <model>", "optional provider model override")
    .option("--json", "print JSON result to stdout", false)
    .action(async (text: string, opts) => {
      const provider = z
        .enum(["auto", "local", "openai", "elevenlabs", "synthetic"])
        .parse(opts.provider);
      await runTtsCommand(text, {
        out: opts.out,
        provider,
        voice: opts.voice,
        model: opts.model,
        json: opts.json === true,
      });
    });

  registerStudioCommands(program);
}
