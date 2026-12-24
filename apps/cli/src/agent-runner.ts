import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import type { AgentCliName, LlmEffort } from "@clipyk/core";
import { binOnPath } from "./llm-detect";
import { defaultOutPath } from "./produce/fs-helpers";
import type { ProduceOptions } from "./produce/types";
import { checkSkillsUpdate, installSkills } from "./skills";

export type ResolvedAgentCli = Exclude<AgentCliName, "auto">;

export interface AgentCliInfo {
  readonly id: ResolvedAgentCli;
  readonly label: string;
  readonly bin: string;
  readonly skillTarget: "agents" | "claude-code";
  readonly installHint: string;
}

export interface AgentLaunchSpec {
  readonly cli: AgentCliInfo;
  readonly bin: string;
  readonly args: readonly string[];
  readonly displayCommand: string;
}

interface AgentWorkflowBrief {
  readonly version: 1;
  readonly inputPath: string;
  readonly outPath: string;
  readonly workdir: string;
  readonly agent: ResolvedAgentCli;
  readonly aspect: string;
  readonly resolution: string;
  readonly cleanup: string;
  readonly graphics: boolean;
  readonly intent?: string;
  readonly groq: boolean;
  readonly whisperModel?: string;
  readonly whisperLanguage?: string;
  readonly whisperTranslate: boolean;
  readonly speaker?: string;
  readonly dictionary?: readonly string[];
  readonly captionTheme?: string;
  readonly choreographCaptions: boolean;
  readonly colorGrade?: string;
  readonly audioEnhance?: string;
  readonly sfx?: string;
  readonly screenTaste: boolean;
  readonly redact: boolean;
  readonly redactPii: boolean;
  readonly youtube: boolean;
  readonly cover: boolean;
  readonly clip?: number;
  readonly review: boolean;
  readonly deterministicProduceCommand: string;
}

export interface AgentRunnerResult {
  readonly agent: ResolvedAgentCli;
  readonly workdir: string;
  readonly briefPath: string;
  readonly promptPath: string;
  readonly launchSpec: AgentLaunchSpec;
  readonly exitCode: number;
}

export function agentCliCatalog(env: NodeJS.ProcessEnv = process.env): readonly AgentCliInfo[] {
  return [
    {
      id: "antigravity",
      label: "Google Antigravity (agy)",
      bin: env.CLIPYK_AGY_BIN ?? "agy",
      skillTarget: "agents",
      installHint: "https://antigravity.google",
    },
    {
      id: "claude-code",
      label: "Claude Code (claude)",
      bin: env.CLIPYK_CLAUDE_BIN ?? "claude",
      skillTarget: "claude-code",
      installHint: "npm i -g @anthropic-ai/claude-code",
    },
    {
      id: "codex",
      label: "OpenAI Codex CLI (codex)",
      bin: env.CLIPYK_CODEX_BIN ?? "codex",
      skillTarget: "agents",
      installHint: "npm i -g @openai/codex",
    },
    {
      id: "gemini-cli",
      label: "Gemini CLI (gemini)",
      bin: env.CLIPYK_GEMINI_BIN ?? "gemini",
      skillTarget: "agents",
      installHint: "npm i -g @google/gemini-cli",
    },
  ];
}

export function detectInstalledAgentClis(
  env: NodeJS.ProcessEnv = process.env,
  hasBin: (bin: string) => boolean = binOnPath,
): AgentCliInfo[] {
  return agentCliCatalog(env).filter((cli) => hasBin(cli.bin));
}

export function resolveAgentCli(
  requested: AgentCliName,
  env: NodeJS.ProcessEnv = process.env,
  hasBin: (bin: string) => boolean = binOnPath,
): AgentCliInfo {
  const catalog = agentCliCatalog(env);
  if (requested === "auto") {
    const installed = catalog.find((cli) => hasBin(cli.bin));
    if (installed) return installed;
    const hints = catalog.map((c) => `  - ${c.label}: ${c.installHint}`).join("\n");
    throw new Error(
      `No supported coding CLI found on PATH for --agent auto.\n` +
        `Install and sign in to one of:\n${hints}`,
    );
  }
  const match = catalog.find((cli) => cli.id === requested);
  if (!match) {
    throw new Error(`Unsupported coding CLI agent "${requested}".`);
  }
  return match;
}

