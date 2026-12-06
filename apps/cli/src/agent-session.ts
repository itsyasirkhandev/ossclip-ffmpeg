import { existsSync, statSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { z } from "zod/v4";
import {
  emptyOverrideDoc,
  loadConfig,
  OverrideDocSchema,
  probe,
  type OverrideDoc,
  type Probe,
} from "@ossclip/core";
import { expandHome } from "./paths";
import { deriveWorkdir, sha1File } from "./produce/fs-helpers";

export const AgentAspectSchema = z.enum(["original", "16:9", "9:16"]);
export type AgentAspect = z.infer<typeof AgentAspectSchema>;

const AgentSessionSchema = z.object({
  version: z.literal(1),
  videoPath: z.string().min(1),
  aspect: AgentAspectSchema,
  workdir: z.string().min(1),
  workRoot: z.string().min(1).optional(),
  probe: z.object({
    duration: z.number().finite().nonnegative(),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    fps: z.number().finite().positive(),
    hasAudio: z.boolean(),
  }),
});
type AgentSession = z.infer<typeof AgentSessionSchema>;

const AGENT_SESSION_FILE = "agent-session.json";

export interface AgentTargetContext {
  videoPath: string;
  workdir: string;
  workRoot?: string;
  aspect: AgentAspect;
  probe: Probe;
}

export function getAgentMediaTools() {
  const cfg = loadConfig();
  return {
    ffmpegPath: cfg.ffmpegPath || "ffmpeg",
    ffprobePath: cfg.ffprobePath || "ffprobe",
  };
}

function isDir(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

export async function readOverrideDocIfExists(workdir: string): Promise<OverrideDoc> {
  const overridesPath = join(workdir, "overrides.json");
  if (!existsSync(overridesPath)) return emptyOverrideDoc();
  const raw: unknown = JSON.parse(await readFile(overridesPath, "utf8"));
  return OverrideDocSchema.parse(raw);
}

async function readSessionIfExists(workdir: string): Promise<AgentSession | null> {
  const sessionPath = join(workdir, AGENT_SESSION_FILE);
  if (!existsSync(sessionPath)) return null;
  try {
    return AgentSessionSchema.parse(JSON.parse(await readFile(sessionPath, "utf8")));
  } catch {
    return null;
  }
}

async function readProductionSourcePath(workdir: string): Promise<string | null> {
  const prodPath = join(workdir, "production.json");
  if (!existsSync(prodPath)) return null;
  try {
    const raw = JSON.parse(await readFile(prodPath, "utf8")) as { source?: { path?: unknown } };
    return typeof raw.source?.path === "string" ? raw.source.path : null;
  } catch {
    return null;
  }
}

async function resolveDirectoryTarget(
  dirPath: string,
  aspectOpt: AgentAspect | undefined,
): Promise<AgentTargetContext> {
  const session = await readSessionIfExists(dirPath);
  if (session) {
    return {
      videoPath: session.videoPath,
      workdir: dirPath,
      workRoot: session.workRoot,
      aspect: aspectOpt ?? session.aspect,
      probe: session.probe,
    };
  }
  const prodVideo = await readProductionSourcePath(dirPath);
  if (!prodVideo || !existsSync(prodVideo)) {
    throw new Error(
      `directory '${dirPath}' has no ${AGENT_SESSION_FILE} or valid production.json — ` +
        `run 'ossclip agent inspect <video>' first`,
    );
  }
  const probed = await probe(getAgentMediaTools(), prodVideo);
  return { videoPath: prodVideo, workdir: dirPath, aspect: aspectOpt ?? "original", probe: probed };
}

async function resolveVideoTarget(
  videoPath: string,
  opts: { workdir?: string; aspect?: AgentAspect },
): Promise<AgentTargetContext> {
  const aspect: AgentAspect = opts.aspect ?? "original";
  const hash = (await sha1File(videoPath)).slice(0, 8);
  const workRoot = opts.workdir ? resolve(expandHome(opts.workdir)) : undefined;
  const workdir = deriveWorkdir(videoPath, hash, workRoot, aspect === "16:9", aspect);
  await mkdir(workdir, { recursive: true });

  const existing = await readSessionIfExists(workdir);
  const probed =
    existing && existing.videoPath === videoPath
      ? existing.probe
      : await probe(getAgentMediaTools(), videoPath);

  const session: AgentSession = {
    version: 1,
    videoPath,
    aspect,
    workdir,
    ...(workRoot ? { workRoot } : {}),
    probe: probed,
  };
  await writeFile(join(workdir, AGENT_SESSION_FILE), JSON.stringify(session, null, 2));
  return { videoPath, workdir, workRoot, aspect, probe: probed };
}

export async function resolveAgentTarget(
  target: string,
  opts: { workdir?: string; aspect?: AgentAspect } = {},
): Promise<AgentTargetContext> {
  const resolvedTarget = resolve(expandHome(target));
  if (!existsSync(resolvedTarget)) {
    throw new Error(`no such file or directory: ${resolvedTarget}`);
  }
  if (isDir(resolvedTarget)) {
    return resolveDirectoryTarget(resolvedTarget, opts.aspect);
  }
  return resolveVideoTarget(resolvedTarget, opts);
}

export function resolveGraphicFilePath(filePath: string, workdir: string): string {
  const expanded = expandHome(filePath);
  return isAbsolute(expanded) ? expanded : resolve(workdir, expanded);
}
