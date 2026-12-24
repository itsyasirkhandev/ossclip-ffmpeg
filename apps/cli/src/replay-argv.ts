import type { LlmEffort } from "@clipyk/core";
/**
 * What command.json must record: the argv of the parse that ACTUALLY ran
 * (§129).
 *
 * `produce` records its invocation into the workdir so the editor's Render
 * button can replay it byte for byte. It used to record `process.argv`,
 * which is the truth for exactly one entry point — a directly typed
 * `clipyk produce …`. The wizard has always BUILT a produce argv and
 * re-entered `program.parseAsync(["node", "clipyk", ...argv])`, and the
 * bare-path route does the same; in both, process.argv still holds the
 * ORIGINAL invocation — no `produce` literal, none of the wizard's answers —
 * so every re-entered run recorded a command that replays as
 * `clipyk <path> --llm …` and dies at commander's front door with
 * "error: unknown option '--llm'" (§129's field artifact). The re-entry
 * sites in program.ts stash the argv they are about to parse here; the
 * recording prefers the stash and falls back to process.argv, which keeps
 * the direct path byte-identical to what it always wrote.
 */

// Type-only, so no runtime edge back into produce.ts (which imports this
// module): the tri-state's vocabulary belongs to its resolver.
import type { JumpCutsMode } from "./produce";
// Type-only for the same reason: the level's own zod enum lives in core's
// producer half, and this module must stay a pure argv builder.
import type { AudioEnhancePreset, CaptionThemeId, SfxLevel } from "@clipyk/core";

let stashed: string[] | null = null;

/**
 * Called by every parseAsync re-entry in program.ts, immediately before the
 * parse, with the argv minus its ["node", "clipyk"] prefix. Copied so a
 * caller reusing its array cannot retroactively edit the record.
 */
export function setReplayArgv(argv: string[]): void {
  stashed = [...argv];
}

/**
 * Consume-on-read (§129): commander 12 keeps option state across parseAsync
 * calls (see the bare-`produce` refusal in program.ts), and a stash kept
 * across parses would be the same trap one layer up — a menu choice that
 * never reaches `produce` must not leave its argv behind for a later
 * recording in the same process to mistake for its own.
 */
export function consumeReplayArgv(): string[] | null {
  const argv = stashed;
  stashed = null;
  return argv;
}

export interface RecordedProducePins {
  llm?: string;
  /** The RESOLVED §143 effort — flag or valid config, never a raw config string. */
  llmEffort?: LlmEffort;
  clipWindow?: string;
  watermark?: boolean;
  /** The RESOLVED cover-overlay switch — config-dependent, so pinned both ways. */
  coverInVideo?: boolean;
  captions?: boolean;
  jumpCuts?: JumpCutsMode;
  subjectTracking?: boolean;
  /** The RESOLVED dictionary terms — pinned only when non-empty. */
  dictionary?: string[];
  youtube?: boolean;
  /** The RESOLVED portrait path — a path, never a secret. */
  portrait?: string;
  /** The RESOLVED audience text — pinned only when non-empty. */
  audience?: string;
  /** The RESOLVED thumbnail brief — pinned only when non-empty. */
  thumbnailBrief?: string;
  /** The RESOLVED `--sfx` switch (flag or config), pinned only when ON. */
  sfx?: boolean;
  /** The RESOLVED `--sfx-level`, pinned alongside an ON `sfx`. */
  sfxLevel?: SfxLevel;
  /** The RESOLVED audio enhancement preset, pinned when non-default. */
  audioEnhance?: AudioEnhancePreset;
  /** The RESOLVED base `--caption-theme` (flag or config, pre-override). */
  captionTheme?: CaptionThemeId;
  /** The RESOLVED `--choreograph-captions` switch (flag or config). */
  choreographCaptions?: boolean;
}

function pushValuePin(
  args: string[],
  flag: string,
  value: string | undefined,
  requireNonEmpty = false,
): void {
  if (value === undefined) return;
  if (requireNonEmpty && value.length === 0) return;
  if (!args.includes(flag)) args.push(flag, value);
}

function pushBoolPairPin(
  args: string[],
  onFlag: string,
  offFlag: string,
  value: boolean | undefined,
): void {
  if (value === undefined) return;
  if (!args.includes(onFlag) && !args.includes(offFlag)) {
    args.push(value ? onFlag : offFlag);
  }
}

function pushSfxPins(
  args: string[],
  sfx: boolean | undefined,
  sfxLevel: SfxLevel | undefined,
): void {
  if (sfx !== true) return;
  if (!args.includes("--sfx") && !args.includes("--sfx-level")) args.push("--sfx");
  pushValuePin(args, "--sfx-level", sfxLevel);
}

function pushJumpAndTrackingPins(
  args: string[],
  jumpCuts: JumpCutsMode | undefined,
  subjectTracking: boolean | undefined,
): void {
  if (
    jumpCuts !== undefined &&
    jumpCuts !== "auto" &&
    !args.includes("--add-jump-cuts") &&
    !args.includes("--no-jump-cuts")
  ) {
    args.push(jumpCuts === "force" ? "--add-jump-cuts" : "--no-jump-cuts");
  }
  if (subjectTracking === true && !args.includes("--subject-tracking")) {
    args.push("--subject-tracking");
  }
}

/**
 * The args `produce` writes into command.json: the argv of the parse that
 * ran (stash for a re-entered wizard/bare-path run, process.argv for a
 * directly typed one), plus the §75/§93g pins. The pins guard on
 * `includes` so a flag the user actually typed — or a pin recorded by the
 * run a replay is re-running — is never appended twice.
 */
export function recordedProduceArgs(pins: RecordedProducePins): string[] {
  // --review and --no-render are stripped at record (cut-review step 1):
  // command.json exists for the editor's Render button, which replays this argv.
  const args = (consumeReplayArgv() ?? process.argv.slice(2)).filter(
    (a) => a !== "--review" && a !== "--no-render" && a !== "--plan-only",
  );
  pushValuePin(args, "--llm", pins.llm);
  pushValuePin(args, "--llm-effort", pins.llmEffort);
  pushValuePin(args, "--clip-window", pins.clipWindow);
  pushBoolPairPin(args, "--watermark", "--no-watermark", pins.watermark);
  pushBoolPairPin(args, "--cover-in-video", "--no-cover-in-video", pins.coverInVideo);
  pushBoolPairPin(args, "--captions", "--no-captions", pins.captions);
  pushJumpAndTrackingPins(args, pins.jumpCuts, pins.subjectTracking);
  const dictJoined =
    pins.dictionary && pins.dictionary.length > 0 ? pins.dictionary.join(", ") : undefined;
  pushValuePin(args, "--dictionary", dictJoined);
  pushBoolPairPin(args, "--youtube", "--no-youtube", pins.youtube);
  pushValuePin(args, "--portrait", pins.portrait);
  pushValuePin(args, "--audience", pins.audience, true);
  pushValuePin(args, "--thumbnail-brief", pins.thumbnailBrief, true);
  pushSfxPins(args, pins.sfx, pins.sfxLevel);
  const enhance = pins.audioEnhance !== "off" ? pins.audioEnhance : undefined;
  pushValuePin(args, "--audio-enhance", enhance);
  const themePin = pins.captionTheme !== "default" ? pins.captionTheme : undefined;
  pushValuePin(args, "--caption-theme", themePin);
  pushBoolPairPin(
    args,
    "--choreograph-captions",
    "--no-choreograph-captions",
    pins.choreographCaptions,
  );
  return args;
}