function shellQuote(arg: string): string {
  return /^[a-zA-Z0-9_./:@=-]+$/.test(arg) ? arg : `'${arg.replace(/'/g, `'\\''`)}'`;
}

function appendOptionalFlags(
  parts: string[],
  valueFlags: ReadonlyArray<readonly [string, string | undefined]>,
  boolFlags: ReadonlyArray<readonly [string, boolean]>,
): void {
  for (const [flag, val] of valueFlags) {
    if (val) parts.push(flag, shellQuote(val));
  }
  for (const [flag, enabled] of boolFlags) {
    if (enabled) parts.push(flag);
  }
}

function buildDeterministicProduceTemplate(brief: {
  inputPath: string;
  outPath: string;
  workdir: string;
  aspect: string;
  resolution: string;
  cleanup: string;
  groq: boolean;
  whisperModel?: string;
  whisperLanguage?: string;
  whisperTranslate: boolean;
  captionTheme?: string;
  colorGrade?: string;
  audioEnhance?: string;
  redact: boolean;
  redactPii: boolean;
  cover: boolean;
  review: boolean;
}): string {
  const parts = [
    "ve",
    "produce",
    shellQuote(brief.inputPath),
    "--no-llm",
    "--no-open-editor",
    "--workdir",
    shellQuote(brief.workdir),
    "--aspect",
    brief.aspect,
    "--resolution",
    brief.resolution,
    "--cleanup",
    brief.cleanup,
    "--transcript",
    shellQuote(join(brief.workdir, "transcript.edited.json")),
    "--cuts",
    shellQuote(join(brief.workdir, "cuts.json")),
    "--scenes",
    shellQuote(join(brief.workdir, "scenes.json")),
    "-o",
    shellQuote(brief.outPath),
  ];
  appendOptionalFlags(
    parts,
    [
      ["--whisper-model", brief.whisperModel],
      ["--whisper-language", brief.whisperLanguage],
      ["--caption-theme", brief.captionTheme !== "default" ? brief.captionTheme : undefined],
      ["--color-grade", brief.colorGrade],
      ["--audio-enhance", brief.audioEnhance !== "off" ? brief.audioEnhance : undefined],
    ],
    [
      ["--groq", brief.groq],
      ["--whisper-translate", brief.whisperTranslate],
      ["--redact", brief.redact],
      ["--redact-pii", brief.redactPii],
      ["--cover", brief.cover],
      ["--plan-only", brief.review],
    ],
  );
  return parts.join(" ");
}

function buildOptionalAgentTasks(brief: AgentWorkflowBrief): string[] {
  const candidates: ReadonlyArray<readonly [boolean, string]> = [
    [
      brief.choreographCaptions,
      "- Choreograph captions (`ve schema caption-choreography --json`) → write `caption-choreography.json` and pass `--caption-choreography`.",
    ],
    [
      brief.graphics,
      "- Plan editorial scenes & bespoke AI graphics: inspect `ve schema scenes --json`, load the `custom-video-graphics` and `developer-video-graphics` skills for custom `@clipyk/renderer` / `ve diagram` / `ve motion` renders and `ve iconify` official brand logos, and author `scenes.json`.",
    ],
    [
      Boolean(brief.sfx),
      `- Plan sound effects (level: ${brief.sfx ?? "normal"}) via \`ve schema sfx-plan --json\` → write \`sfx-plan.json\` and pass \`--sfx-plan\`.`,
    ],
    [
      brief.screenTaste || brief.redact || brief.redactPii,
      "- Inspect key frames and author `screen-plan.json` (`ve schema screen-plan --json`) for zooms, spotlights, and PII/secret redactions; validate with `ve screen-audit <input> --screen-plan <path> --strict`.",
    ],
    [
      brief.youtube,
      "- Author `chapters.json` (`--chapters`) and write `<out>.youtube.md` (titles, description, timestamps, hashtags, tags).",
    ],
    [
      brief.clip !== undefined,
      `- Pick the strongest ~${brief.clip ?? 60}s highlight window from the transcript and pass \`--clip-window <start:end>\`.`,
    ],
  ];
  const tasks = candidates.filter(([enabled]) => enabled).map(([, text]) => text);
  return tasks.length > 0
    ? tasks
    : ["- Keep the edit crisp with clean cuts and accurate captions."];
}

