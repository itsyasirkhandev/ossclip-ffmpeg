import type { Command } from "commander";
import { InvalidArgumentError } from "commander";
import { z } from "zod/v4";
import { setReplayArgv } from "./replay-argv";

export function concurrencyFlag(v: string): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) {
    throw new InvalidArgumentError(
      `--concurrency wants a positive whole number of browser tabs, got "${v}"`,
    );
  }
  return n;
}

export async function resolveWorkdirArgument(typed: string, command: string): Promise<string> {
  const [{ probeWorkdir }, { resolveWorkdir, candidateListMessage }, { isInteractive }] =
    await Promise.all([
      import("./interactive/workdir-probe"),
      import("./interactive/resolve-workdir"),
      import("./interactive/tty"),
    ]);
  const { dir, probe } = await probeWorkdir(typed);
  const resolution = resolveWorkdir(dir, probe);
  if (resolution.kind === "none") throw new Error(resolution.message);
  if (resolution.kind === "choose") {
    if (!isInteractive()) {
      throw new Error(candidateListMessage(dir, resolution.candidates, command));
    }
    const { pickWorkdir } = await import("./interactive/pick-workdir");
    return await pickWorkdir(resolution.candidates);
  }
  if (resolution.via === "nested") console.log(`▸ resolved ${typed} → ${resolution.workdir}`);
  return resolution.workdir;
}

export function addWhisperOptions(cmd: Command, includeTranslate = true): Command {
  cmd
    .option(
      "--whisper-model <name>",
      "transcription model for this run, e.g. base.en | small.en | medium.en",
    )
    .option(
      "--whisper-language <code>",
      "transcription language code for a multilingual model, e.g. ur | de | auto (whisper defaults to en)",
    );
  if (includeTranslate) {
    cmd.option(
      "--whisper-translate",
      "translate the speech to ENGLISH captions instead of transcribing it verbatim " +
        "(whisper's -tr; pair with --whisper-language for the SOURCE language)",
      false,
    );
  }
  cmd.option(
    "--groq",
    "use Groq Whisper API (whisper-large-v3-turbo via GROQ_API_KEY) with automatic long-audio chunking",
  );
  return cmd.option(
    "--whisper-backend <backend>",
    "local | remote. local (default) runs whisper.cpp on this machine; remote posts the " +
      "audio to the OpenAI-compatible server in CLIPYK_WHISPER_URL (config: whisperUrl) — " +
      "configuring that URL already implies remote, so this flag is mainly `local` to opt out",
  );
}

export function parseWhisperFlags(opts: {
  whisperLanguage?: unknown;
  whisperBackend?: unknown;
  groq?: unknown;
}): {
  whisperLanguage: string | undefined;
  whisperBackend: "local" | "remote" | undefined;
  groq: boolean | undefined;
} {
  const whisperLanguage =
    opts.whisperLanguage !== undefined
      ? z
          .string()
          .trim()
          .min(1, "--whisper-language needs a code, e.g. ur")
          .parse(opts.whisperLanguage)
      : undefined;
  const whisperBackend =
    opts.whisperBackend !== undefined
      ? z.enum(["local", "remote"]).parse(opts.whisperBackend)
      : undefined;
  const groq = opts.groq === true ? true : undefined;
  return { whisperLanguage, whisperBackend, groq };
}

export async function reenterProgramArgv(program: Command, argv: string[]): Promise<void> {
  const { renderCommand } = await import("./interactive/render");
  console.log(`\n▸ running:\n    ${renderCommand(argv)}\n`);
  setReplayArgv(argv);
  await program.parseAsync(["node", "clipyk", ...argv]);
}

export async function runProduceWizardAndReenter(program: Command, input?: string): Promise<void> {
  const [{ produceWizard }, { loadConfig }] = await Promise.all([
    import("./interactive/produce-wizard"),
    import("@clipyk/core"),
  ]);
  const cfg = loadConfig();
  const argv = await produceWizard({
    speaker: cfg.speaker,
    modelDir: cfg.modelDir,
    ...(input !== undefined ? { input } : {}),
    watermark: cfg.watermark,
    audience: cfg.audience,
    portrait: cfg.portrait,
    thumbnailBrief: cfg.thumbnailBrief,
    resolution: cfg.resolution,
  });
  await reenterProgramArgv(program, argv);
}
