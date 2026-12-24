import { resolve } from "node:path";
import { synthesizeSpeech, type SynthesizeSpeechResult, type TtsProvider } from "@clipyk/renderer";

export interface RunTtsCommandOptions {
  readonly out?: string;
  readonly provider?: TtsProvider;
  readonly voice?: string;
  readonly model?: string;
  readonly json?: boolean;
}

export async function runTtsCommand(
  text: string,
  opts: RunTtsCommandOptions = {},
): Promise<SynthesizeSpeechResult> {
  const outputPath = resolve(opts.out ?? "narration.wav");
  const result = await synthesizeSpeech({
    text,
    outputPath,
    provider: opts.provider ?? "auto",
    voice: opts.voice,
    model: opts.model,
  });
  if (opts.json) {
    process.stdout.write(`${JSON.stringify(result)}\n`);
  } else {
    console.log(
      `✓ tts (${result.providerUsed}, ${result.durationSec.toFixed(2)}s) → ${result.outputPath}`,
    );
  }
  return result;
}