function buildAgentWorkflowPrompt(brief: AgentWorkflowBrief, briefPath: string): string {
  const groqFlag = brief.groq ? " --groq" : "";
  const transcribeCmd = `ve transcribe ${shellQuote(brief.inputPath)}${groqFlag} --workdir ${shellQuote(brief.workdir)} --json`;
  const metadataLines = [
    brief.intent ? `- Creative intent: ${brief.intent}` : "",
    brief.speaker ? `- Speaker: ${brief.speaker}` : "",
    brief.dictionary?.length ? `- Dictionary terms: ${brief.dictionary.join(", ")}` : "",
  ].filter(Boolean);

  return [
    "# clipyk Full Coding-CLI Production Workflow",
    "",
    "You are acting as the editorial director, motion-graphics designer, and QA reviewer for `clipyk` using your active subscription model (no separate `--llm` API calls).",
    "",
    `Read the full structured brief at \`${briefPath}\`.`,
    "",
    "## Target Run",
    `- Input video: \`${brief.inputPath}\``,
    `- Output video: \`${brief.outPath}\``,
    `- Workdir: \`${brief.workdir}\``,
    `- Format: \`${brief.aspect}\` @ \`${brief.resolution}\`, cleanup \`${brief.cleanup}\``,
    ...metadataLines,
    "",
    "## Workflow Steps",
    "1. Load the installed `produce-video` skill (plus `custom-video-graphics`, `developer-video-graphics`, and `isometric-story-diagram` when creating graphics).",
    `2. Load creator taste memory if present: \`ve memory context --topic ${shellQuote(brief.intent ?? basename(brief.inputPath))} --json\`.`,
    `3. Run deterministic transcription & cut analysis: \`${transcribeCmd}\`.`,
    "4. Repair/transliterate ASR words against `<workdir>/transcript.asr.json` using timestamp-locked span edits (`transcript.edited.json`) and write cut decisions (`cuts.json`).",
    ...buildOptionalAgentTasks(brief),
    "5. Run the deterministic render with `--no-llm`:",
    "```sh",
    brief.deterministicProduceCommand,
    "```",
    "6. Perform a post-render frame audit on `<out.mp4>` using `ffmpeg` to verify every graphic cue, caption pill, and framing boundary before reporting the final output.",
    "",
  ].join("\n");
}

function cliSpecificArgs(
  id: ResolvedAgentCli,
  prompt: string,
  model?: string,
  effort?: LlmEffort,
): string[] {
  const modelFlag = id === "gemini-cli" ? "-m" : "--model";
  const prefix = model ? [modelFlag, model] : [];
  if (id === "antigravity" && effort) {
    return [...prefix, "--effort", effort, prompt];
  }
  if (id === "codex" && effort) {
    const mapped = effort === "xhigh" ? "high" : effort;
    return [...prefix, "-c", `model_reasoning_effort="${mapped}"`, prompt];
  }
  return [...prefix, prompt];
}

export function buildAgentLaunchSpec(opts: {
  cli: AgentCliInfo;
  promptPath: string;
  briefPath: string;
  model?: string;
  effort?: LlmEffort;
}): AgentLaunchSpec {
  const bootstrapPrompt = `Follow the clipyk production brief in ${opts.promptPath} (structured parameters in ${opts.briefPath}) to plan, generate graphics, render with --no-llm, and audit the output video.`;
  const args = cliSpecificArgs(opts.cli.id, bootstrapPrompt, opts.model, opts.effort);
  return {
    cli: opts.cli,
    bin: opts.cli.bin,
    args,
    displayCommand: [opts.cli.bin, ...args.map(shellQuote)].join(" "),
  };
}

function buildBriefBase(input: string, opts: ProduceOptions) {
  const inputPath = resolve(input);
  const outPath = resolve(opts.out ?? defaultOutPath(inputPath));
  const stem = basename(inputPath).replace(/\.[^.]+$/, "");
  const workdir = resolve(opts.workdir ?? join(dirname(outPath), `.clipyk-${stem}`));
  return {
    inputPath,
    outPath,
    workdir,
    aspect: opts.aspect ?? "9:16",
    resolution: opts.resolution ?? "1080",
    cleanup: opts.cleanup ?? "standard",
    groq: Boolean(opts.groq),
    whisperModel: opts.whisperModel,
    whisperLanguage: opts.whisperLanguage,
    whisperTranslate: Boolean(opts.whisperTranslate),
    captionTheme: opts.captionTheme,
    colorGrade: typeof opts.colorGrade === "string" ? opts.colorGrade : undefined,
    audioEnhance: opts.audioEnhance,
    redact: Boolean(opts.redact),
    redactPii: Boolean(opts.redactPii),
    cover: Boolean(opts.cover),
    review: Boolean(opts.review),
  };
}

