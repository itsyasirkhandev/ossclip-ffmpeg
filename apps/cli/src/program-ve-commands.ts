import type { Command } from "commander";
import { z } from "zod/v4";
import { AudioEnhancePresetSchema } from "@ossclip/core";
import { runAudioCommand } from "./audio";
import { runDiagramCommand } from "./diagram";
import { runFeedbackCommand } from "./edit-routes-feedback";
import { resolveWorkdirArgument } from "./program-helpers";
import { runSchemaCommand } from "./schema-cmd";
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
        opts.audioEnhance !== undefined ? AudioEnhancePresetSchema.parse(opts.audioEnhance) : undefined;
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
    .description("deterministic audio mastering: denoise, EQ, de-ess, and EBU R128 loudness normalization")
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
    .argument("[topic]", "schema topic: scenes (default: scenes)", "scenes")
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
    .action(async (action: string, target: string | undefined, workdir: string | undefined, opts) => {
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
      if (!target) throw new Error("Missing comment ID. Run `ossclip feedback list` to find an ID, then pass `ossclip feedback resolve <id> [workdir]`.");
      const resolved = await resolveWorkdirArgument(workdir ?? ".", "feedback resolve");
      await runFeedbackCommand(resolved, { action: "resolve", id: target, json: opts.json === true });
    });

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
}
