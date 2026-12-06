import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { Command } from "commander";
import { z } from "zod/v4";
import {
  AGENT_CATALOG_SECTIONS,
  CleanupLevelSchema,
  type AgentEditPlanInput,
} from "@ossclip/core";
import {
  AgentAspectSchema,
  runAgentCatalog,
  runAgentFrames,
  runAgentInspect,
  runAgentPlan,
  runAgentPlanClear,
  runAgentPreview,
  runAgentRender,
  runAgentTranscribe,
} from "./agent-workflow";
import { expandHome } from "./paths";

const CatalogSectionSchema = z.enum(AGENT_CATALOG_SECTIONS);

function parseTimestampList(raw: string | undefined): number[] | undefined {
  if (!raw) return undefined;
  const parts = raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length === 0) return undefined;
  return parts.map((p) => {
    const n = Number(p);
    if (!Number.isFinite(n) || n < 0) {
      throw new Error(`invalid timestamp '${p}' — expected non-negative seconds (e.g. --at 1.5,4.2)`);
    }
    return n;
  });
}

async function readAllStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function parseAspectOpt(raw: string | undefined) {
  return raw !== undefined ? AgentAspectSchema.parse(raw) : undefined;
}

export function registerAgentCommands(program: Command): void {
  const agent = program
    .command("agent")
    .description(
      "deterministic, JSON-first video editing tools for multimodal agents (Antigravity, etc.): " +
        "inspect → catalog/transcribe/frames → plan → preview → render",
    );

  agent
    .command("catalog")
    .description(
      "print a compact, on-demand reference of scene templates, custom graphics, caption themes, color grades, frame styles, and CLI tools",
    )
    .option("--section <name>", `scenes | graphics | captions | grades | frames | focus | cli`)
    .option("--template <name>", "inspect exact props for one scene template (e.g. TitleCard, FlowDiagram)")
    .action((opts: { section?: string; template?: string }) => {
      const section = opts.section !== undefined ? CatalogSectionSchema.parse(opts.section) : undefined;
      console.log(JSON.stringify(runAgentCatalog({ section, template: opts.template }), null, 2));
    });

  agent
    .command("inspect")
    .description("probe a video (or workdir), initialize the agent session, and print JSON metadata + current plan")
    .argument("<target>", "video file path or existing ossclip workdir")
    .option("--workdir <dir>", "root work directory")
    .option("--aspect <aspect>", "original | 16:9 | 9:16", "original")
    .action(async (target: string, opts: { workdir?: string; aspect?: string }) => {
      const result = await runAgentInspect(target, {
        workdir: opts.workdir,
        aspect: parseAspectOpt(opts.aspect),
      });
      console.log(JSON.stringify(result, null, 2));
    });

  agent
    .command("transcribe")
    .description("run/read whisper transcript in compact phrase segments (use --words + --from/--to for word-level caption edits)")
    .argument("<target>", "video file path or existing ossclip workdir")
    .option("--words", "return word-level timestamps instead of compact segments", false)
    .option("--from <sec>", "filter transcript from this source second", parseFloat)
    .option("--to <sec>", "filter transcript up to this source second", parseFloat)
    .option("--transcript <path>", "inject a transcript JSON instead of running whisper")
    .option("--workdir <dir>", "root work directory")
    .option("--aspect <aspect>", "original | 16:9 | 9:16")
    .action(
      async (
        target: string,
        opts: {
          words?: boolean;
          from?: number;
          to?: number;
          transcript?: string;
          workdir?: string;
          aspect?: string;
        },
      ) => {
        const result = await runAgentTranscribe(target, {
          workdir: opts.workdir,
          aspect: parseAspectOpt(opts.aspect),
          transcript: opts.transcript,
          words: opts.words === true,
          fromSec: opts.from,
          toSec: opts.to,
          quietStdout: true,
        });
        console.log(JSON.stringify(result, null, 2));
      },
    );

  agent
    .command("frames")
    .description("extract keyframes (optionally with a normalized 0..1 coordinate grid) for visual coordinate picking")
    .argument("<target>", "video file path or existing ossclip workdir")
    .option("--at <seconds>", "comma-separated timestamps in seconds (e.g. 2.5,8,15.2)")
    .option("--interval <sec>", "extract one frame every N seconds", parseFloat)
    .option("--count <n>", "evenly spaced frame count when --at and --interval are omitted", (v) =>
      Number.parseInt(v, 10),
    )
    .option("--grid", "overlay a normalized 0.1-step coordinate grid (cyan center at 0.5)", false)
    .option("--max-width <px>", "downscale extracted frames wider than this width", (v) =>
      Number.parseInt(v, 10),
    )
    .option("--workdir <dir>", "root work directory")
    .option("--aspect <aspect>", "original | 16:9 | 9:16")
    .action(
      async (
        target: string,
        opts: {
          at?: string;
          interval?: number;
          count?: number;
          grid?: boolean;
          maxWidth?: number;
          workdir?: string;
          aspect?: string;
        },
      ) => {
        const result = await runAgentFrames(target, {
          workdir: opts.workdir,
          aspect: parseAspectOpt(opts.aspect),
          at: parseTimestampList(opts.at),
          intervalSec: opts.interval,
          count: opts.count,
          grid: opts.grid === true,
          maxWidth: opts.maxWidth,
        });
        console.log(JSON.stringify(result, null, 2));
      },
    );

  agent
    .command("plan")
    .description(
      "validate and apply a JSON edit plan (focusCues, redactions, scenes, custom graphics/animations, cuts, captions, styling) to overrides.json",
    )
    .argument("<target>", "video file path or existing ossclip workdir")
    .option("--file <path>", "path to JSON plan file")
    .option("--stdin", "read JSON plan from stdin", false)
    .option("--show", "print current overrides plan without modifying it", false)
    .option("--clear", "clear all manual focusCues, redactions, scenes, graphics, and cuts", false)
    .option("--workdir <dir>", "root work directory")
    .option("--aspect <aspect>", "original | 16:9 | 9:16")
    .action(
      async (
        target: string,
        opts: {
          file?: string;
          stdin?: boolean;
          show?: boolean;
          clear?: boolean;
          workdir?: string;
          aspect?: string;
        },
      ) => {
        const aspect = parseAspectOpt(opts.aspect);
        if (opts.show) {
          const info = await runAgentInspect(target, { workdir: opts.workdir, aspect });
          console.log(JSON.stringify(info.currentPlan, null, 2));
          return;
        }
        if (opts.clear) {
          const cleared = await runAgentPlanClear(target, { workdir: opts.workdir, aspect });
          console.log(JSON.stringify(cleared, null, 2));
          return;
        }
        let rawText = "";
        if (opts.file) {
          rawText = await readFile(resolve(expandHome(opts.file)), "utf8");
        } else if (opts.stdin) {
          rawText = await readAllStdin();
        } else {
          throw new Error("pass --file <plan.json>, --stdin, --show, or --clear");
        }
        const parsed: AgentEditPlanInput = JSON.parse(rawText) as AgentEditPlanInput;
        const result = await runAgentPlan(target, parsed, { workdir: opts.workdir, aspect });
        console.log(JSON.stringify(result, null, 2));
      },
    );

  agent
    .command("preview")
    .description(
      "render deterministic FFmpeg preview PNGs with planned redactions + highlights + zooms + custom graphics applied so the agent can visually verify coordinates",
    )
    .argument("<target>", "video file path or existing ossclip workdir")
    .option("--at <seconds>", "comma-separated timestamps in seconds (default: midpoint of every planned cue)")
    .option("--workdir <dir>", "root work directory")
    .option("--aspect <aspect>", "original | 16:9 | 9:16")
    .action(async (target: string, opts: { at?: string; workdir?: string; aspect?: string }) => {
      const result = await runAgentPreview(target, {
        workdir: opts.workdir,
        aspect: parseAspectOpt(opts.aspect),
        at: parseTimestampList(opts.at),
      });
      console.log(JSON.stringify(result, null, 2));
    });

  agent
    .command("render")
    .description("deterministically render the final video with all planned highlights, zooms, redactions, graphics, captions, and cuts")
    .argument("<target>", "video file path or existing ossclip workdir")
    .option("-o, --out <path>", "output MP4 path (default: <input>.ossclip.mp4)")
    .option("--workdir <dir>", "root work directory")
    .option("--aspect <aspect>", "original | 16:9 | 9:16")
    .option("--cleanup <level>", "exact | light | standard | aggressive | tight", "exact")
    .option("--captions", "burn captions (runs full produce pipeline)", false)
    .option("--redact", "also run automatic OCR credential scan", false)
    .option("--transcript <path>", "inject a transcript JSON when using --captions or --cleanup")
    .action(
      async (
        target: string,
        opts: {
          out?: string;
          workdir?: string;
          aspect?: string;
          cleanup?: string;
          captions?: boolean;
          redact?: boolean;
          transcript?: string;
        },
      ) => {
        const cleanup = opts.cleanup ? CleanupLevelSchema.parse(opts.cleanup) : "exact";
        const result = await runAgentRender(target, {
          workdir: opts.workdir,
          aspect: parseAspectOpt(opts.aspect),
          out: opts.out,
          cleanup,
          captions: opts.captions === true,
          redact: opts.redact === true,
          transcript: opts.transcript,
          quietStdout: true,
        });
        console.log(JSON.stringify(result, null, 2));
      },
    );
}