function stageAgentWorkflowBrief(
  input: string,
  opts: ProduceOptions,
  cli: AgentCliInfo,
): { brief: AgentWorkflowBrief; briefPath: string; promptPath: string } {
  const base = buildBriefBase(input, opts);
  const briefDir = join(base.workdir, "agent-brief");
  mkdirSync(briefDir, { recursive: true });
  const brief: AgentWorkflowBrief = {
    version: 1,
    agent: cli.id,
    graphics: Boolean(opts.produce),
    intent: opts.intent,
    speaker: opts.speaker,
    dictionary: opts.dictionary,
    choreographCaptions: Boolean(opts.choreographCaptions),
    sfx: opts.sfx ? (opts.sfxLevel ?? "normal") : undefined,
    screenTaste: Boolean(opts.screenTaste),
    youtube: Boolean(opts.youtube),
    clip: opts.clip,
    ...base,
    deterministicProduceCommand: buildDeterministicProduceTemplate(base),
  };
  const briefPath = join(briefDir, "BRIEF.json");
  const promptPath = join(briefDir, "PROMPT.md");
  writeFileSync(briefPath, JSON.stringify(brief, null, 2) + "\n", "utf8");
  writeFileSync(promptPath, buildAgentWorkflowPrompt(brief, briefPath), "utf8");
  return { brief, briefPath, promptPath };
}

function ensureAgentSkillsInstalled(cli: AgentCliInfo): void {
  try {
    const status = checkSkillsUpdate();
    if (!status.installedVersion || status.outdated || !status.agents.includes(cli.skillTarget)) {
      installSkills({ agents: [cli.skillTarget] });
    }
  } catch {
    // Non-fatal: the agent still receives full instructions in PROMPT.md.
  }
}

export async function runCodingAgentWorkflow(
  input: string,
  opts: ProduceOptions,
  deps: {
    env?: NodeJS.ProcessEnv;
    hasBin?: (bin: string) => boolean;
  } = {},
): Promise<AgentRunnerResult> {
  const env = deps.env ?? process.env;
  const hasBin = deps.hasBin ?? binOnPath;
  const cli = resolveAgentCli(opts.agent ?? "auto", env, hasBin);
  const { brief, briefPath, promptPath } = stageAgentWorkflowBrief(input, opts, cli);
  const launchSpec = buildAgentLaunchSpec({
    cli,
    promptPath,
    briefPath,
    model: opts.llmModel,
    effort: opts.llmEffort,
  });

  if (opts.agentPromptOnly === true) {
    console.log(`▸ agent brief staged at ${briefPath}`);
    console.log(`▸ prompt written to ${promptPath}`);
    console.log(`▸ launch command:\n  ${launchSpec.displayCommand}`);
    return {
      agent: cli.id,
      workdir: brief.workdir,
      briefPath,
      promptPath,
      launchSpec,
      exitCode: 0,
    };
  }

  if (!hasBin(cli.bin)) {
    throw new Error(
      `${cli.label} binary '${cli.bin}' was not found on PATH.\n` +
        `Install it (${cli.installHint}) or re-run with --agent-prompt-only to inspect the staged brief.`,
    );
  }

  ensureAgentSkillsInstalled(cli);
  console.log(`▸ launching ${cli.label} for full clipyk workflow (active subscription model)`);
  console.log(`▸ brief: ${briefPath}`);

  const exitCode = await new Promise<number>((resolveExit, rejectExit) => {
    const child = spawn(launchSpec.bin, [...launchSpec.args], {
      cwd: dirname(brief.inputPath),
      stdio: "inherit",
      env,
    });
    child.on("error", rejectExit);
    child.on("exit", (code) => resolveExit(code ?? 0));
  });

  if (exitCode !== 0) {
    throw new Error(`${cli.label} exited with code ${exitCode}. Brief remains at ${briefPath}`);
  }

  return {
    agent: cli.id,
    workdir: brief.workdir,
    briefPath,
    promptPath,
    launchSpec,
    exitCode,
  };
}
