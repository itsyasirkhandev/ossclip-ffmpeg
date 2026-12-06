import { existsSync, readFileSync } from "node:fs";
import { Command } from "commander";
import { loadEnvFiles } from "./env";
import { phaseBucketProps } from "./phase-timing";
import { produce } from "./produce";
import { inputSourceUsed, resetInputSource } from "./interactive/ask-input";
import {
  reenterProgramArgv,
  runProduceWizardAndReenter,
} from "./program-helpers";
import { parseProduceCommandOpts, registerProduceOptions } from "./program-produce-options";
import { registerSecondaryCommands } from "./program-commands";
import {
  bootstrapTelemetry,
  durationBucket,
  maybeAskRating,
  saveState,
} from "./telemetry";


const envFiles = loadEnvFiles();

async function runRootAction(program: Command, path: string | undefined): Promise<void> {
  const { isInteractive } = await import("./interactive/tty");
  if (path !== undefined) {
    if (!existsSync(path)) {
      throw new Error(
        `no such file or directory: ${path}\n` +
          "  bare `ossclip <path>` produces an existing video file or clips folder;\n" +
          "  run `ossclip --help` for the commands.",
      );
    }
    if (!isInteractive()) {
      await reenterProgramArgv(program, ["produce", path]);
      return;
    }
    await runProduceWizardAndReenter(program, path);
    return;
  }
  if (!isInteractive()) {
    program.outputHelp();
    return;
  }
  const { chooseFromMenu, menuArgv } = await import("./interactive/menu");
  const choice = await chooseFromMenu();
  const direct = menuArgv(choice);
  if (direct !== null) {
    await reenterProgramArgv(program, direct);
    return;
  }
  if (choice === "combine") {
    const { combineWizard } = await import("./interactive/combine-wizard");
    await reenterProgramArgv(program, await combineWizard());
    return;
  }
  await runProduceWizardAndReenter(program);
}

async function runBareProduceCommand(program: Command, command: Command): Promise<void> {
  const typedFlags = command.options.some(
    (o) => command.getOptionValueSource(o.attributeName()) === "cli",
  );
  if (typedFlags) {
    throw new Error(
      "pass the input file when you pass flags — bare `ossclip produce` opens the wizard instead",
    );
  }
  const { isInteractive } = await import("./interactive/tty");
  if (!isInteractive()) {
    throw new Error("missing required argument 'input' — the video file to produce");
  }
  await runProduceWizardAndReenter(program);
}

function recordProduceCount(telemetry: ReturnType<typeof bootstrapTelemetry>): void {
  if (telemetry.disabled) return;
  telemetry.state.produceCount += 1;
  try {
    saveState(telemetry.state);
  } catch {
    // A read-only home dir must never fail the produce that just succeeded.
  }
}

export function buildProgram(): Command {
  const program = new Command();
  resetInputSource();
  const telemetry = bootstrapTelemetry();
  let cliVersion = "0.0.0";
  try {
    const pkg: unknown = JSON.parse(
      readFileSync(new URL("../package.json", import.meta.url), "utf8"),
    );
    if (typeof pkg === "object" && pkg !== null && "version" in pkg && typeof pkg.version === "string") {
      cliVersion = pkg.version;
    }
  } catch {
    // fallback version if package.json is unreadable
  }

  program
    .name("ossclip")
    .description("Turn raw talking-head video into a produced clip")
    .version(cliVersion)
    .argument("[path]", "video file or folder of clips to produce")
    .allowExcessArguments(false)
    .action(async (path: string | undefined) => {
      await runRootAction(program, path);
    });

  const produceCmd = program
    .command("produce")
    .description("transcribe → analyze → cut → captions → render")
    .argument(
      "[input]",
      "path to source video file, or a folder of clips to concatenate (omit on a TTY to open the wizard)",
    );
  registerProduceOptions(produceCmd);
  produceCmd.action(async (input: string | undefined, opts: Record<string, any>, command: Command) => {
    if (input === undefined) {
      await runBareProduceCommand(program, command);
      return;
    }
    if (envFiles.length > 0) console.log(`▸ env: ${envFiles.join(", ")}`);
    const { produceOpts, render, openEditor, aspect } = parseProduceCommandOpts(opts, command);
    const startedMs = Date.now();
    try {
      const result = await produce(input, produceOpts);
      telemetry.record("produce_completed", {
        duration_ms: Date.now() - startedMs,
        llm_provider: result.llmProvider ?? "none",
        produced: opts.produce === true,
        aspect: aspect,
        clip: opts.clip !== undefined,
        render: render,
        source_duration_bucket: durationBucket(result.sourceDurationSec),
        scenes: result.sceneCount,
        ...phaseBucketProps(result.phaseTimings),
        input_source: inputSourceUsed(),
      });
      recordProduceCount(telemetry);
      const { offerEditor } = await import("./interactive/offer-editor");
      await offerEditor(result, {
        flag: openEditor,
        port: opts.editorPort,
        portPinned: command.getOptionValueSource("editorPort") === "cli",
      });
      await maybeAskRating(telemetry);
    } catch (err) {
      telemetry.record("produce_failed", {
        error_class: err instanceof Error ? err.constructor.name : "NonError",
      });
      throw err;
    } finally {
      await telemetry.flush();
    }
  });

  registerSecondaryCommands(program, telemetry, envFiles);
  return program;
}
